from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

DECISION_SUPPORT_DISCLAIMER = (
    "Risk scores and flags are automated rule-based decision-support indicators generated from "
    "synthetic data only. They do not constitute proof of fraud and never alter financial balances."
)


class RiskEvaluationRequest(BaseModel):
    transaction_id: str | None = None
    user_id: str
    amount_paise: int = Field(..., gt=0, le=1_000_000_000_000)
    available_balance_paise: int = Field(default=0, ge=0)
    recent_tx_count_10m: int = Field(default=0, ge=0, le=10_000)
    recent_failed_count_60m: int = Field(default=0, ge=0, le=10_000)
    distinct_recipients_24h: int = Field(default=0, ge=0, le=10_000)


class RiskFlag(BaseModel):
    code: str
    points: int
    detail: str


class RiskEvaluationResponse(BaseModel):
    simulated_risk_engine: bool = True
    decision_support_only: bool = True
    modifies_balances: bool = False
    score: int
    severity: Literal["low", "medium", "high"]
    flags: list[RiskFlag]
    disclaimer: str = DECISION_SUPPORT_DISCLAIMER
    evaluated_at: str


def evaluate_transaction_risk(req: RiskEvaluationRequest) -> RiskEvaluationResponse:
    score = 0
    flags: list[RiskFlag] = []

    if req.amount_paise >= 5_000_000:
        score += 45
        flags.append(
            RiskFlag(
                code="VERY_LARGE_AMOUNT",
                points=45,
                detail="Simulated transfer >= INR 50,000.00 threshold",
            )
        )
    elif req.amount_paise >= 1_000_000:
        score += 30
        flags.append(
            RiskFlag(
                code="LARGE_AMOUNT",
                points=30,
                detail="Simulated transfer >= INR 10,000.00 threshold",
            )
        )

    if req.recent_tx_count_10m >= 4:
        score += 30
        flags.append(
            RiskFlag(
                code="VELOCITY_SPIKE",
                points=30,
                detail=f"{req.recent_tx_count_10m} transactions in trailing 10 minutes",
            )
        )

    if req.recent_failed_count_60m >= 3:
        score += 25
        flags.append(
            RiskFlag(
                code="REPEATED_FAILURES",
                points=25,
                detail=f"{req.recent_failed_count_60m} failed attempts in trailing 60 minutes",
            )
        )

    if req.available_balance_paise > 0:
        ratio = Decimal(req.amount_paise) / Decimal(req.available_balance_paise)
        if ratio >= Decimal("0.85"):
            score += 20
            flags.append(
                RiskFlag(
                    code="HIGH_BALANCE_DRAIN_RATIO",
                    points=20,
                    detail="Outflow represents >= 85% of available simulated balance",
                )
            )

    if req.distinct_recipients_24h >= 5:
        score += 15
        flags.append(
            RiskFlag(
                code="MANY_RECIPIENTS_24H",
                points=15,
                detail=f"{req.distinct_recipients_24h} distinct recipients in 24 hours",
            )
        )

    capped_score = min(100, score)
    if capped_score >= 70:
        severity: Literal["low", "medium", "high"] = "high"
    elif capped_score >= 30:
        severity = "medium"
    else:
        severity = "low"

    return RiskEvaluationResponse(
        score=capped_score,
        severity=severity,
        flags=flags,
        evaluated_at=datetime.now(timezone.utc).isoformat(),
    )
