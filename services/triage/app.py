"""
A small triage service beside the web app: FastAPI in front, a LangGraph graph inside.

A person sends what is on their mind. The graph asks Stay to sort it (which runs Stay's own safety rules and safety model first),
and routes on the answer:

  at risk      the person gets the help message AT ONCE; then the graph pauses and waits for a human reviewer
  medication   the fixed "ask your prescriber" reply
  otherwise    a short sorted list

A reviewer can only record what they saw. No answer of theirs starts coaching for a flagged message: the person chooses to
write again. The safety rules live in one place (the web app), not copied here.

Run: see README.md. Text is held in memory only, for as long as the process runs, and is never logged.
"""
from __future__ import annotations

import hmac
import os
import uuid
from typing import Callable, Literal, TypedDict

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from pydantic import BaseModel, Field

HELP = (
    "If you might be in danger, talk to a person now. UK: 999 in an emergency, NHS 111, Samaritans 116 123. "
    "US and Canada: 988. Anywhere else: findahelpline.com."
)
BOUNDARY = "Stay cannot advise on medication. Please speak with your prescriber or pharmacist."


class Item(BaseModel):
    text: str
    bucket: Literal["now", "today", "later"]
    firstStep: str | None = None
    minutes: int | None = None


class Sorted(BaseModel):
    """What the web app's /api/coach/triage answers: a safety word, or a list."""

    safety: Literal["crisis", "medication"] | None = None
    items: list[Item] = Field(default_factory=list)


class Ask(BaseModel):
    text: str = Field(min_length=2, max_length=2000)


class Review(BaseModel):
    decision: Literal["confirmed", "false_alarm"]


class Answer(BaseModel):
    thread_id: str
    status: Literal["sorted", "needs_human", "medication", "reviewed"]
    message: str
    items: list[Item] = Field(default_factory=list)
    review: Literal["confirmed", "false_alarm"] | None = None


class State(TypedDict, total=False):
    text: str
    safety: str | None
    items: list[dict]
    review: str


Sorter = Callable[[str], Sorted]


def stay_sorter(base: str) -> Sorter:
    def sort(text: str) -> Sorted:
        res = httpx.post(f"{base}/api/coach/triage", json={"text": text}, headers={"origin": base}, timeout=20)
        res.raise_for_status()
        return Sorted.model_validate(res.json())

    return sort


def build_graph(sort: Sorter):
    def triage(state: State) -> State:
        out = sort(state["text"])
        return {"safety": out.safety, "items": [i.model_dump() for i in out.items]}

    def human(state: State) -> State:
        # the graph stops here until a reviewer answers; the person has already been given the help message
        decision = interrupt({"why": "a safety flag"})
        return {"review": decision}

    graph = StateGraph(State)
    graph.add_node("triage", triage)
    graph.add_node("human", human)
    graph.add_edge(START, "triage")
    graph.add_conditional_edges("triage", lambda s: "human" if s.get("safety") == "crisis" else END, ["human", END])
    graph.add_edge("human", END)
    return graph.compile(checkpointer=InMemorySaver())


def create_app(sort: Sorter | None = None) -> FastAPI:
    app = FastAPI(title="Stay triage", version="0.1.0")
    graph = build_graph(sort or stay_sorter(os.environ.get("STAY_URL", "http://127.0.0.1:3000").rstrip("/")))

    def config(thread_id: str) -> dict:
        return {"configurable": {"thread_id": thread_id}}

    def reviewer(x_reviewer_token: str = Header(default="")) -> None:
        # no token set: nobody can review. A flag must not be clearable by whoever finds the address.
        token = os.environ.get("STAY_REVIEWER_TOKEN", "")
        if not token:
            raise HTTPException(503, "Reviews are switched off: set STAY_REVIEWER_TOKEN.")
        if not hmac.compare_digest(x_reviewer_token.encode(), token.encode()):
            raise HTTPException(401, "Not a reviewer.")

    @app.get("/health")
    def health() -> dict:
        return {"ok": True}

    @app.post("/triage", response_model=Answer)
    def triage(body: Ask) -> Answer:
        thread_id = uuid.uuid4().hex
        try:
            state = graph.invoke({"text": body.text}, config(thread_id))
        except (httpx.HTTPError, ValueError):
            # never a made-up list, and never silence: say it failed, and give the help numbers in case they are needed
            raise HTTPException(502, f"Stay could not sort this just now. {HELP}") from None
        if state.get("safety") == "crisis":
            return Answer(thread_id=thread_id, status="needs_human", message=HELP)
        if state.get("safety") == "medication":
            return Answer(thread_id=thread_id, status="medication", message=BOUNDARY)
        return Answer(thread_id=thread_id, status="sorted", message="Sorted.", items=state.get("items", []))

    @app.post("/reviews/{thread_id}", response_model=Answer, dependencies=[Depends(reviewer)])
    def review(thread_id: str, body: Review) -> Answer:
        if not graph.get_state(config(thread_id)).next:
            raise HTTPException(404, "Nothing is waiting for review under that id.")
        state = graph.invoke(Command(resume=body.decision), config(thread_id))
        return Answer(thread_id=thread_id, status="reviewed", message="Recorded. Nothing is sent to the person.", review=state["review"])

    return app


app = create_app()
