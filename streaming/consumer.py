"""
Kafka Consumer Worker for FRAUDGUARD AI.
Reuses the exact backend ML inference, scoring, idempotency, and DB persistence pipeline.

Reliability guarantees:
- Manual offset commits (`enable_auto_commit=False`) committed ONLY after successful DB persistence or DLQ handoff.
- Persistent DB-backed idempotency shared with REST API.
- Exponential-backoff retries for transient failures.
- Dead-Letter Queue persistence (`DeadLetterMessageModel`) + Kafka DLQ topic publishing.
- Score equivalence with REST API (`process_and_persist_transaction`).
"""

import argparse
import json
import logging
import os
import sys
import time
import uuid
from typing import Any, Dict, Optional, Tuple

# Ensure repository root is importable
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from pydantic import ValidationError
from sqlalchemy.orm import Session

from backend.core.config import get_settings
from backend.database.database import SessionLocal, engine, ensure_database_schema
from backend.database.models import DeadLetterMessageModel
from backend.ml.inference import FraudModelRegistry, ModelUnavailableError, get_model_registry
from backend.schemas.transaction import PredictionResponse, TransactionCreate
from backend.services.transaction_service import process_and_persist_transaction

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("fraudguard.streaming.consumer")


def record_dead_letter(
    db: Session,
    raw_payload: str,
    error_message: str,
    attempts: int,
    topic: Optional[str] = None,
    partition: Optional[int] = None,
    offset: Optional[int] = None,
    dlq_producer: Any = None,
    dlq_topic: str = "payment-transactions-dlq",
) -> str:
    dlq_id = f"DLQ-{uuid.uuid4().hex[:8].upper()}"
    db.rollback()
    dlq_row = DeadLetterMessageModel(
        id=dlq_id,
        source="KAFKA",
        topic=topic,
        partition=partition,
        offset=offset,
        raw_payload=raw_payload,
        error_message=error_message,
        attempts=attempts,
    )
    db.add(dlq_row)
    db.commit()
    logger.error("Dead-lettered message %s (topic=%s, attempts=%d): %s", dlq_id, topic, attempts, error_message)

    if dlq_producer is not None:
        try:
            dlq_producer.send(
                dlq_topic,
                {
                    "dlq_id": dlq_id,
                    "topic": topic,
                    "partition": partition,
                    "offset": offset,
                    "error": error_message,
                    "attempts": attempts,
                    "raw_payload": raw_payload,
                    "timestamp": time.time(),
                },
            )
            dlq_producer.flush(timeout=5)
        except Exception as dlq_exc:
            logger.warning("Failed publishing DLQ alert to Kafka topic %s: %s", dlq_topic, dlq_exc)

    return dlq_id


def parse_kafka_transaction(raw_value: Any) -> TransactionCreate:
    if isinstance(raw_value, (bytes, bytearray)):
        decoded = raw_value.decode("utf-8")
        data = json.loads(decoded)
    elif isinstance(raw_value, str):
        data = json.loads(raw_value)
    elif isinstance(raw_value, dict):
        data = dict(raw_value)
    else:
        raise ValueError(f"Unsupported Kafka payload type: {type(raw_value).__name__}")

    if not isinstance(data, dict):
        raise ValueError("Kafka payload must deserialize to a JSON object.")

    # Use message id as fallback idempotency_key if caller omitted explicit idempotency_key
    if not data.get("idempotency_key") and data.get("id"):
        data["idempotency_key"] = str(data["id"])
    data["data_source"] = "KAFKA"
    data.setdefault("is_simulated_demo", False)

    return TransactionCreate.model_validate(data)


