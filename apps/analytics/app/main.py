from datetime import datetime, timezone
import logging
import uuid

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.calculations import (
    FeeCalculationRequest,
    FeeCalculationResponse,
    InterestCalculationRequest,
    InterestCalculationResponse,
    ReconciliationCalculationRequest,
    ReconciliationCalculationResponse,
    StatementSummaryRequest,
    StatementSummaryResponse,
    calculate_fee,
    calculate_interest,
    calculate_reconciliation,
    calculate_statement_summary,
)
from app.config import get_settings
from app.risk import RiskEvaluationRequest, RiskEvaluationResponse, evaluate_transaction_risk

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("fincore.analytics")

app = FastAPI(
    title="FinCore Analytics Service (Simulated)",
    version="0.2.0",
    description="Bounded internal Decimal financial calculation and rule-based risk analytics service for FinCore.",
    telemetry={
        "tracing": False,
        "metrics": False,
        "logs": False,
        "operation_spans": False,
        "auto_configure": False,
    },
)


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["x-request-id"] = request_id
    return response


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    request_id = getattr(request.state, "request_id", None)
    safe_details = [
        {
            "loc": list(err.get("loc", ())),
            "msg": str(err.get("msg", "Invalid input")),
            "type": str(err.get("type", "value_error")),
        }
        for err in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Request validation failed",
                "requestId": request_id,
                "details": safe_details,
            }
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    request_id = getattr(request.state, "request_id", None)
    logger.exception("Unhandled error in analytics service (request_id=%s): %s", request_id, exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error": {
                "code": "INTERNAL_SERVER_ERROR",
                "message": "An unexpected internal error occurred",
                "requestId": request_id,
            }
        },
    )


@app.get("/health", tags=["System"])
async def health_check(request: Request):
    return {
        "status": "ok",
        "service": settings.app_name,
        "environment": settings.app_env,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "requestId": getattr(request.state, "request_id", None),
    }


@app.get("/ready", tags=["System"])
async def readiness_check(request: Request):
    return {
        "status": "ready",
        "service": settings.app_name,
        "environment": settings.app_env,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "requestId": getattr(request.state, "request_id", None),
        "dependencies": {
            "decimalPrecision": "ok",
        },
    }


@app.post("/api/v1/calculations/fee", response_model=FeeCalculationResponse, tags=["Calculations"])
async def fee_calculation_endpoint(payload: FeeCalculationRequest):
    return calculate_fee(payload)


@app.post(
    "/api/v1/calculations/interest",
    response_model=InterestCalculationResponse,
    tags=["Calculations"],
)
async def interest_calculation_endpoint(payload: InterestCalculationRequest):
    return calculate_interest(payload)


@app.post(
    "/api/v1/calculations/statement-summary",
    response_model=StatementSummaryResponse,
    tags=["Calculations"],
)
async def statement_summary_endpoint(payload: StatementSummaryRequest):
    return calculate_statement_summary(payload)


@app.post(
    "/api/v1/calculations/reconcile",
    response_model=ReconciliationCalculationResponse,
    tags=["Calculations"],
)
async def reconciliation_calculation_endpoint(payload: ReconciliationCalculationRequest):
    return calculate_reconciliation(payload)


@app.post("/api/v1/risk/evaluate", response_model=RiskEvaluationResponse, tags=["Risk Analytics"])
async def risk_evaluation_endpoint(payload: RiskEvaluationRequest):
    return evaluate_transaction_risk(payload)
