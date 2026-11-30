import os
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from backend.core.config import get_settings

settings = get_settings()
DATABASE_URL = settings.database_url

if DATABASE_URL.startswith("sqlite:///"):
    db_path = DATABASE_URL.replace("sqlite:///", "", 1)
    db_dir = os.path.dirname(db_path)
    if db_dir and db_dir != ".":
        os.makedirs(db_dir, exist_ok=True)

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if "sqlite" in DATABASE_URL else {},
    pool_pre_ping=True,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def ensure_database_schema(bind_engine=engine) -> None:
    """Create missing tables and safely add new columns on existing local SQLite/Postgres DBs."""
    # Ensure all models are imported before create_all
    from backend.database import models  # noqa: F401

    Base.metadata.create_all(bind=bind_engine)

    inspector = inspect(bind_engine)
    if "transactions" in inspector.get_table_names():
        existing_cols = {col["name"] for col in inspector.get_columns("transactions")}
        expected_additions = {
            "model_version": "VARCHAR",
            "feature_scope": "VARCHAR",
            "data_source": "VARCHAR",
            "ml_decision": "VARCHAR",
            "rule_override": "BOOLEAN",
            "model_explanations_json": "TEXT",
            "post_settlement_audit_json": "TEXT",
            "explainability_latency_ms": "FLOAT",
            "db_latency_ms": "FLOAT",
        }
        with bind_engine.begin() as conn:
            for col_name, col_type in expected_additions.items():
                if col_name not in existing_cols:
                    conn.execute(text(f"ALTER TABLE transactions ADD COLUMN {col_name} {col_type}"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