def process_message_payload(
    raw_value: Any,
    db: Session,
    registry: Optional[FraudModelRegistry] = None,
    dlq_producer: Any = None,
    dlq_topic: str = "payment-transactions-dlq",
    topic: Optional[str] = None,
    partition: Optional[int] = None,
    offset: Optional[int] = None,
    max_retries: int = 3,
    base_backoff_seconds: float = 0.25,
) -> Tuple[Optional[PredictionResponse], Optional[str]]:
    """
    Processes a single Kafka message payload with validation, exponential-backoff retries,
    DB-backed idempotency, real ML scoring, and DLQ fallback on unrecoverable errors.
    Returns (PredictionResponse, None) on success or (None, dlq_id) on DLQ routing.
    """
    raw_str = raw_value.decode("utf-8", errors="replace") if isinstance(raw_value, (bytes, bytearray)) else (
        raw_value if isinstance(raw_value, str) else json.dumps(raw_value, default=str)
    )

    try:
        tx = parse_kafka_transaction(raw_value)
    except (ValueError, json.JSONDecodeError, ValidationError) as parse_err:
        dlq_id = record_dead_letter(
            db=db,
            raw_payload=raw_str,
            error_message=f"Validation/Parse error: {parse_err}",
            attempts=1,
            topic=topic,
            partition=partition,
            offset=offset,
            dlq_producer=dlq_producer,
            dlq_topic=dlq_topic,
        )
        return None, dlq_id

    last_error: Optional[Exception] = None
    for attempt in range(1, max(1, max_retries) + 1):
        try:
            response = process_and_persist_transaction(
                tx=tx,
                db=db,
                registry=registry,
                actor="KAFKA_STREAM_CONSUMER",
            )
            logger.info(
                "Kafka scored tx=%s duplicate=%s decision=%s ensemble=%.4f",
                response.transaction_id,
                response.is_duplicate,
                response.decision,
                response.ensemble_score,
            )
            return response, None
        except ModelUnavailableError as model_err:
            # Fail fast without silent fallback when models are missing/corrupted
            last_error = model_err
            break
        except Exception as transient_err:
            last_error = transient_err
            db.rollback()
            if attempt < max_retries:
                sleep_s = base_backoff_seconds * (2 ** (attempt - 1))
                logger.warning(
                    "Kafka processing retry %d/%d after error: %s (sleep %.2fs)",
                    attempt,
                    max_retries,
                    transient_err,
                    sleep_s,
                )
                time.sleep(sleep_s)

    dlq_id = record_dead_letter(
        db=db,
        raw_payload=raw_str,
        error_message=f"Processing error: {last_error}",
        attempts=max_retries if not isinstance(last_error, ModelUnavailableError) else 1,
        topic=topic,
        partition=partition,
        offset=offset,
        dlq_producer=dlq_producer,
        dlq_topic=dlq_topic,
    )
    return None, dlq_id


def run_consumer(
    broker: Optional[str] = None,
    topic: Optional[str] = None,
    dlq_topic: Optional[str] = None,
) -> None:
    settings = get_settings()
    broker_addr = broker or settings.kafka_bootstrap_servers
    in_topic = topic or settings.kafka_topic
    out_dlq_topic = dlq_topic or settings.kafka_dlq_topic

    ensure_database_schema(engine)
    registry = get_model_registry()
    if not registry.is_ready:
        raise ModelUnavailableError(
            registry.error_detail or "Trained ML artifacts missing; cannot start Kafka consumer."
        )

    from kafka import KafkaConsumer, KafkaProducer

    dlq_producer = KafkaProducer(
        bootstrap_servers=[broker_addr],
        value_serializer=lambda v: json.dumps(v).encode("utf-8"),
        acks="all",
        retries=3,
    )
    consumer = KafkaConsumer(
        in_topic,
        bootstrap_servers=[broker_addr],
        auto_offset_reset="latest",
        enable_auto_commit=False,
        group_id="fraudguard-scoring-workers",
        value_deserializer=lambda m: m,  # Keep raw bytes so malformed JSON reaches DLQ cleanly
    )

    logger.info("Kafka consumer listening on %s topic='%s' dlq='%s'", broker_addr, in_topic, out_dlq_topic)

    try:
        for msg in consumer:
            with SessionLocal() as db:
                process_message_payload(
                    raw_value=msg.value,
                    db=db,
                    registry=registry,
                    dlq_producer=dlq_producer,
                    dlq_topic=out_dlq_topic,
                    topic=msg.topic,
                    partition=msg.partition,
                    offset=msg.offset,
                )
            consumer.commit()
    except KeyboardInterrupt:
        logger.info("Shutting down Kafka consumer gracefully.")
    finally:
        consumer.close()
        dlq_producer.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="FRAUDGUARD AI Kafka Scoring Consumer")
    parser.add_argument("--broker", default=None, help="Kafka bootstrap server host:port")
    parser.add_argument("--topic", default=None, help="Input Kafka topic")
    parser.add_argument("--dlq-topic", default=None, help="Dead-letter Kafka topic")
    args = parser.parse_args()
    run_consumer(broker=args.broker, topic=args.topic, dlq_topic=args.dlq_topic)
