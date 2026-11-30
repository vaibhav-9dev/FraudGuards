"""
Reproducible Chronological ML Training & Evaluation Pipeline for FRAUDGUARD AI.

Pipeline stages:
1. Load PaySim CSV chronologically (no shuffling; no target leakage).
2. Perform strict chronological 3-way split (Train 60% / Validation 20% / Test 20%).
3. Fit preprocessing Pipeline (SimpleImputer(median) + StandardScaler) ONLY on Train.
4. Train:
   - GradientBoostingClassifier (balanced sample weights, random_state=42)
   - IsolationForest (unsupervised, fitted ONLY on legitimate Train records y==0)
   - LogisticRegression calibrator on Validation IsolationForest raw anomaly scores
   - RandomForestClassifier genuine supervised baseline (class_weight="balanced", random_state=42)
5. Select Precision-Recall F1-optimal threshold on Validation set.
6. Evaluate all models + Dual Ensemble on unseen chronological Test set (ROC-AUC, PR-AUC,
   Precision, Recall, F1, FPR, Confusion Matrix, measured inference latency).
7. Persist all artifacts, model_metadata.json, and evaluation_report.json into backend/models/.
"""

import argparse
import json
import os
import time
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier, IsolationForest, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    auc,
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.utils.class_weight import compute_sample_weight

from backend.core.config import DEFAULT_ENSEMBLE_CONFIG, get_settings
from backend.ml.feature_engineering import PRE_AUTH_FEATURE_NAMES, PaySimFeatureEngineer

RANDOM_SEED = 42


def generate_synthetic_paysim_fallback(n_samples: int = 5000, seed: int = RANDOM_SEED) -> pd.DataFrame:
    """
    Explicitly labeled synthetic fallback dataset generator used ONLY when no real PaySim CSV
    is available and synthetic fallback is explicitly permitted.
    NEVER represent metrics from this generator as real-world fraud detection performance.
    """
    rng = np.random.default_rng(seed)
    types = rng.choice(
        ["PAYMENT", "CASH_OUT", "CASH_IN", "TRANSFER", "DEBIT"],
        size=n_samples,
        p=[0.40, 0.35, 0.15, 0.08, 0.02],
    )
    amounts = rng.exponential(scale=2000.0, size=n_samples) + 10.0
    steps = np.sort(rng.integers(1, 745, size=n_samples))

    old_orig = amounts * rng.uniform(1.2, 5.0, size=n_samples)
    new_orig = np.maximum(0.0, old_orig - amounts)
    old_dest = rng.exponential(scale=5000.0, size=n_samples)
    new_dest = old_dest + amounts

    is_fraud = np.zeros(n_samples, dtype=int)
    fraud_indices = rng.choice(n_samples, size=max(30, int(n_samples * 0.02)), replace=False)

    for idx in fraud_indices:
        types[idx] = rng.choice(["TRANSFER", "CASH_OUT"])
        amounts[idx] = float(rng.uniform(50000.0, 300000.0))
        old_orig[idx] = amounts[idx]
        new_orig[idx] = 0.0
        old_dest[idx] = 0.0
        new_dest[idx] = 0.0 if types[idx] == "TRANSFER" else amounts[idx]
        is_fraud[idx] = 1

    return pd.DataFrame(
        {
            "step": steps,
            "type": types,
            "amount": amounts,
            "oldbalanceOrg": old_orig,
            "newbalanceOrig": new_orig,
            "oldbalanceDest": old_dest,
            "newbalanceDest": new_dest,
            "isFraud": is_fraud,
        }
    )


