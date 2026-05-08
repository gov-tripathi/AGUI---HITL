# AG-UI Human-in-the-Loop Demo

A minimal but complete implementation of the **AG-UI protocol** showing a
Human-in-the-Loop agent that drafts emails, pauses for human approval, then
continues based on the decision.

## Architecture

```
React UI  ──POST /run──▶  FastAPI  ──streams SSE──▶  React UI
                                          │
                              INTERRUPT event
                                          │
React UI  ──POST /resume──▶  FastAPI  (unblocks agent)
                                          │
                              continues streaming…
```

### AG-UI Events Used

| Event                | Direction      | Purpose                        |
|----------------------|----------------|--------------------------------|
| `RUN_STARTED`        | server → client | Agent run has begun            |
| `TEXT_MESSAGE_START` | server → client | New message block starting     |
| `TEXT_MESSAGE_CONTENT` | server → client | Streamed text delta          |
| `TEXT_MESSAGE_END`   | server → client | Message block complete         |
| `INTERRUPT`          | server → client | Agent paused, needs human input |
| `RUN_FINISHED`       | server → client | Agent run complete             |

Human decisions travel back via a plain `POST /resume` — keeping the SSE
stream unidirectional (server → client only).

## Quick Start

### 1. Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
export ANTHROPIC_API_KEY=sk-...  # Windows: set ANTHROPIC_API_KEY=sk-...
uvicorn main:app --reload
```

Backend runs at **http://localhost:8000**

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend runs at **http://localhost:5173** (proxies `/run` and `/resume` to the backend automatically)

## Project Structure

```
agui-hitl/
├── backend/
│   ├── main.py           # FastAPI app — AG-UI event streaming + HITL pause
│   └── requirements.txt
└── frontend/
    ├── index.html
    ├── vite.config.js    # proxies /run, /resume to :8000
    └── src/
        ├── main.jsx
        └── App.jsx       # AG-UI SSE client + HITL UI
```

## How it Works

1. User enters a task and clicks **Run Agent**
2. `POST /run` → FastAPI starts streaming SSE events
3. Agent streams a draft email via `TEXT_MESSAGE_*` events
4. Agent emits `INTERRUPT` — frontend shows the approval panel
5. User clicks **Approve** or **Request Revision** (with feedback)
6. `POST /resume` → FastAPI unblocks the waiting coroutine
7. Agent finishes and emits `RUN_FINISHED`

## Extending

- Add more interrupt types (e.g. tool call approval)
- Persist run state in Redis for multi-worker deployments
- Add authentication to `/resume` so only the right user can approve
- Stream tool call events (`TOOL_CALL_START`, `TOOL_CALL_END`) alongside text
