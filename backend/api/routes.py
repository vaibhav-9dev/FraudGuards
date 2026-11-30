"""
REST API routes for FRAUDGUARD AI.
All scoring, idempotency, persistence, explainability, and telemetry flow through
real trained ML models and SQLAlchemy database records.
"""

import csv
import json
import logging
import os
import socket
import time
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import text
from sqlalchemy.orm import Session, joinedload

from backend.core.config import DEFAULT_ENSEMBLE_CONFIG, get_settings
from backend.core.security import (
    create_access_token,
    get_optional_current_user,
    require_roles,
    verify_password,
)
from backend.database.database import get_db
from backend.database.models import (
    AuditLogModel,
    CaseModel,
    CaseNoteModel,
    CustomerModel,
    DeadLetterMessageModel,
    FraudAlertModel,
    SystemConfigModel,
    TransactionModel,
    UserModel,
)
from backend.ml.inference import ModelUnavailableError, get_model_registry
from backend.schemas.transaction import (
    AlertUpdateSchema,
    BatchPredictionResponse,
    CaseCreateSchema,
    CaseNoteCreateSchema,
    CaseUpdateStatusSchema,
    EnsembleConfigSchema,
    LoginRequestSchema,
    PredictionResponse,
    SystemHealthSchema,
    TransactionBatchCreate,
    TransactionCreate,
)
from backend.services.transaction_service import (
    load_active_ensemble_config,
    process_and_persist_transaction,
)

logger = logging.getLogger("fraudguard.api.routes")
router = APIRouter()
PROCESS_STARTED_AT = time.monotonic()


def _serialize_tx(row: TransactionModel) -> Dict[str, Any]:
    try:
        contribs = json.loads(row.model_explanations_json or "[]")
    except Exception:
        contribs = []
    try:
        post_audit = json.loads(row.post_settlement_audit_json or "{}")
    except Exception:
        post_audit = {}

    triggered = [r for r in (row.triggered_rules or "").split(",") if r]
    return {
        "id": row.id,
        "idempotency_key": row.idempotency_key,
        "step": row.step,
        "type": row.type,
        "amount": row.amount,
        "currency": row.currency or "USD",
        "nameOrig": row.name_orig,
        "oldbalanceOrg": row.oldbalance_org,
        "newbalanceOrig": row.newbalance_orig,
        "nameDest": row.name_dest,
        "oldbalanceDest": row.oldbalance_dest,
        "newbalanceDest": row.newbalance_dest,
        "deviceId": row.device_id,
        "ipAddress": row.ip_address,
        "location": row.location,
        "latitude": row.latitude,
        "longitude": row.longitude,
        "gradient_boosting_score": row.gradient_boosting_score,
        "random_forest_baseline_score": row.random_forest_baseline_score,
        "isolation_forest_score": row.isolation_forest_score,
        "ensemble_score": row.ensemble_score,
        "risk_score_100": row.risk_score_100,
        "ml_decision": row.ml_decision or row.decision,
        "decision": row.decision,
        "risk_level": row.risk_level,
        "rule_override": bool(row.rule_override),
        "rationale": row.rationale,
        "triggered_rules": triggered,
        "feature_contributions": contribs,
        "post_settlement_audit": post_audit,
        "model_version": row.model_version or DEFAULT_ENSEMBLE_CONFIG.model_version,
        "feature_scope": row.feature_scope or "pre_auth",
        "data_source": row.data_source or "API",
        "is_simulated_demo": bool(row.is_simulated_demo),
        "latency_ms": {
            "feature_extraction": row.feature_latency_ms or 0.0,
            "model_inference": row.inference_latency_ms or 0.0,
            "explainability": row.explainability_latency_ms or 0.0,
            "decision_rules": row.rules_latency_ms or 0.0,
            "db_persistence": row.db_latency_ms or 0.0,
            "total_processing": row.total_latency_ms or 0.0,
        },
        "timestamp": (row.timestamp or datetime.utcnow()).isoformat() + "Z",
    }


