import time
from decimal import Decimal

from fastapi.testclient import TestClient

from app.calculations import (
    FeeCalculationRequest,
    InterestCalculationRequest,
    calculate_fee,
    calculate_interest,
)
from app.main import app

client = TestClient(app)


def test_fee_calculation_decimal_rounding_policies():
    # amount=1050 paise, fee=50 bps (0.5%) -> 5.25 paise -> ROUND_HALF_EVEN -> 5; amount=1050, fee=150 bps -> 15.75 -> 16
    res_even = client.post(
        "/api/v1/calculations/fee",
        json={"amount_paise": 1000, "fee_bps": "25", "rounding_mode": "ROUND_HALF_EVEN"},
    )
    assert res_even.status_code == 200
    # 1000 * 25 / 10000 = 2.5 -> ROUND_HALF_EVEN rounds to 2
    assert res_even.json()["fee_paise"] == "2"

    res_up = client.post(
        "/api/v1/calculations/fee",
        json={"amount_paise": 1000, "fee_bps": "25", "rounding_mode": "ROUND_HALF_UP"},
    )
    assert res_up.status_code == 200
    # 2.5 -> ROUND_HALF_UP rounds to 3
    assert res_up.json()["fee_paise"] == "3"


def test_fee_rejects_binary_float_and_negative_inputs():
    bad_float = client.post(
        "/api/v1/calculations/fee",
        json={"amount_paise": 10000, "fee_bps": 12.5},
    )
    assert bad_float.status_code == 422

    bad_amount = client.post(
        "/api/v1/calculations/fee",
        json={"amount_paise": 0, "fee_bps": "100"},
    )
    assert bad_amount.status_code == 422


def test_interest_and_statement_reconciliation_calculations():
    interest = client.post(
        "/api/v1/calculations/interest",
        json={
            "principal_paise": 1000000,  # INR 10,000.00
            "annual_rate_pct": "6.00",
            "days": 365,
            "day_count_convention": "ACT/365",
            "compounding": "simple",
        },
    )
    assert interest.status_code == 200
    assert interest.json()["interest_paise"] == "60000"
    assert interest.json()["maturity_paise"] == "1060000"

    stmt = client.post(
        "/api/v1/calculations/statement-summary",
        json={
            "opening_balance_paise": 50000,
            "normal_balance": "credit",
            "entries": [
                {"entry_type": "credit", "amount_paise": 25000},
                {"entry_type": "debit", "amount_paise": 10000},
            ],
        },
    )
    assert stmt.status_code == 200
    assert stmt.json()["closing_balance_paise"] == "65000"

    recon_ok = client.post(
        "/api/v1/calculations/reconcile",
        json={
            "cached_balance_paise": 15000,
            "normal_balance": "credit",
            "entries": [
                {"entry_type": "credit", "amount_paise": 25000},
                {"entry_type": "debit", "amount_paise": 10000},
            ],
        },
    )
    assert recon_ok.status_code == 200
    assert recon_ok.json()["is_reconciled"] is True
    assert recon_ok.json()["variance_paise"] == "0"


def test_risk_analytics_rules_and_decision_support_disclaimer():
    low = client.post(
        "/api/v1/risk/evaluate",
        json={
            "user_id": "u-1",
            "amount_paise": 25000,
            "available_balance_paise": 500000,
            "recent_tx_count_10m": 1,
            "recent_failed_count_60m": 0,
            "distinct_recipients_24h": 1,
        },
    )
    assert low.status_code == 200
    assert low.json()["severity"] == "low"
    assert low.json()["modifies_balances"] is False
    assert "decision-support" in low.json()["disclaimer"].lower()

    high = client.post(
        "/api/v1/risk/evaluate",
        json={
            "user_id": "u-2",
            "amount_paise": 5500000,  # >= INR 50,000
            "available_balance_paise": 5600000,  # >= 85% drain
            "recent_tx_count_10m": 5,  # velocity spike
            "recent_failed_count_60m": 4,  # repeated failures
            "distinct_recipients_24h": 6,
        },
    )
    assert high.status_code == 200
    body = high.json()
    assert body["severity"] == "high"
    assert body["score"] == 100
    flag_codes = {f["code"] for f in body["flags"]}
    assert {"VERY_LARGE_AMOUNT", "VELOCITY_SPIKE", "REPEATED_FAILURES", "HIGH_BALANCE_DRAIN_RATIO"} <= flag_codes


def test_decimal_calculations_micro_benchmark():
    started = time.perf_counter()
    for i in range(1, 501):
        calculate_fee(FeeCalculationRequest(amount_paise=i * 1000, fee_bps=Decimal("125")))
        calculate_interest(
            InterestCalculationRequest(
                principal_paise=i * 1000, annual_rate_pct=Decimal("4.5"), days=90
            )
        )
    elapsed_ms = (time.perf_counter() - started) * 1000
    assert elapsed_ms < 2000.0
