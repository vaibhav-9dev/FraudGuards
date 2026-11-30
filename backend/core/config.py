"""
Centralized configuration and scoring policy for FRAUDGUARD AI.
Single source of truth shared by FastAPI backend, ML inference, Kafka consumer, and frontend config sync.
"""

import os
from dataclasses import dataclass, field
from typing import Dict, List


@dataclass(frozen=True)
class EnsembleConfig:
    gbdt_weight: float = 0.70
    iforest_weight: float = 0.30
    flag_threshold: float = 0.45
    block_threshold: float = 0.75
    feature_scope: str = "pre_auth"
    model_version: str = "3.0.0-real-ml"


DEFAULT_ENSEMBLE_CONFIG = EnsembleConfig()


def _parse_origins(raw: str) -> List[str]:
    origins = [o.strip() for o in raw.split(",") if o.strip()]
    return origins or ["http://localhost:3000", "http://127.0.0.1:3000"]


def _default_database_url() -> str:
    env_url = os.getenv("DATABASE_URL", "").strip()
    if env_url:
        return env_url
    if os.getenv("VERCEL") or not os.access(".", os.W_OK):
        return "sqlite:////tmp/fraud_database.db"
    return "sqlite:///./fraud_database.db"


@dataclass
class AppSettings:
    environment: str = field(default_factory=lambda: os.getenv("ENVIRONMENT", "development").lower())
    app_name: str = "FRAUDGUARD AI - Real-Time Payment Fraud Detection System"
    api_version: str = "3.0.0"
    model_version: str = DEFAULT_ENSEMBLE_CONFIG.model_version
    database_url: str = field(default_factory=_default_database_url)
    model_dir: str = field(
        default_factory=lambda: os.getenv(
            "MODEL_DIR",
            os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "models")),
        )
    )
    kafka_bootstrap_servers: str = field(default_factory=lambda: os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092"))
    kafka_topic: str = field(default_factory=lambda: os.getenv("KAFKA_TOPIC", "payment-transactions"))
    kafka_dlq_topic: str = field(default_factory=lambda: os.getenv("KAFKA_DLQ_TOPIC", "payment-transactions-dlq"))
    allowed_origins: List[str] = field(
        default_factory=lambda: _parse_origins(
            os.getenv(
                "ALLOWED_ORIGINS",
                ",".join(
                    filter(
                        None,
                        [
                            "http://localhost:3000",
                            "http://127.0.0.1:3000",
                            os.getenv("APP_URL", "").strip() if os.getenv("APP_URL", "").startswith("http") else "",
                        ],
                    )
                ),
            )
        )
    )
    max_request_body_bytes: int = field(default_factory=lambda: int(os.getenv("MAX_REQUEST_BODY_BYTES", str(2 * 1024 * 1024))))
    rate_limit_per_minute: int = field(default_factory=lambda: int(os.getenv("RATE_LIMIT_PER_MINUTE", "600")))
    max_dataset_size_bytes: int = field(default_factory=lambda: int(os.getenv("MAX_DATASET_SIZE_BYTES", str(20 * 1024 * 1024))))
    auth_token_ttl_hours: int = 24
    # Ephemeral random key in dev if JWT_SECRET is not set; production should explicitly set JWT_SECRET.
    jwt_secret: str = field(default_factory=lambda: os.getenv("JWT_SECRET", ""))

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


def get_settings() -> AppSettings:
    return AppSettings()
