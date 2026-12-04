from fastapi.testclient import TestClient
from opentelemetry import _logs

from app.main import app


def test_health_endpoint() -> None:
    client = TestClient(app)
    response = client.get("/health", headers={"x-request-id": "py-req-001"})
    assert response.status_code == 200
    assert response.headers["x-request-id"] == "py-req-001"
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "fincore-analytics"
    assert body["requestId"] == "py-req-001"


def test_readiness_endpoint() -> None:
    client = TestClient(app)
    response = client.get("/ready")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ready"
    assert body["dependencies"]["decimalPrecision"] == "ok"


def test_health_and_calculations_survive_external_otel_provider(monkeypatch) -> None:
    # Regression test for Render ASGI TypeError in fastapi.telemetry._asgi:
    # if a host runtime exposes an active LoggerProvider with 1-positional-arg get_logger,
    # FastAPI native telemetry must stay disabled so /health and API routes return HTTP 200.
    monkeypatch.setattr(_logs, "get_logger_provider", lambda: object())
    monkeypatch.setattr(_logs, "get_logger", lambda name, *, schema_url=None: None)

    client = TestClient(app, raise_server_exceptions=False)
    health = client.get("/health", headers={"x-request-id": "render-otel-check"})
    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    assert health.json()["requestId"] == "render-otel-check"

    ready = client.get("/ready")
    assert ready.status_code == 200
    assert ready.json()["status"] == "ready"

    fee = client.post(
        "/api/v1/calculations/fee",
        json={"amount_paise": 100000, "fee_bps": "150", "rounding_mode": "ROUND_HALF_EVEN"},
    )
    assert fee.status_code == 200
    assert fee.json()["fee_paise"] == "1500"

    risk = client.post(
        "/api/v1/risk/evaluate",
        json={"user_id": "u-render-test", "amount_paise": 25000},
    )
    assert risk.status_code == 200
    assert risk.json()["decision_support_only"] is True
