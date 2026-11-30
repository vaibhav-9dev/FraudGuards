import math
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator

TransactionChannel = Literal["PAYMENT", "TRANSFER", "CASH_OUT", "DEBIT", "CASH_IN"]


def _validate_finite_float(value: Optional[float], field_name: str, allow_none: bool = False) -> Optional[float]:
    if value is None:
        if allow_none:
            return None
        raise ValueError(f"{field_name} is required.")
    if not math.isfinite(value):
        raise ValueError(f"{field_name} must be a finite number.")
    return float(value)


class TransactionBase(BaseModel):
    step: int = Field(default=1, ge=0, le=1_000_000, description="PaySim chronological hour step")
    type: TransactionChannel = Field(..., description="Transaction channel: PAYMENT, TRANSFER, CASH_OUT, DEBIT, CASH_IN")
    amount: float = Field(..., gt=0, le=1e10, description="Transaction monetary value in USD")
    nameOrig: Optional[str] = Field(default=None, max_length=128, description="Sender account ID")
    oldbalanceOrg: float = Field(..., ge=0, le=1e10, description="Origin balance prior to transaction")
    newbalanceOrig: Optional[float] = Field(
        default=None,
        ge=0,
        le=1e10,
        description="Optional post-settlement origin balance (never used in pre-auth ML inference)",
    )
    nameDest: Optional[str] = Field(default=None, max_length=128, description="Recipient account or merchant ID")
    oldbalanceDest: float = Field(..., ge=0, le=1e10, description="Recipient balance prior to transaction")
    newbalanceDest: Optional[float] = Field(
        default=None,
        ge=0,
        le=1e10,
        description="Optional post-settlement recipient balance (never used in pre-auth ML inference)",
    )

    # Security & Context attributes (strictly optional)
    idempotency_key: Optional[str] = Field(default=None, max_length=128, description="Unique key for duplicate prevention")
    deviceId: Optional[str] = Field(default=None, max_length=128, description="Device fingerprint token")
    ipAddress: Optional[str] = Field(default=None, max_length=64, description="Client IP address")
    location: Optional[str] = Field(default=None, max_length=128, description="Geographic city/country string")
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    data_source: str = Field(default="API", max_length=32)
    is_simulated_demo: bool = Field(default=False)

    @field_validator("type", mode="before")
    @classmethod
    def normalize_channel(cls, v: Any) -> str:
        if not isinstance(v, str):
            raise ValueError("type must be a string.")
        return v.strip().upper()

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def clean_idempotency_key(cls, v: Any) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip()
        return s if s else None

    @field_validator("amount", "oldbalanceOrg", "oldbalanceDest")
    @classmethod
    def check_required_finite(cls, v: float, info) -> float:
        res = _validate_finite_float(v, info.field_name, allow_none=False)
        assert res is not None
        return res

    @field_validator("newbalanceOrig", "newbalanceDest", "latitude", "longitude")
    @classmethod
    def check_optional_finite(cls, v: Optional[float], info) -> Optional[float]:
        return _validate_finite_float(v, info.field_name, allow_none=True)


class TransactionCreate(TransactionBase):
    pass


class TransactionBatchCreate(BaseModel):
    transactions: List[TransactionCreate] = Field(..., min_length=1, max_length=500)


class FeatureContribution(BaseModel):
    feature: str
    label: str
    value: Any
    raw_value: Optional[float] = None
    impact: str
    score_contribution: float
    z_score: Optional[float] = None
    method: str = "LOCAL_ABLATION_AND_ZSCORE"


class PredictionResponse(BaseModel):
    transaction_id: str
    idempotency_key: Optional[str] = None
    is_duplicate: bool = False
    ml_decision: str
    decision: str  # APPROVED, FLAGGED, BLOCKED
    risk_level: str  # LOW, MEDIUM, HIGH
    rule_override: bool = False
    fraud_probability: float
    anomaly_score: float
    random_forest_baseline_score: float = 0.0
    ensemble_score: float
    risk_score_100: int
    rationale: str
    triggered_rules: List[str] = []
    feature_contributions: List[FeatureContribution] = []
    explainability_method: str = "LOCAL_ABLATION_AND_ZSCORE"
    post_settlement_audit: Dict[str, float] = {}
    latency_ms: Dict[str, float]
    model_version: str
    feature_scope: str = "pre_auth"
    data_source: str = "API"
    is_simulated_demo: bool = False
    timestamp: str


class BatchPredictionResponse(BaseModel):
    processed_count: int
    duplicates_detected: int
    flagged_count: int
    blocked_count: int
    results: List[PredictionResponse]
    batch_latency_ms: float


class FraudAlertSchema(BaseModel):
    id: str
    transaction_id: str
    amount: float
    currency: str = "USD"
    timestamp: str
    risk_score: float
    risk_score_100: int
    severity: str
    status: str
    primary_reason: str
    model_responsible: str
    suggested_action: Optional[str] = None
    case_id: Optional[str] = None
    assigned_analyst: Optional[str] = None
    resolution_notes: Optional[str] = None


class AlertUpdateSchema(BaseModel):
    status: Literal["PENDING", "UNDER_REVIEW", "RESOLVED", "FALSE_POSITIVE"]
    assigned_analyst: Optional[str] = Field(default=None, max_length=128)
    resolution_notes: Optional[str] = Field(default=None, max_length=1000)


class CaseCreateSchema(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    priority: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "HIGH"
    transaction_id: str = Field(..., min_length=2, max_length=64)
    customer_id: str = Field(..., min_length=2, max_length=64)
    alert_id: Optional[str] = Field(default=None, max_length=64)
    initial_note: Optional[str] = Field(default=None, max_length=2000)


class CaseUpdateStatusSchema(BaseModel):
    status: Literal["OPEN", "IN_PROGRESS", "CLOSED", "ESCALATED_LEGAL"]
    resolution: Optional[Literal["CONFIRMED_FRAUD", "FALSE_POSITIVE_LEGITIMATE", "INCONCLUSIVE"]] = None
    closure_reason: Optional[str] = Field(default=None, max_length=2000)


class CaseNoteCreateSchema(BaseModel):
    author: str = Field(..., min_length=2, max_length=128)
    author_role: str = Field(default="FRAUD_ANALYST", max_length=64)
    content: str = Field(..., min_length=1, max_length=2000)


class EnsembleConfigSchema(BaseModel):
    gbdt_weight: float = Field(..., ge=0.0, le=1.0)
    iforest_weight: float = Field(..., ge=0.0, le=1.0)
    flag_threshold: float = Field(..., gt=0.0, lt=1.0)
    block_threshold: float = Field(..., gt=0.0, le=1.0)

    @model_validator(mode="after")
    def validate_weights_and_thresholds(self) -> "EnsembleConfigSchema":
        if self.gbdt_weight + self.iforest_weight <= 0.0:
            raise ValueError("Sum of gbdt_weight and iforest_weight must be > 0.")
        if self.flag_threshold >= self.block_threshold:
            raise ValueError("flag_threshold must be strictly less than block_threshold.")
        return self


class LoginRequestSchema(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)
    password: str = Field(..., min_length=4, max_length=200)


class SystemHealthSchema(BaseModel):
    status: str
    uptime_seconds: int
    database: str
    kafka_broker: str
    model_status: str
    model_version: str
    feature_scope: str
    total_transactions_ingested: int
    dead_letter_queue_count: int
