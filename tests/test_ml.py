import json
import os
import shutil

import numpy as np
import pandas as pd
import pytest

from backend.core.config import EnsembleConfig
from backend.ml.feature_engineering import (
    PRE_AUTH_FEATURE_NAMES,
    PaySimFeatureEngineer,
)
from backend.ml.inference import FraudModelRegistry, ModelUnavailableError
from backend.ml.trainer import chronological_three_way_split, train_models


def test_pre_auth_feature_names_exclude_post_settlement_and_labels():
    forbidden = {
        "newbalanceOrig",
        "newbalanceDest",
        "error_balance_orig",
        "error_balance_dest",
        "isFraud",
        "isFlaggedFraud",
    }
    assert not (set(PRE_AUTH_FEATURE_NAMES) & forbidden)
    assert len(PRE_AUTH_FEATURE_NAMES) == 14


def test_feature_engineering_no_target_or_settlement_leakage():
    base_input = {
        "step": 48,
        "type": "TRANSFER",
        "amount": 250000.0,
        "nameOrig": "C123456",
        "oldbalanceOrg": 250000.0,
        "nameDest": "C987654",
        "oldbalanceDest": 0.0,
    }
    leaky_variant = {
        **base_input,
        "newbalanceOrig": 99999.0,
        "newbalanceDest": 99999.0,
        "isFraud": 1,
        "isFlaggedFraud": 1,
    }

    vec_a = PaySimFeatureEngineer.to_ordered_array(base_input)
    vec_b = PaySimFeatureEngineer.to_ordered_array(leaky_variant)

    np.testing.assert_allclose(vec_a, vec_b)

    pre_auth = PaySimFeatureEngineer.extract_pre_auth_features(leaky_variant)
    assert "isFraud" not in pre_auth
    assert "isFlaggedFraud" not in pre_auth
    assert "newbalanceOrig" not in pre_auth
    assert pre_auth["would_drain_origin"] == 1.0
    assert pre_auth["orig_amount_to_balance_ratio"] >= 0.99
    assert pre_auth["is_high_risk_type"] == 1.0
    assert pre_auth["is_dest_zero_pre_tx"] == 1.0

    audit = PaySimFeatureEngineer.extract_post_settlement_features(leaky_variant)
    assert "error_balance_orig" in audit
    assert "error_balance_dest" in audit


def test_chronological_three_way_split_preserves_order():
    df = pd.DataFrame(
        {
            "step": [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
            "isFraud": [0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0],
        }
    )
    shuffled = df.sample(frac=1.0, random_state=42)
    train_df, val_df, test_df = chronological_three_way_split(shuffled)

    assert len(train_df) + len(val_df) + len(test_df) == len(df)
    assert train_df["step"].max() <= val_df["step"].min()
    assert val_df["step"].max() <= test_df["step"].min()


def test_real_trained_models_inference_and_explainability():
    registry = FraudModelRegistry()
    assert registry.load() is True
    assert registry.is_ready is True

    legit = registry.predict(
        {
            "step": 24,
            "type": "PAYMENT",
            "amount": 34.50,
            "oldbalanceOrg": 850.0,
            "oldbalanceDest": 0.0,
            "nameOrig": "C1029384",
            "nameDest": "M9823412",
        }
    )
    fraud = registry.predict(
        {
            "step": 110,
            "type": "TRANSFER",
            "amount": 450000.0,
            "oldbalanceOrg": 450000.0,
            "oldbalanceDest": 0.0,
            "nameOrig": "C5544332",
            "nameDest": "C9988776",
        }
    )

    assert legit.scoring.decision == "APPROVED"
    assert fraud.scoring.decision == "BLOCKED"
    assert fraud.scoring.gbdt_probability > legit.scoring.gbdt_probability
    assert fraud.scoring.iforest_anomaly_score > legit.scoring.iforest_anomaly_score
    assert fraud.scoring.rf_baseline_score > legit.scoring.rf_baseline_score
    assert fraud.scoring.gbdt_probability != pytest.approx(fraud.scoring.iforest_anomaly_score, abs=1e-6)
    assert len(fraud.feature_contributions) > 0
    assert all(c["method"] == "LOCAL_ABLATION_AND_ZSCORE" for c in fraud.feature_contributions)


def test_missing_or_corrupted_artifacts_fail_closed(tmp_path):
    empty_dir = tmp_path / "empty_models"
    empty_dir.mkdir()
    missing_reg = FraudModelRegistry(model_dir=str(empty_dir))
    assert missing_reg.load() is False
    assert missing_reg.status == "MISSING"
    with pytest.raises(ModelUnavailableError):
        missing_reg.predict(
            {
                "step": 10,
                "type": "PAYMENT",
                "amount": 25.0,
                "oldbalanceOrg": 500.0,
                "oldbalanceDest": 0.0,
            }
        )

    # Copy valid models then corrupt gbdt_model.joblib
    corrupt_dir = tmp_path / "corrupt_models"
    src_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend", "models"))
    shutil.copytree(src_dir, corrupt_dir)
    (corrupt_dir / "gbdt_model.joblib").write_bytes(b"corrupted-not-a-joblib-file")

    corrupt_reg = FraudModelRegistry(model_dir=str(corrupt_dir))
    assert corrupt_reg.load() is False
    assert corrupt_reg.status == "CORRUPTED"
    with pytest.raises(ModelUnavailableError):
        corrupt_reg.predict(
            {
                "step": 10,
                "type": "PAYMENT",
                "amount": 25.0,
                "oldbalanceOrg": 500.0,
                "oldbalanceDest": 0.0,
            }
        )


def test_reproducible_training_pipeline_to_temp_dir(tmp_path):
    report = train_models(model_dir=str(tmp_path))
    assert os.path.exists(tmp_path / "gbdt_model.joblib")
    assert os.path.exists(tmp_path / "isolation_forest.joblib")
    assert os.path.exists(tmp_path / "iforest_calibrator.joblib")
    assert os.path.exists(tmp_path / "baseline_rf_model.joblib")
    assert os.path.exists(tmp_path / "preprocessor.joblib")
    assert os.path.exists(tmp_path / "model_metadata.json")
    assert os.path.exists(tmp_path / "evaluation_report.json")

    with open(tmp_path / "model_metadata.json", "r", encoding="utf-8") as f:
        meta = json.load(f)
    assert meta["feature_names"] == PRE_AUTH_FEATURE_NAMES
    assert meta["feature_scope"] == "pre_auth"
    assert meta["is_synthetic_fallback"] is False
    assert "gbdt" in report["models"]
    assert "isolation_forest_calibrated" in report["models"]
    assert "random_forest_baseline" in report["models"]
    assert "ensemble" in report["models"]