def _serialize_alert(row: FraudAlertModel) -> Dict[str, Any]:
    return {
        "id": row.id,
        "transaction_id": row.transaction_id,
        "amount": row.amount,
        "currency": row.currency or "USD",
        "risk_score": row.risk_score,
        "risk_score_100": row.risk_score_100,
        "severity": row.severity,
        "status": row.status,
        "primary_reason": row.primary_reason,
        "model_responsible": row.model_responsible,
        "suggested_action": row.suggested_action,
        "case_id": row.case_id,
        "assigned_analyst": row.assigned_analyst,
        "resolution_notes": row.resolution_notes,
        "created_at": (row.created_at or datetime.utcnow()).isoformat() + "Z",
        "resolved_at": (row.resolved_at.isoformat() + "Z") if row.resolved_at else None,
    }


def _serialize_case(row: CaseModel) -> Dict[str, Any]:
    return {
        "id": row.id,
        "title": row.title,
        "alert_id": row.alert_id,
        "transaction_id": row.transaction_id,
        "customer_id": row.customer_id,
        "status": row.status,
        "priority": row.priority,
        "assigned_to": row.assigned_to,
        "assigned_role": row.assigned_role,
        "resolution": row.resolution,
        "closure_reason": row.closure_reason,
        "total_exposed_amount_usd": row.total_exposed_amount_usd,
        "created_at": (row.created_at or datetime.utcnow()).isoformat() + "Z",
        "updated_at": (row.updated_at or datetime.utcnow()).isoformat() + "Z",
        "closed_at": (row.closed_at.isoformat() + "Z") if row.closed_at else None,
        "notes": [
            {
                "id": n.id,
                "author": n.author,
                "author_role": n.author_role,
                "timestamp": (n.timestamp or datetime.utcnow()).isoformat() + "Z",
                "content": n.content,
            }
            for n in (row.notes or [])
        ],
        "evidence": [
            {
                "id": e.id,
                "type": e.evidence_type,
                "description": e.description,
                "confidence": e.confidence,
                "added_at": (e.added_at or datetime.utcnow()).isoformat() + "Z",
            }
            for e in (row.evidence or [])
        ],
    }


def _serialize_customer(row: CustomerModel) -> Dict[str, Any]:
    return {
        "id": row.id,
        "pseudonym_label": row.pseudonym_label,
        "risk_tier": row.risk_tier,
        "risk_score": row.risk_score,
        "first_seen": (row.first_seen or datetime.utcnow()).isoformat() + "Z",
        "last_active": (row.last_active or datetime.utcnow()).isoformat() + "Z",
        "total_transactions": row.total_transactions,
        "total_volume_usd": row.total_volume_usd,
        "avg_transaction_amount": row.avg_transaction_amount,
        "flagged_transactions_count": row.flagged_transactions_count,
        "blocked_transactions_count": row.blocked_transactions_count,
        "primary_channel": row.primary_channel,
        "tx_count_1m": row.tx_count_1m,
        "tx_count_1h": row.tx_count_1h,
        "tx_count_24h": row.tx_count_24h,
        "volume_1h": row.volume_1h,
        "volume_24h": row.volume_24h,
        "known_devices": [d for d in (row.known_devices or "").split(",") if d],
        "known_ip_addresses": [ip for ip in (row.known_ip_addresses or "").split(",") if ip],
        "known_locations": [loc for loc in (row.known_locations or "").split(",") if loc],
        "notes": row.notes,
    }


def _check_tcp_reachable(host_port: str, timeout: float = 0.25) -> bool:
    try:
        first = host_port.split(",")[0].strip()
        if ":" in first:
            host, port_s = first.rsplit(":", 1)
            port = int(port_s)
        else:
            host, port = first, 9092
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


# --- Inference & Ingestion Endpoints ---


@router.post("/transactions", response_model=PredictionResponse)
@router.post("/predict", response_model=PredictionResponse)
def ingest_transaction(
    tx: TransactionCreate,
    db: Session = Depends(get_db),
    current_user: Optional[UserModel] = Depends(get_optional_current_user),
):
    """Single real-time transaction scoring & atomic persistence."""
    actor = current_user.name if current_user else "REST_API_CLIENT"
    try:
        return process_and_persist_transaction(tx=tx, db=db, actor=actor)
    except ModelUnavailableError as exc:
        logger.error("Prediction aborted because ML artifacts are unavailable: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Fraud ML models are currently unavailable. Check model artifacts and run training.",
        )


