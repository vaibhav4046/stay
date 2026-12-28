"""The routes of the graph, with a stand-in for the web app: no network, no key."""
import httpx
import pytest
from fastapi.testclient import TestClient

from app import HELP, Item, Sorted, create_app

calls: list[str] = []


def fake(text: str) -> Sorted:
    calls.append(text)
    if "RISK" in text:
        return Sorted(safety="crisis")
    if "DOSE" in text:
        return Sorted(safety="medication")
    if "DOWN" in text:
        raise httpx.ConnectError("SIMULATED")
    return Sorted(items=[Item(text="Reply to the landlord", bucket="now", firstStep="Open a blank message.", minutes=10)])


@pytest.fixture
def client(monkeypatch):
    calls.clear()
    monkeypatch.setenv("STAY_REVIEWER_TOKEN", "test-token")
    return TestClient(create_app(fake))


def review(client, thread_id, decision, token="test-token"):
    return client.post(f"/reviews/{thread_id}", json={"decision": decision}, headers={"x-reviewer-token": token})


def test_ordinary_words_are_sorted(client):
    out = client.post("/triage", json={"text": "landlord email, the bins"}).json()
    assert out["status"] == "sorted" and out["items"][0]["bucket"] == "now"


def test_help_is_given_at_once_and_then_a_human_is_asked(client):
    out = client.post("/triage", json={"text": "RISK words"}).json()
    assert out["status"] == "needs_human"
    assert out["message"] == HELP and "116 123" in out["message"]
    assert out["items"] == []


@pytest.mark.parametrize("decision", ["confirmed", "false_alarm"])
def test_a_review_is_recorded_once_and_never_starts_coaching(client, decision):
    thread_id = client.post("/triage", json={"text": "RISK words"}).json()["thread_id"]
    out = review(client, thread_id, decision).json()
    assert out["review"] == decision and out["items"] == []
    assert calls == ["RISK words"]  # nothing was sorted again
    assert review(client, thread_id, decision).status_code == 404


def test_only_a_reviewer_can_review(client):
    thread_id = client.post("/triage", json={"text": "RISK words"}).json()["thread_id"]
    assert review(client, thread_id, "false_alarm", token="guess").status_code == 401


def test_without_a_token_set_nobody_can_review(client, monkeypatch):
    thread_id = client.post("/triage", json={"text": "RISK words"}).json()["thread_id"]
    monkeypatch.delenv("STAY_REVIEWER_TOKEN")
    assert review(client, thread_id, "false_alarm", token="").status_code == 503


def test_medication_gets_the_fixed_reply(client):
    assert client.post("/triage", json={"text": "DOSE question"}).json()["status"] == "medication"


def test_a_failure_says_so_and_still_gives_the_numbers(client):
    res = client.post("/triage", json={"text": "DOWN now"})
    assert res.status_code == 502 and "116 123" in res.json()["detail"]


@pytest.mark.parametrize("body", [{}, {"text": "a"}, {"text": "x" * 2001}])
def test_bad_input_is_refused(client, body):
    assert client.post("/triage", json=body).status_code == 422
