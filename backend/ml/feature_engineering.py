"""
Feature engineering for PaySim financial transactions with strict temporal and target-leakage safeguards.

Temporal Validity Audit:
- PRE_AUTH_FEATURE_NAMES: Strictly restricted to signals observable BEFORE transaction authorization
  and settlement (amount, channel, pre-transaction balances, hour of day). Never touches
  newbalanceOrig, newbalanceDest, isFraud, or isFlaggedFraud.
- POST_SETTLEMENT_FEATURE_NAMES: Settlement reconciliation attributes (newbalanceOrig, newbalanceDest,
  accounting error balances) separated explicitly for post-transaction SIU investigation only.
"""

import math
import numpy as np
import pandas as pd
from typing import Dict, Any, List, Tuple

VALID_TRANSACTION_TYPES = ("PAYMENT", "TRANSFER", "CASH_OUT", "DEBIT", "CASH_IN")
MAX_MONETARY_VALUE = 1e10

PRE_AUTH_FEATURE_NAMES: List[str] = [
    "amount",
    "log_amount",
    "oldbalanceOrg",
    "oldbalanceDest",
    "orig_amount_to_balance_ratio",
    "expected_remaining_orig",
    "would_drain_origin",
    "is_dest_zero_pre_tx",
    "is_high_risk_type",
    "is_transfer",
    "is_cash_out",
    "is_payment",
    "is_debit",
    "hour_of_day",
]

POST_SETTLEMENT_FEATURE_NAMES: List[str] = [
    "newbalanceOrig",
    "newbalanceDest",
    "error_balance_orig",
    "error_balance_dest",
    "dest_zero_after_settlement",
    "post_tx_drain_ratio",
]

FORBIDDEN_INPUT_KEYS = frozenset({"isFraud", "isFlaggedFraud", "is_fraud", "is_flagged_fraud"})


def _safe_float(value: Any, default: float = 0.0, min_val: float = 0.0, max_val: float = MAX_MONETARY_VALUE) -> float:
    if value is None:
        return default
    try:
        num = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return float(min(max_val, max(min_val, num)))


def _safe_int(value: Any, default: int = 1, min_val: int = 0, max_val: int = 1000000) -> int:
    if value is None:
        return default
    try:
        num = int(float(value))
    except (TypeError, ValueError):
        return default
    return int(min(max_val, max(min_val, num)))


