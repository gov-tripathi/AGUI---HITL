"""
AG-UI Human-in-the-Loop Backend
Streams AG-UI protocol events via SSE.
Agent drafts an email, pauses for human approval, then continues.
"""

import asyncio
import json
import uuid
import os
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from openai import AsyncOpenAI

app = FastAPI(title="AG-UI HITL Demo")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = AsyncOpenAI(api_key=os.environ.get("OPENAI_API_KEY"))

# In-memory store: run_id -> { event, decision, feedback }
pending_interrupts: dict[str, dict] = {}


def sse(event_type: str, data: dict) -> str:
    return f"event: {event_type}\ndata: {json.dumps(data)}\n\n"


class RunRequest(BaseModel):
    task: str


class ResumeRequest(BaseModel):
    run_id: str
    decision: str       # "approve" | "revise"
    feedback: str = ""


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/resume")
async def resume(req: ResumeRequest):
    entry = pending_interrupts.get(req.run_id)
    if not entry:
        return {"ok": False, "error": "Unknown run_id"}
    entry["decision"] = req.decision
    entry["feedback"] = req.feedback
    entry["event"].set()
    return {"ok": True}


@app.post("/run")
async def run_agent(req: RunRequest):
    run_id = str(uuid.uuid4())

    async def stream():
        # 1. Run started
        yield sse("RUN_STARTED", {"runId": run_id})

        # 2. Agent drafts the email
        draft_msg_id = str(uuid.uuid4())
        yield sse("TEXT_MESSAGE_START", {
            "messageId": draft_msg_id,
            "role": "assistant",
            "phase": "draft",
        })

        draft = ""
        try:
            response = await client.chat.completions.create(
                model="gpt-4o",
                max_tokens=600,
                stream=True,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "You are a professional email writer. "
                            "Return ONLY the email body text — no subject line, no 'Subject:' prefix. "
                            "Be concise, clear, and professional."
                        ),
                    },
                    {"role": "user", "content": req.task},
                ],
            )
            async for chunk in response:
                text = chunk.choices[0].delta.content or ""
                if text:
                    draft += text
                    yield sse("TEXT_MESSAGE_CONTENT", {
                        "messageId": draft_msg_id,
                        "delta": text,
                    })
        except Exception as exc:
            yield sse("ERROR", {"message": str(exc)})
            yield sse("RUN_FINISHED", {"runId": run_id, "status": "error"})
            return

        yield sse("TEXT_MESSAGE_END", {"messageId": draft_msg_id})

        # 3. Interrupt — wait for human
        interrupt_event = asyncio.Event()
        pending_interrupts[run_id] = {
            "event": interrupt_event,
            "decision": None,
            "feedback": "",
        }

        yield sse("INTERRUPT", {
            "runId": run_id,
            "reason": "Awaiting human approval before sending.",
            "draft": draft,
        })

        try:
            await asyncio.wait_for(interrupt_event.wait(), timeout=300)
        except asyncio.TimeoutError:
            t_msg = str(uuid.uuid4())
            yield sse("TEXT_MESSAGE_START", {"messageId": t_msg, "role": "assistant"})
            yield sse("TEXT_MESSAGE_CONTENT", {
                "messageId": t_msg,
                "delta": "Session timed out waiting for approval.",
            })
            yield sse("TEXT_MESSAGE_END", {"messageId": t_msg})
            yield sse("RUN_FINISHED", {"runId": run_id, "status": "timeout"})
            pending_interrupts.pop(run_id, None)
            return

        decision = pending_interrupts[run_id]["decision"]
        feedback = pending_interrupts[run_id]["feedback"]
        pending_interrupts.pop(run_id, None)

        # 4. Continue based on human decision
        final_msg_id = str(uuid.uuid4())
        yield sse("TEXT_MESSAGE_START", {
            "messageId": final_msg_id,
            "role": "assistant",
            "phase": "result",
        })

        if decision == "approve":
            yield sse("TEXT_MESSAGE_CONTENT", {
                "messageId": final_msg_id,
                "delta": "Email approved and sent successfully!",
            })
        else:
            yield sse("TEXT_MESSAGE_CONTENT", {
                "messageId": final_msg_id,
                "delta": "Revising based on your feedback...\n\n",
            })
            try:
                response = await client.chat.completions.create(
                    model="gpt-4o",
                    max_tokens=600,
                    stream=True,
                    messages=[
                        {
                            "role": "system",
                            "content": (
                                "You are a professional email writer. "
                                "Return ONLY the revised email body — no subject line. "
                                "Apply the requested changes precisely."
                            ),
                        },
                        {"role": "user", "content": req.task},
                        {"role": "assistant", "content": draft},
                        {"role": "user", "content": f"Please revise: {feedback}"},
                    ],
                )
                async for chunk in response:
                    text = chunk.choices[0].delta.content or ""
                    if text:
                        yield sse("TEXT_MESSAGE_CONTENT", {
                            "messageId": final_msg_id,
                            "delta": text,
                        })
            except Exception as exc:
                yield sse("ERROR", {"message": str(exc)})

        yield sse("TEXT_MESSAGE_END", {"messageId": final_msg_id})
        yield sse("RUN_FINISHED", {"runId": run_id, "status": "completed"})

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
