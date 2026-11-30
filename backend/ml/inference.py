"""
Trained ML model artifact loader and inference engine for FRAUDGUARD AI.

Strict Reliability Contract:
- Loads preprocessor.joblib, gbdt_model.joblib, isolation_forest.joblib,
  iforest_calibrator.joblib, baseline_rf_model.joblib, model_metadata.json,
  and evaluation_report.json from settings.model_dir.
- Verifies feature ordering and temporal scope against PRE_AUTH_FEATURE_NAMES.
- NEVER falls back to synthetic/hardcoded logistic formulas if artifacts are missing or corrupted.
"""

import json
import logging
import os
import threading
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import joblib
import numpy as np

from backend.core.config import DEFAULT_ENSEMBLE_CONFIG, EnsembleConfig, get_settings
from backend.ml.explainability import compute_local_feature_explanations
from backend.ml.feature_engineering import PRE_AUTH_FEATURE_NAMES, PaySimFeatureEngineer
from backend.ml.scoring import ScoringDecision, combine_ensemble_and_rules

logger = logging.getLogger("fraudguard.ml.inference")


class ModelUnavailableError(RuntimeError):
    """Raised when trained ML artifacts are missing, corrupted, or schema-mismatched."""


@dataclass
class InferenceResult:
    scoring: ScoringDecision
    pre_auth_features: Dict[str, float]
    post_settlement_audit: Dict[str, float]
    feature_contributions: List[Dict[str, Any]]
    latency_ms: Dict[str, float]
    model_version: str
    feature_scope: str