@router.post("/transactions/batch", response_model=BatchPredictionResponse)
def ingest_batch_transactions(
    batch: TransactionBatchCreate,
    db: Session = Depends(get_db),
    current_user: Optional[UserModel] = Depends(get_optional_current_user),
):
    """Batch transaction ingestion sharing the exact ML inference + DB idempotency pipeline."""
    t_batch_start = time.perf_counter()
    results: List[PredictionResponse] = []
    dup_count = 0
    flagged_count = 0
    blocked_count = 0
    actor = current_user.name if current_user else "REST_BATCH_INGESTION"

    try:
        for tx in batch.transactions:
            tx.data_source = tx.data_source or "BATCH"
            res = process_and_persist_transaction(tx=tx, db=db, actor=actor)
            if res.is_duplicate:
                dup_count += 1
            if res.decision == "FLAGGED":
                flagged_count += 1
            elif res.decision == "BLOCKED":
                blocked_count += 1
            results.append(res)
    except ModelUnavailableError as exc:
        logger.error("Batch prediction aborted because ML artifacts are unavailable: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Fraud ML models are currently unavailable. Check model artifacts and run training.",
        )

    batch_latency = (time.perf_counter() - t_batch_start) * 1000.0
    return BatchPredictionResponse(
        processed_count=len(batch.transactions),
        duplicates_detected=dup_count,
        flagged_count=flagged_count,
        blocked_count=blocked_count,
        results=results,
        batch_latency_ms=round(batch_latency, 2),
    )


# --- Transaction Ledger & Reset ---


@router.get("/transactions")
def get_transactions(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    type: Optional[str] = None,
    decision: Optional[str] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
):
    query = db.query(TransactionModel)
    if type and type != "ALL":
        query = query.filter(TransactionModel.type == type.upper())
    if decision and decision != "ALL":
        query = query.filter(TransactionModel.decision == decision.upper())
    if search:
        pattern = f"%{search.strip()}%"
        query = query.filter(
            (TransactionModel.id.ilike(pattern))
            | (TransactionModel.name_orig.ilike(pattern))
            | (TransactionModel.name_dest.ilike(pattern))
        )

    total = query.count()
    items = query.order_by(TransactionModel.timestamp.desc()).offset(offset).limit(limit).all()
    return {"total": total, "items": [_serialize_tx(row) for row in items]}


@router.delete("/transactions")
def clear_transactions_ledger(
    db: Session = Depends(get_db),
    current_user: Optional[UserModel] = Depends(require_roles("ADMIN", "FRAUD_ANALYST")),
):
    """Clears transaction ledger, alerts, cases, customers, and DLQ records explicitly."""
    actor = current_user.name if current_user else "OPERATOR_SESSION"
    role = current_user.role if current_user else "ADMIN"
    db.query(CaseNoteModel).delete()
    db.query(CaseModel).delete()
    db.query(FraudAlertModel).delete()
    db.query(CustomerModel).delete()
    db.query(TransactionModel).delete()
    db.query(DeadLetterMessageModel).delete()
    db.add(
        AuditLogModel(
            id=f"AUD-{uuid.uuid4().hex[:6].upper()}",
            actor=actor,
            actor_role=role,
            action="DATABASE_LEDGER_RESET",
            category="CONFIG",
            target_id="DATABASE",
            details="Cleared stored transactions, alerts, cases, customers, and DLQ records.",
        )
    )
    db.commit()
    return {"status": "cleared"}


# --- Alerts ---


@router.get("/alerts")
def get_alerts(
    severity: Optional[str] = None,
    status_filter: Optional[str] = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
):
    query = db.query(FraudAlertModel)
    if severity and severity != "ALL":
        query = query.filter(FraudAlertModel.severity == severity.upper())
    if status_filter and status_filter != "ALL":
        query = query.filter(FraudAlertModel.status == status_filter.upper())
    rows = query.order_by(FraudAlertModel.created_at.desc()).limit(200).all()
    return [_serialize_alert(r) for r in rows]


@router.patch("/alerts/{alert_id}")
def update_alert(
    alert_id: str,
    payload: AlertUpdateSchema,
    db: Session = Depends(get_db),
    current_user: Optional[UserModel] = Depends(get_optional_current_user),
):
    alert = db.query(FraudAlertModel).filter(FraudAlertModel.id == alert_id).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")

    alert.status = payload.status
    if payload.assigned_analyst:
        alert.assigned_analyst = payload.assigned_analyst
    if payload.resolution_notes is not None:
        alert.resolution_notes = payload.resolution_notes
    if payload.status in ("RESOLVED", "FALSE_POSITIVE"):
        alert.resolved_at = datetime.utcnow()

    actor = current_user.name if current_user else "SOC_ANALYST"
    actor_role = current_user.role if current_user else "FRAUD_ANALYST"
    db.add(
        AuditLogModel(
            id=f"AUD-{uuid.uuid4().hex[:6].upper()}",
            actor=actor,
            actor_role=actor_role,
            action="UPDATE_ALERT_STATUS",
            category="ALERT",
            target_id=alert_id,
            details=f"Alert status changed to {payload.status}.",
        )
    )
    db.commit()
    db.refresh(alert)
    return _serialize_alert(alert)


