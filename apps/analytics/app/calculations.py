from decimal import Decimal, ROUND_HALF_EVEN, ROUND_HALF_UP
from typing import Literal

from pydantic import BaseModel, Field, field_validator

RoundingPolicy = Literal["ROUND_HALF_EVEN", "ROUND_HALF_UP"]

_ROUNDING_MAP = {
    "ROUND_HALF_EVEN": ROUND_HALF_EVEN,
    "ROUND_HALF_UP": ROUND_HALF_UP,
}


def _paise_to_inr_str(paise: int) -> str:
    return str((Decimal(paise) / Decimal("100")).quantize(Decimal("0.01")))


class FeeCalculationRequest(BaseModel):
    amount_paise: int = Field(..., gt=0, le=1_000_000_000_000)
    fee_bps: Decimal = Field(default=Decimal("100"), ge=Decimal("0"), le=Decimal("5000"))
    fixed_fee_paise: int = Field(default=0, ge=0, le=100_000_00)
    rounding_mode: RoundingPolicy = "ROUND_HALF_EVEN"

    @field_validator("fee_bps", mode="before")
    @classmethod
    def coerce_decimal(cls, value):
        if isinstance(value, float):
            raise ValueError("Binary float values are prohibited for monetary rates; pass string or integer")
        return Decimal(str(value))


class FeeCalculationResponse(BaseModel):
    simulated_calculation: bool = True
    amount_paise: str
    fee_paise: str
    net_amount_paise: str
    total_debit_paise: str
    fee_inr: str
    rounding_policy: RoundingPolicy
    formula_note: str


def calculate_fee(req: FeeCalculationRequest) -> FeeCalculationResponse:
    amount_dec = Decimal(req.amount_paise)
    raw_variable_fee = (amount_dec * req.fee_bps) / Decimal("10000")
    rounding = _ROUNDING_MAP[req.rounding_mode]
    variable_fee_paise = int(raw_variable_fee.quantize(Decimal("1"), rounding=rounding))
    total_fee_paise = variable_fee_paise + req.fixed_fee_paise
    net_amount = max(0, req.amount_paise - total_fee_paise)
    total_debit = req.amount_paise + total_fee_paise

    return FeeCalculationResponse(
        amount_paise=str(req.amount_paise),
        fee_paise=str(total_fee_paise),
        net_amount_paise=str(net_amount),
        total_debit_paise=str(total_debit),
        fee_inr=_paise_to_inr_str(total_fee_paise),
        rounding_policy=req.rounding_mode,
        formula_note=(
            f"round((amount_paise * {req.fee_bps} bps / 10000), {req.rounding_mode}) + {req.fixed_fee_paise} fixed"
        ),
    )


class InterestCalculationRequest(BaseModel):
    principal_paise: int = Field(..., gt=0, le=1_000_000_000_000)
    annual_rate_pct: Decimal = Field(..., ge=Decimal("0"), le=Decimal("50"))
    days: int = Field(..., ge=1, le=3660)
    day_count_convention: Literal["ACT/365", "ACT/360"] = "ACT/365"
    compounding: Literal["simple", "daily"] = "simple"
    rounding_mode: RoundingPolicy = "ROUND_HALF_EVEN"

    @field_validator("annual_rate_pct", mode="before")
    @classmethod
    def coerce_rate(cls, value):
        if isinstance(value, float):
            raise ValueError("Binary float values are prohibited for monetary rates; pass string or integer")
        return Decimal(str(value))


class InterestCalculationResponse(BaseModel):
    simulated_calculation: bool = True
    principal_paise: str
    interest_paise: str
    maturity_paise: str
    interest_inr: str
    day_count_convention: str
    compounding: str
    rounding_policy: RoundingPolicy


def calculate_interest(req: InterestCalculationRequest) -> InterestCalculationResponse:
    principal = Decimal(req.principal_paise)
    annual_rate = req.annual_rate_pct / Decimal("100")
    basis = Decimal("365") if req.day_count_convention == "ACT/365" else Decimal("360")
    rounding = _ROUNDING_MAP[req.rounding_mode]

    if req.compounding == "simple":
        raw_interest = principal * annual_rate * (Decimal(req.days) / basis)
    else:
        daily_rate = annual_rate / basis
        raw_interest = principal * (((Decimal("1") + daily_rate) ** req.days) - Decimal("1"))

    interest_paise = int(raw_interest.quantize(Decimal("1"), rounding=rounding))
    maturity_paise = req.principal_paise + interest_paise

    return InterestCalculationResponse(
        principal_paise=str(req.principal_paise),
        interest_paise=str(interest_paise),
        maturity_paise=str(maturity_paise),
        interest_inr=_paise_to_inr_str(interest_paise),
        day_count_convention=req.day_count_convention,
        compounding=req.compounding,
        rounding_policy=req.rounding_mode,
    )


class StatementEntryInput(BaseModel):
    entry_type: Literal["debit", "credit"]
    amount_paise: int = Field(..., gt=0, le=1_000_000_000_000)


class StatementSummaryRequest(BaseModel):
    opening_balance_paise: int = 0
    normal_balance: Literal["debit", "credit"] = "credit"
    entries: list[StatementEntryInput] = Field(default_factory=list, max_length=50_000)


class StatementSummaryResponse(BaseModel):
    simulated_calculation: bool = True
    opening_balance_paise: str
    total_credits_paise: str
    total_debits_paise: str
    closing_balance_paise: str
    closing_balance_inr: str
    entry_count: int


def calculate_statement_summary(req: StatementSummaryRequest) -> StatementSummaryResponse:
    running = Decimal(req.opening_balance_paise)
    total_credits = Decimal(0)
    total_debits = Decimal(0)

    for entry in req.entries:
        amt = Decimal(entry.amount_paise)
        if entry.entry_type == "credit":
            total_credits += amt
            running += amt if req.normal_balance == "credit" else -amt
        else:
            total_debits += amt
            running -= amt if req.normal_balance == "credit" else -amt

    closing_int = int(running)
    return StatementSummaryResponse(
        opening_balance_paise=str(req.opening_balance_paise),
        total_credits_paise=str(int(total_credits)),
        total_debits_paise=str(int(total_debits)),
        closing_balance_paise=str(closing_int),
        closing_balance_inr=_paise_to_inr_str(closing_int),
        entry_count=len(req.entries),
    )


class ReconciliationCalculationRequest(BaseModel):
    cached_balance_paise: int
    normal_balance: Literal["debit", "credit"] = "credit"
    entries: list[StatementEntryInput] = Field(default_factory=list, max_length=100_000)


class ReconciliationCalculationResponse(BaseModel):
    simulated_calculation: bool = True
    cached_balance_paise: str
    derived_balance_paise: str
    variance_paise: str
    is_reconciled: bool


def calculate_reconciliation(req: ReconciliationCalculationRequest) -> ReconciliationCalculationResponse:
    credits = Decimal(0)
    debits = Decimal(0)
    for entry in req.entries:
        amt = Decimal(entry.amount_paise)
        if entry.entry_type == "credit":
            credits += amt
        else:
            debits += amt

    derived = int(credits - debits) if req.normal_balance == "credit" else int(debits - credits)
    variance = req.cached_balance_paise - derived
    return ReconciliationCalculationResponse(
        cached_balance_paise=str(req.cached_balance_paise),
        derived_balance_paise=str(derived),
        variance_paise=str(variance),
        is_reconciled=(variance == 0),
    )
