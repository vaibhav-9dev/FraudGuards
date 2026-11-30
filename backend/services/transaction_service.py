"""
Authoritative Transaction Scoring & Persistence Service for FRAUDGUARD AI.
Shared identically by FastAPI REST endpoints and Kafka streaming consumers.
"""

import json
import logging
import time
import uuid
from datetime import datetime
from typing import Any, Dict, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.core.config import DEFAULT_ENSEMBLE_CONFIG, EnsembleConfig
from backend.database.models import (
    AuditLogModel,
    CustomerModel,
    FraudAlertModel,
    SystemConfigModel,
    TransactionModel,
)
from backend.ml.inference import FraudModelRegistry, get_model_registry
from backend.schemas.transaction import PredictionResponse, TransactionCreate

logger = logging.getLogger("fraudguard.service.transaction")


def load_active_ensemble_config(db: Session) -> EnsembleConfig:
    """Reads persisted scoring configuration overrides from system_config table if set."""
    rows = {row.key: row.value for row in db.query(SystemConfigModel).all()}
    try:
        gb_w = float(rows.get("gbdt_weight", DEFAULT_ENSEMBLE_CONFIG.gbdt_weight))
        if_w = float(rows.get("iforest_weight", DEFAULT_ENSEMBLE_CONFIG.iforest_weight))
        flag_t = float(rows.get("flag_threshold", DEFAULT_ENSEMBLE_CONFIG.flag_threshold))
        block_t = float(rows.get("block_threshold", DEFAULT_ENSEMBLE_CONFIG.block_threshold))
        if gb_w + if_w > 0 and 0 < flag_t < block_t <= 1.0:
            return EnsembleConfig(
                gbdt_weight=gb_w,
                iforest_weight=if_w,
                flag_threshold=flag_t,
                block_threshold=block_t,
                feature_scope=DEFAULT_ENSEMBLE_CONFIG.feature_scope,
                model_version=DEFAULT_ENSEMBLE_CONFIG.model_version,
            )
    except (TypeError, ValueError):
        logger.warning("Invalid persisted system_config values; reverting to DEFAULT_ENSEMBLE_CONFIG.")
    return DEFAULT_ENSEMBLE_CONFIG


def _existing_tx_to_response(existing: TransactionModel, lookup_ms: float) -> PredictionResponse:
    try:
        contribs = json.loads(existing.model_explanations_json or "[]")
    except Exception:
        contribs = []
    try:
        post_audit = json.loads(existing.post_settlement_audit_json or "{}")
    except Exception:
        post_audit = {}

    triggered = [r for r in (existing.triggered_rules or "").split(",") if r]
    return PredictionResponse(
        transaction_id=existing.id,
        idempotency_key=existing.idempotency_key,
        is_duplicate=True,
        ml_decision=existing.ml_decision or existing.decision,
        decision=existing.decision,
        risk_level=existing.risk_level,
        rule_override=bool(existing.rule_override),
        fraud_probability=float(existing.gradient_boosting_score or 0.0),
        anomaly_score=float(existing.isolation_forest_score or 0.0),
        random_forest_baseline_score=float(existing.random_forest_baseline_score or 0.0),
        ensemble_score=float(existing.ensemble_score or 0.0),
        risk_score_100=int(existing.risk_score_100 or 0),
        rationale=f"[DUPLICATE IDEMPOTENT REPLAY] {existing.rationale}",
        triggered_rules=triggered,
        feature_contributions=contribs,
        explainability_method="LOCAL_ABLATION_AND_ZSCORE",
        post_settlement_audit=post_audit,
        latency_ms={
            "idempotency_lookup": round(lookup_ms, 3),
            "feature_extraction": float(existing.feature_latency_ms or 0.0),
            "model_inference": float(existing.inference_latency_ms or 0.0),
            "explainability": float(existing.explainability_latency_ms or 0.0),
            "decision_rules": float(existing.rules_latency_ms or 0.0),
            "db_persistence": 0.0,
            "total_processing": round(lookup_ms, 3),
        },
        model_version=existing.model_version or DEFAULT_ENSEMBLE_CONFIG.model_version,
        feature_scope=existing.feature_scope or "pre_auth",
        data_source=existing.data_source or "API",
        is_simulated_demo=bool(existing.is_simulated_demo),
        timestamp=(existing.timestamp or datetime.utcnow()).isoformat() + "Z",
    )