def chronological_three_way_split(
    df: pd.DataFrame,
    train_frac: float = 0.60,
    val_frac: float = 0.20,
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """
    Sorts stably by `step` ascending and slices into contiguous Train / Validation / Test sets
    while snapping to step boundaries where possible and verifying both classes appear in each split.
    """
    if "step" not in df.columns or "isFraud" not in df.columns:
        raise ValueError("Dataset must contain 'step' and 'isFraud' columns.")

    sorted_df = df.sort_values("step", kind="mergesort").reset_index(drop=True)
    n = len(sorted_df)
    if n < 15:
        raise ValueError(f"Dataset too small ({n} rows) for 3-way chronological split.")

    i_train = int(round(n * train_frac))
    i_val = int(round(n * (train_frac + val_frac)))

    # Snap split indices to clean step boundaries when adjacent steps match
    steps = sorted_df["step"].to_numpy()
    while i_train < n - 2 and steps[i_train] == steps[i_train - 1]:
        i_train += 1
    while i_val < n - 1 and steps[i_val] == steps[i_val - 1]:
        i_val += 1

    if i_train >= i_val or i_val >= n:
        i_train = int(round(n * train_frac))
        i_val = int(round(n * (train_frac + val_frac)))

    train_df = sorted_df.iloc[:i_train].copy()
    val_df = sorted_df.iloc[i_train:i_val].copy()
    test_df = sorted_df.iloc[i_val:].copy()

    for name, part in (("train", train_df), ("validation", val_df), ("test", test_df)):
        unique_classes = set(part["isFraud"].astype(int).unique().tolist())
        if len(unique_classes) < 2:
            raise ValueError(
                f"Chronological {name} split has single class {unique_classes}; cannot compute supervised metrics."
            )

    return train_df, val_df, test_df


def _downsample_curve(x_vals: np.ndarray, y_vals: np.ndarray, max_points: int = 30) -> List[Dict[str, float]]:
    if len(x_vals) == 0:
        return []
    if len(x_vals) <= max_points:
        indices = np.arange(len(x_vals))
    else:
        indices = np.unique(np.linspace(0, len(x_vals) - 1, max_points, dtype=int))
    return [
        {"x": round(float(x_vals[i]), 4), "y": round(float(y_vals[i]), 4)}
        for i in indices
    ]


def _compute_binary_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float) -> Dict[str, Any]:
    y_pred = (y_prob >= threshold).astype(int)
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = (int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1]))
    fpr = float(fp / (fp + tn)) if (fp + tn) > 0 else 0.0

    roc_auc = float(roc_auc_score(y_true, y_prob))
    pr_auc = float(average_precision_score(y_true, y_prob))

    return {
        "threshold": round(float(threshold), 4),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "false_positive_rate": round(fpr, 4),
        "roc_auc": round(roc_auc, 4),
        "pr_auc": round(pr_auc, 4),
        "confusion_matrix": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
    }


def _select_pr_threshold(y_val: np.ndarray, y_val_prob: np.ndarray) -> Tuple[float, float]:
    precisions, recalls, thresholds = precision_recall_curve(y_val, y_val_prob)
    if len(thresholds) == 0:
        return DEFAULT_ENSEMBLE_CONFIG.flag_threshold, 0.0

    best_f1 = -1.0
    best_thresh = DEFAULT_ENSEMBLE_CONFIG.flag_threshold
    for i, thresh in enumerate(thresholds):
        p = float(precisions[i])
        r = float(recalls[i])
        f1 = (2.0 * p * r / (p + r)) if (p + r) > 0 else 0.0
        if f1 > best_f1:
            best_f1 = f1
            best_thresh = float(thresh)

    return round(float(np.clip(best_thresh, 0.15, 0.85)), 4), round(float(best_f1), 4)