class FraudModelRegistry:
    REQUIRED_ARTIFACTS = (
        "preprocessor.joblib",
        "gbdt_model.joblib",
        "isolation_forest.joblib",
        "iforest_calibrator.joblib",
        "baseline_rf_model.joblib",
        "model_metadata.json",
    )

    def __init__(self, model_dir: Optional[str] = None):
        self.model_dir = model_dir or get_settings().model_dir
        self._lock = threading.RLock()
        self.status: str = "UNINITIALIZED"  # LOADED | MISSING | CORRUPTED
        self.error_detail: Optional[str] = None
        self.loaded_at: Optional[str] = None

        self.preprocessor: Any = None
        self.gbdt_model: Any = None
        self.isolation_forest: Any = None
        self.iforest_calibrator: Any = None
        self.baseline_rf_model: Any = None
        self.feature_medians_scaled: Optional[np.ndarray] = None
        self.metadata: Dict[str, Any] = {}
        self.evaluation_report: Dict[str, Any] = {}

    def load(self) -> bool:
        with self._lock:
            missing = [
                fname
                for fname in self.REQUIRED_ARTIFACTS
                if not os.path.exists(os.path.join(self.model_dir, fname))
            ]
            if missing:
                self.status = "MISSING"
                self.error_detail = f"Missing required ML artifacts in {self.model_dir}: {', '.join(missing)}"
                self._clear_loaded_models()
                logger.error(self.error_detail)
                return False

            try:
                with open(os.path.join(self.model_dir, "model_metadata.json"), "r", encoding="utf-8") as f:
                    metadata = json.load(f)

                if metadata.get("feature_names") != PRE_AUTH_FEATURE_NAMES:
                    raise ValueError(
                        "Model metadata feature_names mismatch expected PRE_AUTH_FEATURE_NAMES."
                    )
                if metadata.get("feature_scope") != "pre_auth":
                    raise ValueError("Model metadata feature_scope must be 'pre_auth'.")

                preprocessor = joblib.load(os.path.join(self.model_dir, "preprocessor.joblib"))
                gbdt_model = joblib.load(os.path.join(self.model_dir, "gbdt_model.joblib"))
                isolation_forest = joblib.load(os.path.join(self.model_dir, "isolation_forest.joblib"))
                iforest_calibrator = joblib.load(os.path.join(self.model_dir, "iforest_calibrator.joblib"))
                baseline_rf_model = joblib.load(os.path.join(self.model_dir, "baseline_rf_model.joblib"))

                # Sanity-check model interfaces & feature dimension
                probe = np.zeros((1, len(PRE_AUTH_FEATURE_NAMES)), dtype=np.float64)
                probe_scaled = preprocessor.transform(probe)
                _ = gbdt_model.predict_proba(probe_scaled)
                _ = isolation_forest.decision_function(probe_scaled)
                _ = iforest_calibrator.predict_proba(np.array([[0.0]]))
                _ = baseline_rf_model.predict_proba(probe_scaled)

                eval_path = os.path.join(self.model_dir, "evaluation_report.json")
                evaluation_report: Dict[str, Any] = {}
                if os.path.exists(eval_path):
                    with open(eval_path, "r", encoding="utf-8") as ef:
                        evaluation_report = json.load(ef)

                medians_list = metadata.get("feature_medians_scaled")
                if isinstance(medians_list, list) and len(medians_list) == len(PRE_AUTH_FEATURE_NAMES):
                    medians_arr = np.array(medians_list, dtype=np.float64)
                else:
                    medians_arr = np.zeros(len(PRE_AUTH_FEATURE_NAMES), dtype=np.float64)

                self.preprocessor = preprocessor
                self.gbdt_model = gbdt_model
                self.isolation_forest = isolation_forest
                self.iforest_calibrator = iforest_calibrator
                self.baseline_rf_model = baseline_rf_model
                self.feature_medians_scaled = medians_arr
                self.metadata = metadata
                self.evaluation_report = evaluation_report
                self.status = "LOADED"
                self.error_detail = None
                self.loaded_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

                logger.info(
                    "Loaded ML artifacts successfully (version=%s, scope=%s)",
                    self.model_version,
                    metadata.get("feature_scope"),
                )
                return True
            except Exception as exc:
                self.status = "CORRUPTED"
                self.error_detail = f"Failed to load ML artifacts from {self.model_dir}: {exc}"
                self._clear_loaded_models()
                logger.exception(self.error_detail)
                return False

    def _clear_loaded_models(self) -> None:
        self.preprocessor = None
        self.gbdt_model = None
        self.isolation_forest = None
        self.iforest_calibrator = None
        self.baseline_rf_model = None
        self.feature_medians_scaled = None
        self.metadata = {}
        self.evaluation_report = {}

    @property
    def is_ready(self) -> bool:
        return (
            self.status == "LOADED"
            and self.preprocessor is not None
            and self.gbdt_model is not None
            and self.isolation_forest is not None
            and self.iforest_calibrator is not None
            and self.baseline_rf_model is not None
        )

    @property
    def model_version(self) -> str:
        return str(self.metadata.get("model_version") or DEFAULT_ENSEMBLE_CONFIG.model_version)

    def ensure_loaded(self) -> None:
        if not self.is_ready:
            self.load()
        if not self.is_ready:
            raise ModelUnavailableError(
                self.error_detail or "Trained ML artifacts are not available. Run training pipeline first."
            )

    def predict(
        self,
        tx_dict: Dict[str, Any],
        config: EnsembleConfig = DEFAULT_ENSEMBLE_CONFIG,
    ) -> InferenceResult:
        with self._lock:
            self.ensure_loaded()

            t0 = time.perf_counter()

            # Stage 1: Temporal-safe Pre-Auth Feature Extraction & Separate Settlement Audit
            t_fe0 = time.perf_counter()
            pre_auth_features = PaySimFeatureEngineer.extract_pre_auth_features(tx_dict)
            post_settlement_audit = PaySimFeatureEngineer.extract_post_settlement_features(tx_dict)
            x_raw = np.array([[pre_auth_features[name] for name in PRE_AUTH_FEATURE_NAMES]], dtype=np.float64)
            x_scaled = self.preprocessor.transform(x_raw)
            t_fe1 = time.perf_counter()
            fe_ms = (t_fe1 - t_fe0) * 1000.0

            # Stage 2: Actual Trained Model Inference (GBDT + Calibrated Isolation Forest + RF Baseline)
            t_inf0 = time.perf_counter()
            gbdt_prob = float(self.gbdt_model.predict_proba(x_scaled)[0, 1])

            # Isolation Forest raw anomaly: negative decision_function means more anomalous
            raw_if_anomaly = float(-self.isolation_forest.decision_function(x_scaled)[0])
            iforest_prob = float(self.iforest_calibrator.predict_proba(np.array([[raw_if_anomaly]]))[0, 1])

            rf_prob = float(self.baseline_rf_model.predict_proba(x_scaled)[0, 1])
            t_inf1 = time.perf_counter()
            inf_ms = (t_inf1 - t_inf0) * 1000.0

            # Stage 3: Local Explainability (exact single-feature median ablation on trained GBDT)
            t_exp0 = time.perf_counter()
            feature_contributions = compute_local_feature_explanations(
                x_raw=x_raw,
                x_scaled=x_scaled,
                preprocessor=self.preprocessor,
                gbdt_model=self.gbdt_model,
                base_gbdt_prob=gbdt_prob,
                feature_medians_scaled=self.feature_medians_scaled,
                top_k=6,
            )
            t_exp1 = time.perf_counter()
            exp_ms = (t_exp1 - t_exp0) * 1000.0

            # Stage 4: Centralized Ensemble Combination & Separate Policy Rules
            t_rule0 = time.perf_counter()
            scoring = combine_ensemble_and_rules(
                gbdt_probability=gbdt_prob,
                iforest_anomaly_score=iforest_prob,
                rf_baseline_score=rf_prob,
                tx_dict=tx_dict,
                pre_auth_features=pre_auth_features,
                config=config,
            )
            t_rule1 = time.perf_counter()
            rules_ms = (t_rule1 - t_rule0) * 1000.0

            pipeline_ms = (time.perf_counter() - t0) * 1000.0

            return InferenceResult(
                scoring=scoring,
                pre_auth_features=pre_auth_features,
                post_settlement_audit=post_settlement_audit,
                feature_contributions=feature_contributions,
                latency_ms={
                    "feature_extraction": round(fe_ms, 3),
                    "model_inference": round(inf_ms, 3),
                    "explainability": round(exp_ms, 3),
                    "decision_rules": round(rules_ms, 3),
                    "pipeline_processing": round(pipeline_ms, 3),
                },
                model_version=self.model_version,
                feature_scope=str(self.metadata.get("feature_scope", "pre_auth")),
            )


_REGISTRY_LOCK = threading.Lock()
_DEFAULT_REGISTRY: Optional[FraudModelRegistry] = None


def get_model_registry(model_dir: Optional[str] = None) -> FraudModelRegistry:
    global _DEFAULT_REGISTRY
    with _REGISTRY_LOCK:
        target_dir = model_dir or get_settings().model_dir
        if _DEFAULT_REGISTRY is None or _DEFAULT_REGISTRY.model_dir != target_dir:
            _DEFAULT_REGISTRY = FraudModelRegistry(model_dir=target_dir)
            _DEFAULT_REGISTRY.load()
        return _DEFAULT_REGISTRY


def reset_model_registry_cache() -> None:
    global _DEFAULT_REGISTRY
    with _REGISTRY_LOCK:
        _DEFAULT_REGISTRY = None