def process_and_persist_transaction(
    tx: TransactionCreate,
    db: Session,
    registry: Optional[FraudModelRegistry] = None,
    actor: str = "SYSTEM_INGESTION_WORKER",
) -> PredictionResponse:
    """
    Executes DB-backed idempotency check, trained ML inference, local explainability,
    centralized scoring, and atomic DB persistence. Safe under concurrent duplicate requests.
    """
    t0 = time.perf_counter()

    # 1. Persistent DB-backed Idempotency Check
    if tx.idempotency_key:
        existing = (
            db.query(TransactionModel)
            .filter(TransactionModel.idempotency_key == tx.idempotency_key)
            .first()
        )
        if existing is not None:
            lookup_ms = (time.perf_counter() - t0) * 1000.0
            logger.info("Idempotent duplicate hit for key=%s tx_id=%s", tx.idempotency_key, existing.id)
            return _existing_tx_to_response(existing, lookup_ms)

    # 2. Trained ML Inference (raises ModelUnavailableError if missing/corrupted — NO silent fallback)
    model_registry = registry or get_model_registry()
    ensemble_cfg = load_active_ensemble_config(db)
    tx_payload: Dict[str, Any] = tx.model_dump()
    inference = model_registry.predict(tx_payload, config=ensemble_cfg)
    sc = inference.scoring

    tx_id = f"TX-{uuid.uuid4().hex[:8].upper()}"
    sender_id = (tx.nameOrig or f"C{uuid.uuid4().hex[:7]}").strip()
    receiver_id = (tx.nameDest or f"C{uuid.uuid4().hex[:7]}").strip()
    now_utc = datetime.utcnow()

    # 3. Atomic Database Persistence
    t_db0 = time.perf_counter()
    db_tx = TransactionModel(
        id=tx_id,
        idempotency_key=tx.idempotency_key,
        step=tx.step,
        type=tx.type,
        amount=tx.amount,
        currency="USD",
        name_orig=sender_id,
        oldbalance_org=tx.oldbalanceOrg,
        newbalance_orig=tx.newbalanceOrig,
        name_dest=receiver_id,
        oldbalance_dest=tx.oldbalanceDest,
        newbalance_dest=tx.newbalanceDest,
        device_id=tx.deviceId,
        ip_address=tx.ipAddress,
        location=tx.location,
        latitude=tx.latitude,
        longitude=tx.longitude,
        gradient_boosting_score=sc.gbdt_probability,
        random_forest_baseline_score=sc.rf_baseline_score,
        isolation_forest_score=sc.iforest_anomaly_score,
        ensemble_score=sc.ensemble_score,
        risk_score_100=sc.risk_score_100,
        ml_decision=sc.ml_decision,
        decision=sc.decision,
        risk_level=sc.risk_level,
        rule_override=sc.rule_override,
        rationale=sc.rationale,
        triggered_rules=",".join(sc.triggered_rules),
        model_version=inference.model_version,
        feature_scope=inference.feature_scope,
        data_source=tx.data_source,
        model_explanations_json=json.dumps(inference.feature_contributions),
        post_settlement_audit_json=json.dumps(inference.post_settlement_audit),
        feature_latency_ms=inference.latency_ms["feature_extraction"],
        inference_latency_ms=inference.latency_ms["model_inference"],
        explainability_latency_ms=inference.latency_ms["explainability"],
        rules_latency_ms=inference.latency_ms["decision_rules"],
        is_simulated_demo=tx.is_simulated_demo,
        timestamp=now_utc,
    )
    db.add(db_tx)

    # Customer profile rolling aggregation (using real provided attributes only)
    cust = db.query(CustomerModel).filter(CustomerModel.id == sender_id).first()
    if not cust:
        cust = CustomerModel(
            id=sender_id,
            pseudonym_label=f"Account #{sender_id[-6:]}",
            risk_tier=sc.risk_level,
            risk_score=sc.risk_score_100,
            first_seen=now_utc,
            last_active=now_utc,
            total_transactions=1,
            total_volume_usd=tx.amount,
            avg_transaction_amount=tx.amount,
            flagged_transactions_count=1 if sc.decision == "FLAGGED" else 0,
            blocked_transactions_count=1 if sc.decision == "BLOCKED" else 0,
            primary_channel=tx.type,
            tx_count_1m=1,
            tx_count_1h=1,
            tx_count_24h=1,
            volume_1h=tx.amount,
            volume_24h=tx.amount,
            known_devices=tx.deviceId or "",
            known_ip_addresses=tx.ipAddress or "",
            known_locations=tx.location or "",
        )
        db.add(cust)
    else:
        cust.last_active = now_utc
        cust.total_transactions += 1
        cust.total_volume_usd += tx.amount
        cust.avg_transaction_amount = cust.total_volume_usd / max(1, cust.total_transactions)
        cust.risk_score = max(cust.risk_score, sc.risk_score_100)
        cust.risk_tier = "HIGH" if cust.risk_score >= int(ensemble_cfg.block_threshold * 100) else (
            "MEDIUM" if cust.risk_score >= int(ensemble_cfg.flag_threshold * 100) else "LOW"
        )
        cust.tx_count_24h += 1
        cust.volume_24h += tx.amount
        if sc.decision == "FLAGGED":
            cust.flagged_transactions_count += 1
        elif sc.decision == "BLOCKED":
            cust.blocked_transactions_count += 1

        if tx.deviceId and tx.deviceId not in (cust.known_devices or ""):
            cust.known_devices = ",".join(filter(None, [cust.known_devices, tx.deviceId]))
        if tx.ipAddress and tx.ipAddress not in (cust.known_ip_addresses or ""):
            cust.known_ip_addresses = ",".join(filter(None, [cust.known_ip_addresses, tx.ipAddress]))
        if tx.location and tx.location not in (cust.known_locations or ""):
            cust.known_locations = ",".join(filter(None, [cust.known_locations, tx.location]))

    if sc.decision in ("FLAGGED", "BLOCKED"):
        alert = FraudAlertModel(
            id=f"ALT-{uuid.uuid4().hex[:6].upper()}",
            transaction_id=tx_id,
            amount=tx.amount,
            currency="USD",
            risk_score=sc.ensemble_score,
            risk_score_100=sc.risk_score_100,
            severity="CRITICAL" if sc.decision == "BLOCKED" else "HIGH",
            status="PENDING",
            primary_reason=sc.rationale,
            model_responsible=f"Ensemble {inference.model_version} (GBDT + IsolationForest)",
            suggested_action=(
                "Freeze beneficiary account & trigger step-up out-of-band identity check"
                if sc.decision == "BLOCKED"
                else "Review sender velocity and verify payee details"
            ),
            created_at=now_utc,
        )
        db.add(alert)

    audit = AuditLogModel(
        id=f"AUD-{uuid.uuid4().hex[:6].upper()}",
        timestamp=now_utc,
        actor=actor,
        actor_role="SYSTEM",
        action="TRANSACTION_EVALUATED",
        category="TRANSACTION",
        target_id=tx_id,
        details=(
            f"Evaluated {tx.type} ${tx.amount:,.2f} via {tx.data_source} -> "
            f"{sc.decision} (ensemble={sc.ensemble_score:.4f}, model={inference.model_version})"
        ),
        ip_address=tx.ipAddress,
    )
    db.add(audit)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if tx.idempotency_key:
            existing = (
                db.query(TransactionModel)
                .filter(TransactionModel.idempotency_key == tx.idempotency_key)
                .first()
            )
            if existing is not None:
                lookup_ms = (time.perf_counter() - t0) * 1000.0
                logger.info("Concurrent idempotency race resolved safely for key=%s", tx.idempotency_key)
                return _existing_tx_to_response(existing, lookup_ms)
        raise

    db_ms = round((time.perf_counter() - t_db0) * 1000.0, 3)
    total_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    # Persist final measured latencies cleanly
    db_tx.db_latency_ms = db_ms
    db_tx.total_latency_ms = total_ms
    db.commit()

    latency_map = {
        **inference.latency_ms,
        "db_persistence": db_ms,
        "total_processing": total_ms,
    }

    return PredictionResponse(
        transaction_id=tx_id,
        idempotency_key=tx.idempotency_key,
        is_duplicate=False,
        ml_decision=sc.ml_decision,
        decision=sc.decision,
        risk_level=sc.risk_level,
        rule_override=sc.rule_override,
        fraud_probability=sc.gbdt_probability,
        anomaly_score=sc.iforest_anomaly_score,
        random_forest_baseline_score=sc.rf_baseline_score,
        ensemble_score=sc.ensemble_score,
        risk_score_100=sc.risk_score_100,
        rationale=sc.rationale,
        triggered_rules=sc.triggered_rules,
        feature_contributions=inference.feature_contributions,
        explainability_method="LOCAL_ABLATION_AND_ZSCORE",
        post_settlement_audit=inference.post_settlement_audit,
        latency_ms=latency_map,
        model_version=inference.model_version,
        feature_scope=inference.feature_scope,
        data_source=tx.data_source,
        is_simulated_demo=tx.is_simulated_demo,
        timestamp=now_utc.isoformat() + "Z",
    )
