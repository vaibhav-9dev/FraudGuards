from concurrent.futures import ThreadPoolExecutor
import uuid

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.database.database import ensure_database_schema, get_db
from backend.main import app
from backend.ml.inference import FraudModelRegistry, get_model_registry, reset_model_registry_cache


@pytest.fixture()
def isolated_client(tmp_path, monkeypatch):
    """Provides a TestClient wired to an isolated temporary SQLite DB."""
    db_file = tmp_path / "test_fraudguard.db"
    test_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    ensure_database_schema(test_engine)

    # Seed default users into isolated DB
    from backend.core.security import seed_default_users_if_empty

    with TestingSessionLocal() as db:
        seed_default_users_if_empty(db)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    monkeypatch.delenv("REQUIRE_AUTH", raising=False)
    monkeypatch.setenv("ENVIRONMENT", "development")
    reset_model_registry_cache()

    with TestClient(app) as client:
        yield client, TestingSessionLocal

    app.dependency_overrides.clear()
    test_engine.dispose()
    reset_model_registry_cache()


def test_health_endpoint(isolated_client):
    client, _ = isolated_client
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "online"
    assert data["model_status"] == "LOADED"
    assert data["feature_scope"] == "pre_auth"


def test_health_and_predict_fail_closed_503_when_models_missing(isolated_client, tmp_path, monkeypatch):
    client, _ = isolated_client
    empty_dir = tmp_path / "missing_models"
    empty_dir.mkdir()
    monkeypatch.setenv("MODEL_DIR", str(empty_dir))
    reset_model_registry_cache()

    health_resp = client.get("/health")
    assert health_resp.status_code == 503
    assert health_resp.json()["status"] == "degraded"

    pred_resp = client.post(
        "/api/predict",
        json={
            "step": 10,
            "type": "PAYMENT",
            "amount": 50.0,
            "oldbalanceOrg": 500.0,
            "oldbalanceDest": 0.0,
        },
    )
    assert pred_resp.status_code == 503
    reset_model_registry_cache()


