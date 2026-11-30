"""
Kafka Transaction Producer for FRAUDGUARD AI.
Streams PaySim benchmark records to Kafka with unique idempotency keys per replay cycle.
"""

import argparse
import json
import logging
import time
import uuid

from .transaction_generator import TransactionStreamGenerator

logging.basicConfig(level="INFO", format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
logger = logging.getLogger("fraudguard.streaming.producer")


def create_kafka_producer(broker: str):
    try:
        from kafka import KafkaProducer

        return KafkaProducer(
            bootstrap_servers=[broker],
            value_serializer=lambda v: json.dumps(v).encode("utf-8"),
            acks=1,
            retries=3,
        )
    except Exception as exc:
        logger.warning("Unable to connect to Kafka broker at %s: %s", broker, exc)
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description="FRAUDGUARD AI - Kafka Transaction Producer")
    parser.add_argument("--broker", default="localhost:9092", help="Kafka bootstrap broker host:port")
    parser.add_argument("--topic", default="payment-transactions", help="Kafka destination topic")
    parser.add_argument("--rate", type=float, default=2.0, help="Transactions per second")
    args = parser.parse_args()

    generator = TransactionStreamGenerator()
    producer = create_kafka_producer(args.broker)
    if not producer:
        logger.info("Running in dry-run console mode (Kafka broker unreachable).")

    interval = 1.0 / max(0.1, args.rate)
    count = 0

    try:
        while True:
            tx = generator.generate_event()
            tx["idempotency_key"] = f"KAFKA-{tx.get('id', 'TX')}-{uuid.uuid4().hex[:8]}"
            tx["is_simulated_demo"] = True
            count += 1

            if producer:
                producer.send(args.topic, value=tx)
                logger.info(
                    "PRODUCED #%d id=%s type=%s amount=$%.2f ground_truth_fraud=%s",
                    count,
                    tx.get("id"),
                    tx.get("type"),
                    tx.get("amount", 0.0),
                    tx.get("is_ground_truth_fraud"),
                )
            else:
                logger.info(
                    "DRY_RUN #%d id=%s type=%s amount=$%.2f",
                    count,
                    tx.get("id"),
                    tx.get("type"),
                    tx.get("amount", 0.0),
                )

            time.sleep(interval)
    except KeyboardInterrupt:
        logger.info("Stopping transaction producer gracefully.")
        if producer:
            producer.flush()


if __name__ == "__main__":
    main()
