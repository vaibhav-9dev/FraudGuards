import json
import uuid

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database.database import ensure_database_schema, get_db
from backend.database.models import DeadLetterMessageModel, TransactionModel
from backend.main import app
from backend.ml.inference import FraudModelRegistry, reset_model_registry_cache
from streaming.consumer import process_message_payload


class FakeDlqProducer:
    def __init__(self):
        self.sent = []

    def send(self, topic, value):
        self.sent.append((topic, value))

    def flush(self, timeout=5):
        return None


@pytest.fixture()
def streaming_db(tmp_path):
    db_file = tmp_path / "test_streaming.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    ensure_database_schema(engine)
    registry = FraudModelRegistry()
    assert registry.load() is True
    try:
        yield SessionLocal, registry, engine
    finally:
        engine.dispose()


def test_kafka_consumer_score_equivalence_with_rest_api(streaming_db, tmp_path):
    SessionLocal, registry, _ = streaming_db

    # REST API scoring on isolated DB
    api_db_file = tmp_path / "test_rest_parity.db"
    api_engine = create_engine(f"sqlite:///{api_db_file}", connect_args={"check_same_thread": False})
    ApiSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=api_engine)
    ensure_database_schema(api_engine)

    def override_get_db():
        db = ApiSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    reset_model_registry_cache()

    tx_payload = {
        "step": 110,
        "type": "TRANSFER",
        "amount": 350000.0,
        "oldbalanceOrg": 350000.0,
        "oldbalanceDest": 0.0,
        "nameOrig": "C1122334",
        "nameDest": "C5566778",
        "idempotency_key": f"PARITY-{uuid.uuid4().hex[:8]}",
    }

    with TestClient(app) as client:
        rest_resp = client.post("/api/predict", json=tx_payload)
        assert rest_resp.status_code == 200
        rest_data = rest_resp.json()

    app.dependency_overrides.clear()
    api_engine.dispose()

    with SessionLocal() as db:
        kafka_res, dlq_id = process_message_payload(
            raw_value=json.dumps(tx_payload).encode("utf-8"),
            db=db,
            registry=registry,
        )

    assert dlq_id is None
    assert kafka_res is not None
    assert kafka_res.data_source == "KAFKA"
    assert kafka_res.decision == rest_data["decision"]
    assert kafka_res.fraud_probability == pytest.approx(rest_data["fraud_probability"], abs=1e-6)
    assert kafka_res.anomaly_score == pytest.approx(rest_data["anomaly_score"], abs=1e-6)
    assert kafka_res.ensemble_score == pytest.approx(rest_data["ensemble_score"], abs=1e-6)


def test_kafka_consumer_idempotency_and_dlq_handling(streaming_db):
    SessionLocal, registry, _ = streaming_db
    dlq_producer = FakeDlqProducer()
    key = f"KAFKA-IDEMP-{uuid.uuid4().hex[:8]}"
    payload = {
        "id": key,
        "step": 24,
        "type": "PAYMENT",
        "amount": 55.0,
        "oldbalanceOrg": 1000.0,
        "oldbalanceDest": 0.0,
        "nameOrig": "C2222222",
        "nameDest": "M3333333",
    }

    with SessionLocal() as db:
        res1, dlq1 = process_message_payload(
            raw_value=json.dumps(payload).encode("utf-8"),
            db=db,
            registry=registry,
            dlq_producer=dlq_producer,
        )
        res2, dlq2 = process_message_payload(
            raw_value=json.dumps(payload).encode("utf-8"),
            db=db,
            registry=registry,
            dlq_producer=dlq_producer,
        )
        assert dlq1 is None and dlq2 is None
        assert res1 is not None and res2 is not None
        assert res1.is_duplicate is False
        assert res2.is_duplicate is True
        assert res1.transaction_id == res2.transaction_id
        assert db.query(TransactionModel).filter(TransactionModel.idempotency_key == key).count() == 1

    # Malformed / poison JSON payload goes to DLQ
    with SessionLocal() as db:
        bad_res, bad_dlq_id = process_message_payload(
            raw_value=b"{corrupted-json",
            db=db,
            registry=registry,
            dlq_producer=dlq_producer,
            topic="payment-transactions",
            partition=0,
            offset=42,
        )
        assert bad_res is None
        assert bad_dlq_id is not None
        dlq_row = db.query(DeadLetterMessageModel).filter(DeadLetterMessageModel.id == bad_dlq_id).first()
        assert dlq_row is not None
        assert dlq_row.offset == 42
        assert len(dlq_producer.sent) == 1


def test_kafka_consumer_routes_to_dlq_when_models_missing(streaming_db, tmp_path):
    SessionLocal, _, _ = streaming_db
    empty_dir = tmp_path / "empty_models"
    empty_dir.mkdir()
    missing_registry = FraudModelRegistry(model_dir=str(empty_dir))
    dlq_producer = FakeDlqProducer()

    with SessionLocal() as db:
        res, dlq_id = process_message_payload(
            raw_value=json.dumps(
                {
                    "step": 10,
                    "type": "PAYMENT",
                    "amount": 25.0,
                    "oldbalanceOrg": 500.0,
                    "oldbalanceDest": 0.0,
                }
            ),
            db=db,
            registry=missing_registry,
            dlq_producer=dlq_producer,
        )
        assert res is None
        assert dlq_id is not None
        assert len(dlq_producer.sent) == 1