def test_predict_legitimate_payment_without_post_settlement_fields(isolated_client):
    client, _ = isolated_client
    payload = {
        "step": 24,
        "type": "PAYMENT",
        "amount": 34.50,
        "oldbalanceOrg": 850.00,
        "oldbalanceDest": 0.0,
        "nameOrig": "C1029384",
        "nameDest": "M9823412",
    }
    response = client.post("/api/predict", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["decision"] == "APPROVED"
    assert data["risk_level"] == "LOW"
    assert data["fraud_probability"] < 0.25
    assert data["feature_scope"] == "pre_auth"
    assert data["explainability_method"] == "LOCAL_ABLATION_AND_ZSCORE"
    assert data["post_settlement_audit"] == {}
    assert "pipeline_processing" in data["latency_ms"]


def test_predict_critical_fraud_and_separate_rules(isolated_client):
    client, _ = isolated_client
    payload = {
        "step": 110,
        "type": "TRANSFER",
        "amount": 450000.00,
        "oldbalanceOrg": 450000.00,
        "newbalanceOrig": 0.00,
        "oldbalanceDest": 0.0,
        "newbalanceDest": 0.0,
        "nameOrig": "C5544332",
        "nameDest": "C9988776",
    }
    response = client.post("/api/predict", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["decision"] == "BLOCKED"
    assert data["risk_level"] == "HIGH"
    assert data["ensemble_score"] >= 0.75
    assert "RULE_HIGH_VALUE_TRANSFER" in data["triggered_rules"]
    assert "RULE_PREAUTH_BALANCE_DRAIN" in data["triggered_rules"]
    assert "error_balance_orig" in data["post_settlement_audit"]


def test_validation_rejects_invalid_transactions(isolated_client):
    client, _ = isolated_client
    invalid_payloads = [
        {"type": "PAYMENT", "amount": -10, "oldbalanceOrg": 100, "oldbalanceDest": 0},
        {"type": "PAYMENT", "amount": 0, "oldbalanceOrg": 100, "oldbalanceDest": 0},
        {"type": "CRYPTO_UNKNOWN", "amount": 50, "oldbalanceOrg": 100, "oldbalanceDest": 0},
        {"type": "PAYMENT", "amount": 50, "oldbalanceOrg": -5, "oldbalanceDest": 0},
    ]
    for payload in invalid_payloads:
        resp = client.post("/api/predict", json=payload)
        assert resp.status_code == 422


def test_persistent_idempotency_and_concurrent_duplicates(isolated_client):
    client, SessionLocal = isolated_client
    idemp_key = f"IDEMP-CONC-{uuid.uuid4().hex[:8]}"
    payload = {
        "step": 45,
        "type": "PAYMENT",
        "amount": 125.00,
        "oldbalanceOrg": 1200.00,
        "oldbalanceDest": 0.0,
        "nameOrig": "C7788990",
        "nameDest": "M1122334",
        "idempotency_key": idemp_key,
    }

    def send_once(_i: int):
        return client.post("/api/transactions", json=payload)

    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(send_once, range(6)))

    assert all(r.status_code == 200 for r in responses)
    tx_ids = {r.json()["transaction_id"] for r in responses}
    assert len(tx_ids) == 1
    assert sum(1 for r in responses if not r.json()["is_duplicate"]) == 1
    assert sum(1 for r in responses if r.json()["is_duplicate"]) == 5

    # Verify DB holds exactly 1 transaction row for this key
    from backend.database.models import TransactionModel

    with SessionLocal() as db:
        count = db.query(TransactionModel).filter(TransactionModel.idempotency_key == idemp_key).count()
        assert count == 1


def test_batch_transactions_ingestion(isolated_client):
    client, _ = isolated_client
    batch_payload = {
        "transactions": [
            {
                "step": 12,
                "type": "PAYMENT",
                "amount": 45.00,
                "oldbalanceOrg": 500.0,
                "oldbalanceDest": 0.0,
                "idempotency_key": "BATCH-KEY-1",
            },
            {
                "step": 12,
                "type": "TRANSFER",
                "amount": 280000.00,
                "oldbalanceOrg": 280000.0,
                "oldbalanceDest": 0.0,
                "idempotency_key": "BATCH-KEY-2",
            },
        ]
    }
    response = client.post("/api/transactions/batch", json=batch_payload)
    assert response.status_code == 200
    data = response.json()
    assert data["processed_count"] == 2
    assert len(data["results"]) == 2
    assert data["results"][0]["decision"] == "APPROVED"
    assert data["results"][1]["decision"] == "BLOCKED"


def test_case_lifecycle_and_config_sync(isolated_client):
    client, _ = isolated_client

    tx_resp = client.post(
        "/api/predict",
        json={
            "step": 90,
            "type": "TRANSFER",
            "amount": 320000.0,
            "oldbalanceOrg": 320000.0,
            "oldbalanceDest": 0.0,
            "nameOrig": "C9900112",
        },
    )
    tx_id = tx_resp.json()["transaction_id"]

    case_resp = client.post(
        "/api/cases",
        json={
            "title": "Suspected ATO and Account Drain",
            "priority": "CRITICAL",
            "transaction_id": tx_id,
            "customer_id": "C9900112",
            "initial_note": "Investigating high-value transfer drain.",
        },
    )
    assert case_resp.status_code == 200
    case_id = case_resp.json()["id"]

    note_resp = client.post(
        f"/api/cases/{case_id}/notes",
        json={
            "author": "Elena Rostova",
            "author_role": "INVESTIGATOR",
            "content": "Out of band verification failed.",
        },
    )
    assert note_resp.status_code == 200

    update_resp = client.patch(
        f"/api/cases/{case_id}",
        json={
            "status": "CLOSED",
            "resolution": "CONFIRMED_FRAUD",
            "closure_reason": "Verified fraud event.",
        },
    )
    assert update_resp.status_code == 200
    assert update_resp.json()["status"] == "CLOSED"

    cfg_resp = client.put(
        "/api/config",
        json={
            "gbdt_weight": 0.8,
            "iforest_weight": 0.2,
            "flag_threshold": 0.40,
            "block_threshold": 0.70,
        },
    )
    assert cfg_resp.status_code == 200
    assert cfg_resp.json()["gbdtWeight"] == 0.8


def test_auth_login_and_rbac_enforcement(isolated_client, monkeypatch):
    client, _ = isolated_client
    bad_login = client.post(
        "/api/auth/login",
        json={"email": "admin@fraudguard.local", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401

    good_login = client.post(
        "/api/auth/login",
        json={"email": "admin@fraudguard.local", "password": "FraudGuard#2026"},
    )
    assert good_login.status_code == 200
    token = good_login.json()["access_token"]

    analyst_login = client.post(
        "/api/auth/login",
        json={"email": "readonly@fraudguard.local", "password": "FraudGuard#2026"},
    )
    readonly_token = analyst_login.json()["access_token"]

    monkeypatch.setenv("REQUIRE_AUTH", "true")
    # Unauthenticated config update should be rejected
    unauth = client.put(
        "/api/config",
        json={"gbdt_weight": 0.7, "iforest_weight": 0.3, "flag_threshold": 0.45, "block_threshold": 0.75},
    )
    assert unauth.status_code == 401

    # READ_ONLY token cannot update config
    forbidden = client.put(
        "/api/config",
        headers={"Authorization": f"Bearer {readonly_token}"},
        json={"gbdt_weight": 0.7, "iforest_weight": 0.3, "flag_threshold": 0.45, "block_threshold": 0.75},
    )
    assert forbidden.status_code == 403

    # ADMIN token succeeds
    ok = client.put(
        "/api/config",
        headers={"Authorization": f"Bearer {token}"},
        json={"gbdt_weight": 0.7, "iforest_weight": 0.3, "flag_threshold": 0.45, "block_threshold": 0.75},
    )
    assert ok.status_code == 200


def test_honest_adapters_and_evaluation_endpoints(isolated_client):
    client, _ = isolated_client

    eval_resp = client.get("/api/models/evaluation")
    assert eval_resp.status_code == 200
    eval_data = eval_resp.json()
    assert eval_data["model_status"] == "LOADED"
    assert eval_data["evaluation_report"]["is_synthetic_fallback"] is False
    assert "ensemble" in eval_data["evaluation_report"]["models"]

    adapters_resp = client.get("/api/adapters")
    assert adapters_resp.status_code == 200
    adapters = adapters_resp.json()
    assert len(adapters) > 0
    assert all(a["status"] in ("CONNECTED", "CONFIGURED", "NOT_CONFIGURED", "DISCONNECTED", "ERROR") for a in adapters)

    health_resp = client.get("/api/system/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["status"] == "HEALTHY"


def test_fetch_dataset_ssrf_protection_and_paysim_endpoint(isolated_client):
    client, _ = isolated_client

    blocked_urls = [
        "http://127.0.0.1:8000/health",
        "http://169.254.169.254/latest/meta-data/",
        "http://localhost/admin",
        "file:///etc/passwd",
        "https://user:pass@example.com/dataset.csv",
    ]
    for bad_url in blocked_urls:
        resp = client.get("/api/fetch-dataset", params={"url": bad_url})
        assert resp.status_code == 400

    paysim_resp = client.get("/api/dataset/paysim", params={"limit": 5})
    assert paysim_resp.status_code == 200
    data = paysim_resp.json()
    assert data["is_synthetic_fallback"] is False
    assert data["total_records"] > 0
    assert len(data["items"]) == 5