class PaySimFeatureEngineer:
    """
    Deterministic feature transformer shared identically across training, REST API inference,
    and Kafka streaming. Guarantees exclusion of target leakage columns and enforces temporal scope.
    """

    @staticmethod
    def sanitize_raw_input(tx_dict: Dict[str, Any]) -> Dict[str, Any]:
        """Strip target leakage labels and normalize primitive inputs."""
        return {k: v for k, v in tx_dict.items() if k not in FORBIDDEN_INPUT_KEYS}

    @staticmethod
    def extract_pre_auth_features(tx_dict: Dict[str, Any]) -> Dict[str, float]:
        clean = PaySimFeatureEngineer.sanitize_raw_input(tx_dict)

        amount = _safe_float(clean.get("amount"), default=0.0, min_val=0.0)
        old_orig = _safe_float(clean.get("oldbalanceOrg"), default=0.0, min_val=0.0)
        old_dest = _safe_float(clean.get("oldbalanceDest"), default=0.0, min_val=0.0)
        tx_type = str(clean.get("type", "PAYMENT") or "PAYMENT").upper().strip()
        step = _safe_int(clean.get("step"), default=1, min_val=0)

        log_amount = float(np.log10(amount + 1.0))
        orig_amount_to_balance_ratio = float(min(10.0, amount / (old_orig + 1.0)))
        expected_remaining_orig = float(max(0.0, old_orig - amount))
        would_drain_origin = 1.0 if (old_orig > 0.0 and amount >= 0.95 * old_orig) else 0.0
        is_dest_zero_pre_tx = 1.0 if (old_dest == 0.0 and amount > 1000.0) else 0.0

        is_transfer = 1.0 if tx_type == "TRANSFER" else 0.0
        is_cash_out = 1.0 if tx_type == "CASH_OUT" else 0.0
        is_payment = 1.0 if tx_type == "PAYMENT" else 0.0
        is_debit = 1.0 if tx_type == "DEBIT" else 0.0
        is_high_risk = 1.0 if (is_transfer == 1.0 or is_cash_out == 1.0) else 0.0
        hour_of_day = float(step % 24)

        return {
            "amount": amount,
            "log_amount": log_amount,
            "oldbalanceOrg": old_orig,
            "oldbalanceDest": old_dest,
            "orig_amount_to_balance_ratio": orig_amount_to_balance_ratio,
            "expected_remaining_orig": expected_remaining_orig,
            "would_drain_origin": would_drain_origin,
            "is_dest_zero_pre_tx": is_dest_zero_pre_tx,
            "is_high_risk_type": is_high_risk,
            "is_transfer": is_transfer,
            "is_cash_out": is_cash_out,
            "is_payment": is_payment,
            "is_debit": is_debit,
            "hour_of_day": hour_of_day,
        }

    @staticmethod
    def extract_post_settlement_features(tx_dict: Dict[str, Any]) -> Dict[str, float]:
        """
        Settlement-time ledger reconciliation signals. NOT used in pre-authorization ML inference;
        computed solely for post-transaction audit / SIU investigation when settlement balances exist.
        """
        clean = PaySimFeatureEngineer.sanitize_raw_input(tx_dict)
        amount = _safe_float(clean.get("amount"), default=0.0, min_val=0.0)
        old_orig = _safe_float(clean.get("oldbalanceOrg"), default=0.0, min_val=0.0)
        old_dest = _safe_float(clean.get("oldbalanceDest"), default=0.0, min_val=0.0)

        has_new_orig = clean.get("newbalanceOrig") is not None
        has_new_dest = clean.get("newbalanceDest") is not None
        if not has_new_orig and not has_new_dest:
            return {}

        new_orig = _safe_float(clean.get("newbalanceOrig"), default=max(0.0, old_orig - amount), min_val=0.0)
        new_dest = _safe_float(clean.get("newbalanceDest"), default=old_dest + amount, min_val=0.0)

        expected_new_orig = max(0.0, old_orig - amount)
        error_balance_orig = abs(new_orig - expected_new_orig)
        expected_new_dest = old_dest + amount
        error_balance_dest = abs(new_dest - expected_new_dest)
        dest_zero_after_settlement = 1.0 if (old_dest == 0.0 and new_dest == 0.0 and amount > 1000.0) else 0.0
        post_tx_drain_ratio = float(min(1.0, max(0.0, 1.0 - (new_orig / (old_orig + 1.0))))) if old_orig > 0 else 0.0

        return {
            "newbalanceOrig": float(new_orig),
            "newbalanceDest": float(new_dest),
            "error_balance_orig": float(error_balance_orig),
            "error_balance_dest": float(error_balance_dest),
            "dest_zero_after_settlement": float(dest_zero_after_settlement),
            "post_tx_drain_ratio": float(post_tx_drain_ratio),
        }

    @staticmethod
    def transform_single(tx_dict: Dict[str, Any]) -> Dict[str, float]:
        """Returns the canonical pre-authorization feature dict."""
        return PaySimFeatureEngineer.extract_pre_auth_features(tx_dict)

    @staticmethod
    def to_ordered_array(tx_dict: Dict[str, Any]) -> np.ndarray:
        """Returns a 2D float64 array of shape (1, n_features) in exact canonical feature order."""
        feats = PaySimFeatureEngineer.extract_pre_auth_features(tx_dict)
        return np.array([[feats[name] for name in PRE_AUTH_FEATURE_NAMES]], dtype=np.float64)

    @staticmethod
    def transform_dataframe(df: pd.DataFrame) -> pd.DataFrame:
        """Transforms a DataFrame into canonical ordered pre-authorization feature columns."""
        records = [
            PaySimFeatureEngineer.extract_pre_auth_features(row)
            for row in df.to_dict(orient="records")
        ]
        return pd.DataFrame(records, columns=PRE_AUTH_FEATURE_NAMES)

    @staticmethod
    def get_feature_names() -> List[str]:
        return list(PRE_AUTH_FEATURE_NAMES)

    @staticmethod
    def get_post_settlement_feature_names() -> List[str]:
        return list(POST_SETTLEMENT_FEATURE_NAMES)

    @staticmethod
    def split_temporal_audit(tx_dict: Dict[str, Any]) -> Tuple[Dict[str, float], Dict[str, float]]:
        return (
            PaySimFeatureEngineer.extract_pre_auth_features(tx_dict),
            PaySimFeatureEngineer.extract_post_settlement_features(tx_dict),
        )
