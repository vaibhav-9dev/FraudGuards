"""
Centralized ensemble scoring and policy guardrail evaluation for FRAUDGUARD AI.
Single source of truth used identically by FastAPI REST endpoints and Kafka consumers.
"""

from dataclasses import dataclass
from typing import Any, Dict, List

import numpy as np

from backend.core.config import DEFAULT_ENSEMBLE_CONFIG, EnsembleConfig


@dataclass(frozen=True)
class ScoringDecision:
    gbdt_probability: float
    iforest_anomaly_score: float
    rf_baseline_score: float
    ensemble_score: float
    risk_score_100: int
    ml_decision: str
    decision: str
    risk_level: str
    triggered_rules: List[str]
    rule_override: bool
    rationale: str


def evaluate_policy_rules(
    tx_dict: Dict[str, Any],
    pre_auth_features: Dict[str, float],
    config: EnsembleConfig = DEFAULT_ENSEMBLE_CONFIG,
) -> List[str]:
    """
    Evaluate deterministic policy rules strictly using pre-authorization signals.
    Policy rules are kept separate from ML probabilities and audited independently.
    """
    triggered: List[str] = []
    amount = float(pre_auth_features.get("amount", 0.0))
    old_orig = float(pre_auth_features.get("oldbalanceOrg", 0.0))
    old_dest = float(pre_auth_features.get("oldbalanceDest", 0.0))
    is_high_risk = float(pre_auth_features.get("is_high_risk_type", 0.0)) >= 0.5
    would_drain = float(pre_auth_features.get("would_drain_origin", 0.0)) >= 0.5

    # Pre-auth liquidation check: requesting >=95% of origin balance on a non-merchant high-risk channel
    if is_high_risk and would_drain and old_orig > 0.0 and amount >= 10000.0:
        triggered.append("RULE_PREAUTH_BALANCE_DRAIN")

    # High-value single transfer/cash-out review threshold
    if is_high_risk and amount >= 100000.0:
        triggered.append("RULE_HIGH_VALUE_TRANSFER")

    # High-risk transfer into an empty recipient account pre-transaction
    if is_high_risk and old_dest == 0.0 and amount >= 25000.0:
        triggered.append("RULE_ZERO_BALANCE_RECIPIENT_PREAUTH")

    return triggered


def combine_ensemble_and_rules(
    gbdt_probability: float,
    iforest_anomaly_score: float,
    rf_baseline_score: float,
    tx_dict: Dict[str, Any],
    pre_auth_features: Dict[str, float],
    config: EnsembleConfig = DEFAULT_ENSEMBLE_CONFIG,
) -> ScoringDecision:
    """
    Combines calibrated ML scores using centralized config weights,
    then separately evaluates policy rules and final decision thresholds.
    """
    gb_p = float(np.clip(gbdt_probability, 0.0, 1.0))
    if_p = float(np.clip(iforest_anomaly_score, 0.0, 1.0))
    rf_p = float(np.clip(rf_baseline_score, 0.0, 1.0))

    total_w = config.gbdt_weight + config.iforest_weight
    if total_w <= 0:
        w_gb, w_if = 0.70, 0.30
    else:
        w_gb = config.gbdt_weight / total_w
        w_if = config.iforest_weight / total_w

    ensemble_score = float(np.round(w_gb * gb_p + w_if * if_p, 4))
    risk_score_100 = int(np.clip(np.round(ensemble_score * 100.0), 0, 100))

    # Pure ML decision prior to policy guardrails
    if ensemble_score >= config.block_threshold:
        ml_decision = "BLOCKED"
    elif ensemble_score >= config.flag_threshold:
        ml_decision = "FLAGGED"
    else:
        ml_decision = "APPROVED"

    triggered_rules = evaluate_policy_rules(tx_dict, pre_auth_features, config=config)

    # Policy guardrail elevation (kept transparent via rule_override flag)
    if ensemble_score >= config.block_threshold or "RULE_PREAUTH_BALANCE_DRAIN" in triggered_rules:
        decision = "BLOCKED"
        risk_level = "HIGH"
    elif ensemble_score >= config.flag_threshold or len(triggered_rules) > 0:
        decision = "FLAGGED"
        risk_level = "MEDIUM"
    else:
        decision = "APPROVED"
        risk_level = "LOW"

    rule_override = decision != ml_decision

    if decision == "BLOCKED":
        reason_parts = [
            f"Ensemble score {ensemble_score:.3f} (GBDT={gb_p:.3f}, IF={if_p:.3f}; block>={config.block_threshold:.2f})"
        ]
        if triggered_rules:
            reason_parts.append(f"Policy guardrails: {', '.join(triggered_rules)}")
        rationale = "BLOCKED: " + "; ".join(reason_parts) + "."
    elif decision == "FLAGGED":
        reason_parts = [
            f"Ensemble score {ensemble_score:.3f} (GBDT={gb_p:.3f}, IF={if_p:.3f}; flag>={config.flag_threshold:.2f})"
        ]
        if triggered_rules:
            reason_parts.append(f"Policy signals: {', '.join(triggered_rules)}")
        rationale = "FLAGGED: " + "; ".join(reason_parts) + "."
    else:
        rationale = (
            f"APPROVED: Ensemble score {ensemble_score:.3f} "
            f"(GBDT={gb_p:.3f}, IF={if_p:.3f}) below flag threshold {config.flag_threshold:.2f}."
        )

    return ScoringDecision(
        gbdt_probability=float(np.round(gb_p, 4)),
        iforest_anomaly_score=float(np.round(if_p, 4)),
        rf_baseline_score=float(np.round(rf_p, 4)),
        ensemble_score=ensemble_score,
        risk_score_100=risk_score_100,
        ml_decision=ml_decision,
        decision=decision,
        risk_level=risk_level,
        triggered_rules=triggered_rules,
        rule_override=rule_override,
        rationale=rationale,
    )
