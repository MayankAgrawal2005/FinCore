from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint() -> None:
    response = client.get("/health", headers={"x-request-id": "py-req-001"})
    assert response.status_code == 200
    assert response.headers["x-request-id"] == "py-req-001"
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "fincore-analytics"
    assert body["requestId"] == "py-req-001"


def test_readiness_endpoint() -> None:
    response = client.get("/ready")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ready"
    assert body["dependencies"]["decimalPrecision"] == "ok"