# --- Case Management ---


@router.get("/cases")
def get_cases(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    priority: Optional[str] = None,
    db: Session = Depends(get_db),
):
    query = db.query(CaseModel).options(joinedload(CaseModel.notes), joinedload(CaseModel.evidence))
    if status_filter and status_filter != "ALL":
        query = query.filter(CaseModel.status == status_filter.upper())
    if priority and priority != "ALL":
        query = query.filter(CaseModel.priority == priority.upper())
    rows = query.order_by(CaseModel.created_at.desc()).all()
    return [_serialize_case(c) for c in rows]


@router.post("/cases")
def create_case(
    case_in: CaseCreateSchema,
    db: Session = Depends(get_db),
    current_user: Optional[UserModel] = Depends(get_optional_current_user),
):
    case_id = f"CASE-{uuid.uuid4().hex[:6].upper()}"
    tx = db.query(TransactionModel).filter(TransactionModel.id == case_in.transaction_id).first()
    exposed = float(tx.amount) if tx else 0.0
    actor = current_user.name if current_user else "SOC_ANALYST"
    actor_role = current_user.role if current_user else "FRAUD_ANALYST"

    new_case = CaseModel(
        id=case_id,
        title=case_in.title,
        alert_id=case_in.alert_id,
        transaction_id=case_in.transaction_id,
        customer_id=case_in.customer_id,
        status="OPEN",
        priority=case_in.priority,
        assigned_to=actor,
        assigned_role=actor_role,
        total_exposed_amount_usd=exposed,
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(new_case)

    if case_in.initial_note:
        db.add(
            CaseNoteModel(
                id=f"NOTE-{uuid.uuid4().hex[:6].upper()}",
                case_id=case_id,
                author=actor,
                author_role=actor_role,
                timestamp=datetime.utcnow(),
                content=case_in.initial_note,
            )
        )

    if case_in.alert_id:
        alert = db.query(FraudAlertModel).filter(FraudAlertModel.id == case_in.alert_id).first()
        if alert:
            alert.case_id = case_id
            alert.status = "UNDER_REVIEW"

    db.add(
        AuditLogModel(
            id=f"AUD-{uuid.uuid4().hex[:6].upper()}",
            actor=actor,
            actor_role=actor_role,
            action="CREATE_CASE",
            category="CASE",
            target_id=case_id,
            details=f"Opened investigation case: {case_in.title}",
        )
    )
    db.commit()
    loaded = (
        db.query(CaseModel)
        .options(joinedload(CaseModel.notes), joinedload(CaseModel.evidence))
        .filter(CaseModel.id == case_id)
        .first()
    )
    return _serialize_case(loaded)


@router.patch("/cases/{case_id}")
def update_case(
    case_id: str,
    update: CaseUpdateStatusSchema,
    db: Session = Depends(get_db),
    current_user: Optional[UserModel] = Depends(get_optional_current_user),
):
    target = (
        db.query(CaseModel)
        .options(joinedload(CaseModel.notes), joinedload(CaseModel.evidence))
        .filter(CaseModel.id == case_id)
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="Case not found")

    target.status = update.status
    target.updated_at = datetime.utcnow()
    if update.status == "CLOSED":
        target.closed_at = datetime.utcnow()
        target.resolution = update.resolution or "INCONCLUSIVE"
        target.closure_reason = update.closure_reason or "Investigation concluded."
        if target.alert_id:
            alert = db.query(FraudAlertModel).filter(FraudAlertModel.id == target.alert_id).first()
            if alert:
                alert.status = (
                    "FALSE_POSITIVE"
                    if target.resolution == "FALSE_POSITIVE_LEGITIMATE"
                    else "RESOLVED"
                )
                alert.resolved_at = datetime.utcnow()

    actor = current_user.name if current_user else "SIU_INVESTIGATOR"
    actor_role = current_user.role if current_user else "INVESTIGATOR"
    db.add(
        AuditLogModel(
            id=f"AUD-{uuid.uuid4().hex[:6].upper()}",
            actor=actor,
            actor_role=actor_role,
            action="UPDATE_CASE_STATUS",
            category="CASE",
            target_id=case_id,
            details=f"Case transitioned to {update.status} ({update.resolution or 'ACTIVE'})",
        )
    )
    db.commit()
    db.refresh(target)
    return _serialize_case(target)


@router.post("/cases/{case_id}/notes")
def add_case_note(
    case_id: str,
    note_in: CaseNoteCreateSchema,
    db: Session = Depends(get_db),
):
    target = db.query(CaseModel).filter(CaseModel.id == case_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Case not found")

    note = CaseNoteModel(
        id=f"NOTE-{uuid.uuid4().hex[:6].upper()}",
        case_id=case_id,
        author=note_in.author,
        author_role=note_in.author_role,
        timestamp=datetime.utcnow(),
        content=note_in.content,
    )
    db.add(note)
    target.updated_at = datetime.utcnow()
    db.commit()
    return {
        "id": note.id,
        "case_id": note.case_id,
        "author": note.author,
        "author_role": note.author_role,
        "timestamp": note.timestamp.isoformat() + "Z",
        "content": note.content,
    }


# --- Customer Risk Intelligence ---


@router.get("/customers")
def get_customers(tier: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(CustomerModel)
    if tier and tier != "ALL":
        query = query.filter(CustomerModel.risk_tier == tier.upper())
    rows = query.order_by(CustomerModel.risk_score.desc()).limit(100).all()
    return [_serialize_customer(r) for r in rows]


@router.get("/customers/{customer_id}")
def get_customer_detail(customer_id: str, db: Session = Depends(get_db)):
    cust = db.query(CustomerModel).filter(CustomerModel.id == customer_id).first()
    if not cust:
        raise HTTPException(status_code=404, detail="Customer profile not found")
    return _serialize_customer(cust)


# --- Audit Logs, Real Operational Metrics, Telemetry & Evaluation ---


@router.get("/audit-logs")
def get_audit_logs(category: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(AuditLogModel)
    if category and category != "ALL":
        query = query.filter(AuditLogModel.category == category.upper())
    rows = query.order_by(AuditLogModel.timestamp.desc()).limit(200).all()
    return [
        {
            "id": r.id,
            "timestamp": (r.timestamp or datetime.utcnow()).isoformat() + "Z",
            "actor": r.actor,
            "actor_role": r.actor_role,
            "action": r.action,
            "category": r.category,
            "target_id": r.target_id,
            "details": r.details,
            "ip_address": r.ip_address,
        }
        for r in rows
    ]


@router.get("/metrics/operational")
def get_operational_metrics(db: Session = Depends(get_db)):
    """Computes real operational metrics directly from database records (no fabricated numbers)."""
    txs = db.query(TransactionModel).all()
    total = len(txs)
    approved = sum(1 for t in txs if t.decision == "APPROVED")
    flagged = sum(1 for t in txs if t.decision == "FLAGGED")
    blocked = sum(1 for t in txs if t.decision == "BLOCKED")
    flagged_vol = float(sum(t.amount for t in txs if t.decision in ("FLAGGED", "BLOCKED")))
    prevented_loss = float(sum(t.amount for t in txs if t.decision == "BLOCKED"))
    fraud_rate = float(((flagged + blocked) / total) * 100.0) if total > 0 else 0.0

    latencies = [float(t.total_latency_ms or 0.0) for t in txs if (t.total_latency_ms or 0.0) > 0]
    avg_lat = float(np.mean(latencies)) if latencies else 0.0

    pending_alerts = db.query(FraudAlertModel).filter(FraudAlertModel.status == "PENDING").count()
    open_cases = db.query(CaseModel).filter(CaseModel.status.in_(["OPEN", "IN_PROGRESS"])).count()

    return {
        "totalTransactions": total,
        "approvedCount": approved,
        "flaggedCount": flagged,
        "blockedCount": blocked,
        "flaggedVolume": round(flagged_vol, 2),
        "preventedLossAmount": round(prevented_loss, 2),
        "fraudRate": round(fraud_rate, 2),
        "avgLatencyMs": round(avg_lat, 3),
        "pendingAlertsCount": pending_alerts,
        "openCasesCount": open_cases,
    }


@router.get("/telemetry/latency")
def get_latency_telemetry(db: Session = Depends(get_db)):
    """Computes measured latency percentiles and stage averages from persisted transactions."""
    rows = db.query(TransactionModel).order_by(TransactionModel.timestamp.desc()).limit(500).all()
    if not rows:
        return {
            "sampleSize": 0,
            "p50LatencyMs": 0.0,
            "p95LatencyMs": 0.0,
            "p99LatencyMs": 0.0,
            "stages": {
                "featureExtractionMs": 0.0,
                "modelInferenceMs": 0.0,
                "explainabilityMs": 0.0,
                "decisionRulesMs": 0.0,
                "dbPersistenceMs": 0.0,
            },
        }

    totals = np.array([float(r.total_latency_ms or 0.0) for r in rows], dtype=np.float64)
    return {
        "sampleSize": len(rows),
        "p50LatencyMs": round(float(np.percentile(totals, 50)), 3),
        "p95LatencyMs": round(float(np.percentile(totals, 95)), 3),
        "p99LatencyMs": round(float(np.percentile(totals, 99)), 3),
        "stages": {
            "featureExtractionMs": round(float(np.mean([r.feature_latency_ms or 0.0 for r in rows])), 3),
            "modelInferenceMs": round(float(np.mean([r.inference_latency_ms or 0.0 for r in rows])), 3),
            "explainabilityMs": round(float(np.mean([r.explainability_latency_ms or 0.0 for r in rows])), 3),
            "decisionRulesMs": round(float(np.mean([r.rules_latency_ms or 0.0 for r in rows])), 3),
            "dbPersistenceMs": round(float(np.mean([r.db_latency_ms or 0.0 for r in rows])), 3),
        },
    }


@router.get("/models/evaluation")
def get_model_evaluation(db: Session = Depends(get_db)):
    """Returns real trained model metadata, ensemble config, and holdout evaluation report."""
    registry = get_model_registry()
    if not registry.is_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=registry.error_detail or "Model artifacts are not loaded.",
        )

    cfg = load_active_ensemble_config(db)
    return {
        "model_status": registry.status,
        "model_version": registry.model_version,
        "loaded_at": registry.loaded_at,
        "active_ensemble_config": {
            "gbdt_weight": cfg.gbdt_weight,
            "iforest_weight": cfg.iforest_weight,
            "flag_threshold": cfg.flag_threshold,
            "block_threshold": cfg.block_threshold,
            "feature_scope": cfg.feature_scope,
        },
        "metadata": registry.metadata,
        "evaluation_report": registry.evaluation_report,
    }


@router.get("/config")
def get_scoring_config(db: Session = Depends(get_db)):
    cfg = load_active_ensemble_config(db)
    return {
        "gbdtWeight": cfg.gbdt_weight,
        "iforestWeight": cfg.iforest_weight,
        "flagThreshold": cfg.flag_threshold,
        "blockThreshold": cfg.block_threshold,
        "featureScope": cfg.feature_scope,
        "modelVersion": cfg.model_version,
    }


@router.put("/config")
def update_scoring_config(
    payload: EnsembleConfigSchema,
    db: Session = Depends(get_db),
    current_user: Optional[UserModel] = Depends(require_roles("ADMIN", "FRAUD_ANALYST")),
):
    pairs = {
        "gbdt_weight": str(payload.gbdt_weight),
        "iforest_weight": str(payload.iforest_weight),
        "flag_threshold": str(payload.flag_threshold),
        "block_threshold": str(payload.block_threshold),
    }
    for key, val in pairs.items():
        row = db.query(SystemConfigModel).filter(SystemConfigModel.key == key).first()
        if row:
            row.value = val
        else:
            db.add(SystemConfigModel(key=key, value=val))

    actor = current_user.name if current_user else "OPERATOR_SESSION"
    actor_role = current_user.role if current_user else "ADMIN"
    db.add(
        AuditLogModel(
            id=f"AUD-{uuid.uuid4().hex[:6].upper()}",
            actor=actor,
            actor_role=actor_role,
            action="UPDATE_SCORING_CONFIG",
            category="CONFIG",
            target_id="ENSEMBLE_POLICY",
            details=(
                f"Updated scoring weights (GBDT={payload.gbdt_weight:.2f}, IF={payload.iforest_weight:.2f}) "
                f"and thresholds (flag={payload.flag_threshold:.2f}, block={payload.block_threshold:.2f})."
            ),
        )
    )
    db.commit()
    return {
        "gbdtWeight": payload.gbdt_weight,
        "iforestWeight": payload.iforest_weight,
        "flagThreshold": payload.flag_threshold,
        "blockThreshold": payload.block_threshold,
        "featureScope": DEFAULT_ENSEMBLE_CONFIG.feature_scope,
        "modelVersion": DEFAULT_ENSEMBLE_CONFIG.model_version,
    }


# --- Honest External Adapter Status & System Health ---


def _collect_adapters_status() -> List[Dict[str, Any]]:
    settings = get_settings()
    kafka_configured = bool(os.getenv("KAFKA_BOOTSTRAP_SERVERS"))
    kafka_reachable = _check_tcp_reachable(settings.kafka_bootstrap_servers) if kafka_configured else False

    smtp_configured = bool(os.getenv("SMTP_HOST"))
    telegram_configured = bool(os.getenv("TELEGRAM_BOT_TOKEN"))
    twilio_configured = bool(os.getenv("TWILIO_ACCOUNT_SID"))
    siem_configured = bool(os.getenv("SIEM_WEBHOOK_URL"))

    now_iso = datetime.utcnow().isoformat() + "Z"
    return [
        {
            "id": "ADP-KAFKA",
            "name": "Kafka Event Stream Consumer",
            "type": "WEBHOOK",
            "status": "CONNECTED" if kafka_reachable else ("DISCONNECTED" if kafka_configured else "NOT_CONFIGURED"),
            "endpoint": settings.kafka_bootstrap_servers if kafka_configured else "Not configured (KAFKA_BOOTSTRAP_SERVERS unset)",
            "lastPing": now_iso,
            "latencyMs": 0,
        },
        {
            "id": "ADP-SMTP",
            "name": "SMTP Compliance Escalation Relay",
            "type": "EMAIL",
            "status": "CONFIGURED" if smtp_configured else "NOT_CONFIGURED",
            "endpoint": os.getenv("SMTP_HOST", "Not configured (SMTP_HOST unset)"),
            "lastPing": now_iso,
            "latencyMs": 0,
        },
        {
            "id": "ADP-TELEGRAM",
            "name": "Telegram SOC Alert Bot",
            "type": "TELEGRAM",
            "status": "CONFIGURED" if telegram_configured else "NOT_CONFIGURED",
            "endpoint": "Bot API configured" if telegram_configured else "Not configured (TELEGRAM_BOT_TOKEN unset)",
            "lastPing": now_iso,
            "latencyMs": 0,
        },
        {
            "id": "ADP-TWILIO",
            "name": "Twilio Cardholder OTP Step-Up",
            "type": "SMS",
            "status": "CONFIGURED" if twilio_configured else "NOT_CONFIGURED",
            "endpoint": "Twilio API configured" if twilio_configured else "Not configured (TWILIO_ACCOUNT_SID unset)",
            "lastPing": now_iso,
            "latencyMs": 0,
        },
        {
            "id": "ADP-SIEM",
            "name": "Enterprise SIEM Webhook",
            "type": "WEBHOOK",
            "status": "CONFIGURED" if siem_configured else "NOT_CONFIGURED",
            "endpoint": "Webhook URL configured" if siem_configured else "Not configured (SIEM_WEBHOOK_URL unset)",
            "lastPing": now_iso,
            "latencyMs": 0,
        },
    ]


@router.get("/adapters")
def list_adapters():
    return _collect_adapters_status()


@router.post("/adapters/{adapter_id}/ping")
def ping_adapter(adapter_id: str):
    t0 = time.perf_counter()
    adapters = _collect_adapters_status()
    target = next((a for a in adapters if a["id"] == adapter_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Adapter not found")
    target["latencyMs"] = round((time.perf_counter() - t0) * 1000.0, 2)
    target["lastPing"] = datetime.utcnow().isoformat() + "Z"
    return target


@router.get("/system/health", response_model=SystemHealthSchema)
def system_health_report(db: Session = Depends(get_db)):
    settings = get_settings()
    registry = get_model_registry()

    db_status = "Operational"
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_status = "Unavailable"

    tx_count = db.query(TransactionModel).count()
    dlq_count = db.query(DeadLetterMessageModel).count()

    kafka_configured = bool(os.getenv("KAFKA_BOOTSTRAP_SERVERS"))
    if not kafka_configured:
        kafka_status = "Not configured (REST API active)"
    elif _check_tcp_reachable(settings.kafka_bootstrap_servers):
        kafka_status = f"Connected ({settings.kafka_bootstrap_servers})"
    else:
        kafka_status = f"Disconnected ({settings.kafka_bootstrap_servers} unreachable)"

    overall = "HEALTHY" if (registry.is_ready and db_status == "Operational") else "DEGRADED"
    model_desc = (
        f"LOADED ({registry.model_version}, scope={registry.metadata.get('feature_scope', 'pre_auth')})"
        if registry.is_ready
        else f"{registry.status}: {registry.error_detail or 'Model artifacts missing'}"
    )

    return SystemHealthSchema(
        status=overall,
        uptime_seconds=int(time.monotonic() - PROCESS_STARTED_AT),
        database=db_status,
        kafka_broker=kafka_status,
        model_status=model_desc,
        model_version=registry.model_version,
        feature_scope=str(registry.metadata.get("feature_scope", "pre_auth")),
        total_transactions_ingested=tx_count,
        dead_letter_queue_count=dlq_count,
    )


# --- Real Credential Verification & RBAC Auth ---


@router.get("/auth/users")
def list_operator_accounts(db: Session = Depends(get_db)):
    users = db.query(UserModel).all()
    return [
        {
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "role": u.role,
            "department": u.department,
        }
        for u in users
    ]


@router.post("/auth/login")
def login(credentials: LoginRequestSchema, db: Session = Depends(get_db)):
    """Verifies email + PBKDF2 password hash and returns a signed HMAC-SHA256 bearer token."""
    user = db.query(UserModel).filter(UserModel.email == credentials.email.strip().lower()).first()
    if not user or not verify_password(credentials.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    settings = get_settings()
    token = create_access_token(
        user_id=user.id,
        email=user.email,
        role=user.role,
        ttl_hours=settings.auth_token_ttl_hours,
    )
    db.add(
        AuditLogModel(
            id=f"AUD-{uuid.uuid4().hex[:6].upper()}",
            actor=user.name,
            actor_role=user.role,
            action="USER_LOGIN_SUCCESS",
            category="AUTH",
            target_id=user.id,
            details=f"Authenticated operator session for {user.email} ({user.role}).",
        )
    )
    db.commit()
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "role": user.role,
            "department": user.department,
        },
        "expires_in_hours": settings.auth_token_ttl_hours,
    }


# --- PaySim Sample Dataset Endpoint ---


@router.get("/dataset/paysim")
def get_paysim_dataset_records(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    is_fraud: Optional[int] = None,
):
    """Returns records from the PaySim sample dataset included in data/paysim/paysim_sample.csv."""
    csv_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "data", "paysim", "paysim_sample.csv")
    )
    if not os.path.exists(csv_path):
        raise HTTPException(status_code=404, detail="PaySim sample dataset file not found")

    records = []
    with open(csv_path, mode="r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for idx, row in enumerate(reader):
            fraud_val = int(row.get("isFraud", 0))
            if is_fraud is not None and fraud_val != is_fraud:
                continue
            records.append(
                {
                    "index": idx + 1,
                    "step": int(row.get("step", 1)),
                    "type": row.get("type", "PAYMENT"),
                    "amount": float(row.get("amount", 0.0)),
                    "nameOrig": row.get("nameOrig", ""),
                    "oldbalanceOrg": float(row.get("oldbalanceOrg", 0.0)),
                    "newbalanceOrig": float(row.get("newbalanceOrig", 0.0)),
                    "nameDest": row.get("nameDest", ""),
                    "oldbalanceDest": float(row.get("oldbalanceDest", 0.0)),
                    "newbalanceDest": float(row.get("newbalanceDest", 0.0)),
                    "isFraud": fraud_val,
                    "isFlaggedFraud": int(row.get("isFlaggedFraud", 0)),
                }
            )

    total = len(records)
    return {
        "dataset_name": "PaySim Benchmark Sample (data/paysim/paysim_sample.csv)",
        "source": "https://www.kaggle.com/datasets/ealaxi/paysim1",
        "is_synthetic_fallback": False,
        "total_records": total,
        "items": records[offset : offset + limit],
    }
