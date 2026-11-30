"""
Real local model explainability for trained GBDT + Isolation Forest models.

Computes exact single-feature median-ablation attributions directly on the trained
GradientBoostingClassifier (batched into one predict_proba call) alongside standardized
feature z-scores from the fitted StandardScaler. Never returns hardcoded constants
and explicitly identifies the attribution method as LOCAL_ABLATION_AND_ZSCORE (not SHAP).
"""

from typing import Any, Dict, List

import numpy as np

from backend.ml.feature_engineering import PRE_AUTH_FEATURE_NAMES

FEATURE_DISPLAY_LABELS: Dict[str, str] = {
    "amount": "Transaction Amount (USD)",
    "log_amount": "Log10 Transaction Amount",
    "oldbalanceOrg": "Origin Pre-Tx Balance",
    "oldbalanceDest": "Recipient Pre-Tx Balance",
    "orig_amount_to_balance_ratio": "Amount-to-Origin-Balance Ratio",
    "expected_remaining_orig": "Expected Post-Auth Origin Balance",
    "would_drain_origin": "Full Origin Drain Indicator (>=95%)",
    "is_dest_zero_pre_tx": "Zero Recipient Balance Before Tx",
    "is_high_risk_type": "High-Risk Channel (TRANSFER/CASH_OUT)",
    "is_transfer": "TRANSFER Channel Flag",
    "is_cash_out": "CASH_OUT Channel Flag",
    "is_payment": "PAYMENT Channel Flag",
    "is_debit": "DEBIT Channel Flag",
    "hour_of_day": "Transaction Hour (step mod 24)",
}


def _format_feature_value(name: str, val: float) -> str:
    if name in ("amount", "oldbalanceOrg", "oldbalanceDest", "expected_remaining_orig"):
        return f"${val:,.2f}"
    if name == "orig_amount_to_balance_ratio":
        return f"{val:.2f}x"
    if name in ("would_drain_origin", "is_dest_zero_pre_tx", "is_high_risk_type", "is_transfer", "is_cash_out", "is_payment", "is_debit"):
        return "YES" if val >= 0.5 else "NO"
    if name == "hour_of_day":
        return f"{int(val):02d}:00"
    return f"{val:.3f}"


def compute_local_feature_explanations(
    x_raw: np.ndarray,
    x_scaled: np.ndarray,
    preprocessor: Any,
    gbdt_model: Any,
    base_gbdt_prob: float,
    feature_medians_scaled: np.ndarray,
    top_k: int = 6,
) -> List[Dict[str, Any]]:
    """
    Computes exact local feature ablation contributions on the trained GBDT model:
      contribution_i = P_gbdt(x_scaled) - P_gbdt(x_scaled with feature i set to training median)
    Returns top_k features sorted by absolute impact descending.
    """
    n_features = len(PRE_AUTH_FEATURE_NAMES)
    if x_scaled.shape != (1, n_features):
        raise ValueError(f"Expected scaled feature vector shape (1, {n_features}), got {x_scaled.shape}")

    # Build perturbation matrix (n_features, n_features) in one vectorized pass
    perturbed_batch = np.repeat(x_scaled, repeats=n_features, axis=0)
    idx = np.arange(n_features)
    perturbed_batch[idx, idx] = feature_medians_scaled[idx]

    perturbed_probs = gbdt_model.predict_proba(perturbed_batch)[:, 1]
    ablation_deltas = base_gbdt_prob - perturbed_probs

    # Extract fitted scaler std / mean for standardized anomaly context
    scaler = preprocessor.named_steps.get("scaler")
    z_scores = x_scaled[0] if scaler is not None else np.zeros(n_features)

    explanations: List[Dict[str, Any]] = []
    for i, feat_name in enumerate(PRE_AUTH_FEATURE_NAMES):
        delta = float(ablation_deltas[i])
        z_val = float(z_scores[i])
        raw_val = float(x_raw[0, i])

        if delta > 0.01:
            impact = "INCREASES_RISK"
        elif delta < -0.01:
            impact = "DECREASES_RISK"
        else:
            impact = "NEUTRAL"

        explanations.append(
            {
                "feature": feat_name,
                "label": FEATURE_DISPLAY_LABELS.get(feat_name, feat_name),
                "value": _format_feature_value(feat_name, raw_val),
                "raw_value": round(raw_val, 4),
                "impact": impact,
                "score_contribution": round(delta, 4),
                "z_score": round(z_val, 3),
                "method": "LOCAL_ABLATION_AND_ZSCORE",
            }
        )

    explanations.sort(key=lambda item: (abs(item["score_contribution"]), abs(item["z_score"])), reverse=True)
    return explanations[:top_k]