def train_models(
    model_dir: Optional[str] = None,
    allow_synthetic_fallback: bool = False,
) -> Dict[str, Any]:
    settings = get_settings()
    target_model_dir = os.path.abspath(model_dir or settings.model_dir)
    os.makedirs(target_model_dir, exist_ok=True)

    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    raw_data_path = os.path.join(repo_root, "dataset", "raw", "PS_20174392719_1491204439457_log.csv")
    sample_data_path = os.path.join(repo_root, "data", "paysim", "paysim_sample.csv")

    is_synthetic_fallback = False
    if os.path.exists(raw_data_path):
        dataset_name = "PaySim Full Dataset (dataset/raw/PS_20174392719_1491204439457_log.csv)"
        dataset_note = "Real PaySim full transaction log (first 200,000 chronological records)."
        df = pd.read_csv(raw_data_path, nrows=200000)
    elif os.path.exists(sample_data_path):
        dataset_name = "PaySim Benchmark Sample (data/paysim/paysim_sample.csv)"
        dataset_note = (
            "Repository PaySim extract (91 rows, curated fraud-enriched sample with ~57.1% fraud rate). "
            "Holdout metrics reflect this small benchmark sample and should not be extrapolated as full-scale "
            "production accuracy on natural ~0.13% base-rate streams."
        )
        df = pd.read_csv(sample_data_path)
    elif allow_synthetic_fallback:
        dataset_name = "SYNTHETIC_FALLBACK_NOT_REAL_BENCHMARK"
        dataset_note = (
            "Synthetic PaySim-like fallback dataset generated because no PaySim CSV was found. "
            "Do NOT report metrics from this synthetic dataset as real-world fraud detection performance."
        )
        is_synthetic_fallback = True
        df = generate_synthetic_paysim_fallback(5000, seed=RANDOM_SEED)
    else:
        raise FileNotFoundError(
            f"No PaySim dataset CSV found at {raw_data_path} or {sample_data_path}. "
            "Provide a real CSV or pass --allow-synthetic-fallback."
        )

    print(f"[*] Training source: {dataset_name} ({len(df)} rows)")

    # Chronological 3-way partition (strictly sorted by step)
    train_df, val_df, test_df = chronological_three_way_split(df)

    # Identical pre-authorization feature extraction across all splits
    X_train_df = PaySimFeatureEngineer.transform_dataframe(train_df)
    X_val_df = PaySimFeatureEngineer.transform_dataframe(val_df)
    X_test_df = PaySimFeatureEngineer.transform_dataframe(test_df)

    y_train = train_df["isFraud"].astype(int).to_numpy()
    y_val = val_df["isFraud"].astype(int).to_numpy()
    y_test = test_df["isFraud"].astype(int).to_numpy()

    # Fit preprocessing pipeline ONLY on training split
    preprocessor = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )
    X_train_scaled = preprocessor.fit_transform(X_train_df.to_numpy(dtype=np.float64))
    X_val_scaled = preprocessor.transform(X_val_df.to_numpy(dtype=np.float64))
    X_test_scaled = preprocessor.transform(X_test_df.to_numpy(dtype=np.float64))
    feature_medians_scaled = np.median(X_train_scaled, axis=0).tolist()

    # 1. Supervised Primary Model: GradientBoostingClassifier
    sample_weights = compute_sample_weight(class_weight="balanced", y=y_train)
    gbdt_model = GradientBoostingClassifier(
        n_estimators=120,
        learning_rate=0.05,
        max_depth=4,
        subsample=0.85,
        random_state=RANDOM_SEED,
    )
    gbdt_model.fit(X_train_scaled, y_train, sample_weight=sample_weights)

    # 2. Unsupervised Anomaly Model: IsolationForest trained ONLY on legitimate transactions (y==0)
    X_train_legit = X_train_scaled[y_train == 0]
    isolation_forest = IsolationForest(
        n_estimators=150,
        contamination="auto",
        random_state=RANDOM_SEED,
    )
    isolation_forest.fit(X_train_legit)

    # Independent calibration of IsolationForest raw anomaly scores on validation split
    raw_if_val = (-isolation_forest.decision_function(X_val_scaled)).reshape(-1, 1)
    iforest_calibrator = Pipeline(
        steps=[
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(class_weight="balanced", C=10.0, random_state=RANDOM_SEED)),
        ]
    )
    iforest_calibrator.fit(raw_if_val, y_val)

    # 3. Genuine Supervised Baseline Model: RandomForestClassifier
    baseline_rf_model = RandomForestClassifier(
        n_estimators=120,
        max_depth=6,
        class_weight="balanced",
        random_state=RANDOM_SEED,
    )
    baseline_rf_model.fit(X_train_scaled, y_train)

    # Validation threshold selection via Precision-Recall F1 optimization
    val_gbdt_prob = gbdt_model.predict_proba(X_val_scaled)[:, 1]
    val_if_prob = iforest_calibrator.predict_proba(raw_if_val)[:, 1]
    val_ensemble_prob = (
        DEFAULT_ENSEMBLE_CONFIG.gbdt_weight * val_gbdt_prob
        + DEFAULT_ENSEMBLE_CONFIG.iforest_weight * val_if_prob
    )
    val_opt_threshold, val_opt_f1 = _select_pr_threshold(y_val, val_ensemble_prob)

    # Holdout Test Evaluation
    t_eval_start = time.perf_counter()
    test_gbdt_prob = gbdt_model.predict_proba(X_test_scaled)[:, 1]
    raw_if_test = (-isolation_forest.decision_function(X_test_scaled)).reshape(-1, 1)
    test_if_prob = iforest_calibrator.predict_proba(raw_if_test)[:, 1]
    test_rf_prob = baseline_rf_model.predict_proba(X_test_scaled)[:, 1]
    test_ensemble_prob = (
        DEFAULT_ENSEMBLE_CONFIG.gbdt_weight * test_gbdt_prob
        + DEFAULT_ENSEMBLE_CONFIG.iforest_weight * test_if_prob
    )
    eval_total_ms = (time.perf_counter() - t_eval_start) * 1000.0
    measured_per_tx_ms = round(float(eval_total_ms / max(1, len(X_test_scaled))), 4)

    gbdt_metrics = _compute_binary_metrics(y_test, test_gbdt_prob, DEFAULT_ENSEMBLE_CONFIG.flag_threshold)
    iforest_metrics = _compute_binary_metrics(y_test, test_if_prob, DEFAULT_ENSEMBLE_CONFIG.flag_threshold)
    rf_metrics = _compute_binary_metrics(y_test, test_rf_prob, DEFAULT_ENSEMBLE_CONFIG.flag_threshold)
    ensemble_metrics_policy = _compute_binary_metrics(
        y_test, test_ensemble_prob, DEFAULT_ENSEMBLE_CONFIG.flag_threshold
    )
    ensemble_metrics_val_opt = _compute_binary_metrics(y_test, test_ensemble_prob, val_opt_threshold)

    fpr_curve, tpr_curve, _ = roc_curve(y_test, test_ensemble_prob)
    pr_prec, pr_rec, _ = precision_recall_curve(y_test, test_ensemble_prob)

    feature_importances = sorted(
        [
            {"feature": name, "importance": round(float(imp), 4)}
            for name, imp in zip(PRE_AUTH_FEATURE_NAMES, gbdt_model.feature_importances_)
        ],
        key=lambda x: x["importance"],
        reverse=True,
    )

    trained_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    metadata: Dict[str, Any] = {
        "model_version": DEFAULT_ENSEMBLE_CONFIG.model_version,
        "trained_at": trained_at,
        "random_seed": RANDOM_SEED,
        "feature_scope": "pre_auth",
        "feature_names": PRE_AUTH_FEATURE_NAMES,
        "feature_medians_scaled": [round(float(v), 6) for v in feature_medians_scaled],
        "dataset_name": dataset_name,
        "dataset_note": dataset_note,
        "is_synthetic_fallback": is_synthetic_fallback,
        "total_rows": int(len(df)),
        "split_strategy": "chronological_step_ordered_3way",
        "split_counts": {
            "train": int(len(train_df)),
            "validation": int(len(val_df)),
            "test": int(len(test_df)),
        },
        "split_fraud_counts": {
            "train": int(y_train.sum()),
            "validation": int(y_val.sum()),
            "test": int(y_test.sum()),
        },
        "step_ranges": {
            "train": [int(train_df["step"].min()), int(train_df["step"].max())],
            "validation": [int(val_df["step"].min()), int(val_df["step"].max())],
            "test": [int(test_df["step"].min()), int(test_df["step"].max())],
        },
        "ensemble_config": {
            "gbdt_weight": DEFAULT_ENSEMBLE_CONFIG.gbdt_weight,
            "iforest_weight": DEFAULT_ENSEMBLE_CONFIG.iforest_weight,
            "flag_threshold": DEFAULT_ENSEMBLE_CONFIG.flag_threshold,
            "block_threshold": DEFAULT_ENSEMBLE_CONFIG.block_threshold,
            "validation_pr_f1_threshold": val_opt_threshold,
        },
    }

    evaluation_report: Dict[str, Any] = {
        "model_version": DEFAULT_ENSEMBLE_CONFIG.model_version,
        "trained_at": trained_at,
        "feature_scope": "pre_auth",
        "dataset_name": dataset_name,
        "dataset_note": dataset_note,
        "is_synthetic_fallback": is_synthetic_fallback,
        "split_counts": metadata["split_counts"],
        "split_fraud_counts": metadata["split_fraud_counts"],
        "step_ranges": metadata["step_ranges"],
        "validation_threshold_selection": {
            "method": "validation_precision_recall_f1_max",
            "selected_threshold": val_opt_threshold,
            "validation_f1_at_threshold": val_opt_f1,
            "configured_flag_threshold": DEFAULT_ENSEMBLE_CONFIG.flag_threshold,
            "configured_block_threshold": DEFAULT_ENSEMBLE_CONFIG.block_threshold,
        },
        "measured_batch_inference_ms_per_tx": measured_per_tx_ms,
        "models": {
            "ensemble": ensemble_metrics_policy,
            "ensemble_val_threshold": ensemble_metrics_val_opt,
            "gbdt": gbdt_metrics,
            "isolation_forest_calibrated": iforest_metrics,
            "random_forest_baseline": rf_metrics,
        },
        "roc_curve": _downsample_curve(fpr_curve, tpr_curve, max_points=30),
        "pr_curve": _downsample_curve(pr_rec[::-1], pr_prec[::-1], max_points=30),
        "feature_importances": feature_importances,
    }

    # Persist artifacts atomically
    joblib.dump(preprocessor, os.path.join(target_model_dir, "preprocessor.joblib"))
    joblib.dump(gbdt_model, os.path.join(target_model_dir, "gbdt_model.joblib"))
    joblib.dump(isolation_forest, os.path.join(target_model_dir, "isolation_forest.joblib"))
    joblib.dump(iforest_calibrator, os.path.join(target_model_dir, "iforest_calibrator.joblib"))
    joblib.dump(baseline_rf_model, os.path.join(target_model_dir, "baseline_rf_model.joblib"))

    with open(os.path.join(target_model_dir, "model_metadata.json"), "w", encoding="utf-8") as mf:
        json.dump(metadata, mf, indent=2)
    with open(os.path.join(target_model_dir, "evaluation_report.json"), "w", encoding="utf-8") as ef:
        json.dump(evaluation_report, ef, indent=2)

    print(f"[+] Artifacts saved to: {target_model_dir}")
    print(f"[+] Test Ensemble Metrics (threshold={DEFAULT_ENSEMBLE_CONFIG.flag_threshold}): {ensemble_metrics_policy}")
    print(f"[+] Test GBDT Metrics: {gbdt_metrics}")
    print(f"[+] Test IsolationForest (calibrated): {iforest_metrics}")
    print(f"[+] Test RandomForest Baseline: {rf_metrics}")
    return evaluation_report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train FraudGuard AI models on PaySim data.")
    parser.add_argument("--model-dir", default=None, help="Directory to store trained artifacts.")
    parser.add_argument(
        "--allow-synthetic-fallback",
        action="store_true",
        help="Allow synthetic fallback dataset ONLY if real PaySim CSV is unavailable.",
    )
    args = parser.parse_args()
    train_models(model_dir=args.model_dir, allow_synthetic_fallback=args.allow_synthetic_fallback)
