import { useState, useRef, useCallback, useEffect } from 'react'

/* ─── AG-UI event parser ──────────────────────────────────────────────────── */
function parseSSEChunk(chunk) {
  const events = []
  const blocks = chunk.split('\n\n').filter(Boolean)
  for (const block of blocks) {
    const lines = block.split('\n')
    let eventType = '', data = ''
    for (const line of lines) {
      if (line.startsWith('event:')) eventType = line.slice(6).trim()
      if (line.startsWith('data:')) data = line.slice(5).trim()
    }
    if (eventType && data) {
      try { events.push({ type: eventType, payload: JSON.parse(data) }) }
      catch { /* skip malformed */ }
    }
  }
  return events
}

/* ─── Phases ──────────────────────────────────────────────────────────────── */
const PHASE = { IDLE: 'idle', RUNNING: 'running', INTERRUPT: 'interrupt', DONE: 'done' }

/* ─── Styles ──────────────────────────────────────────────────────────────── */
const css = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  :root {
    --bg:       #0b0c0f;
    --surface:  #13151a;
    --border:   #1e2230;
    --border2:  #2a2f45;
    --amber:    #f5a623;
    --amber2:   #ffd166;
    --green:    #2dd4a4;
    --red:      #ff5e5e;
    --muted:    #4a5270;
    --text:     #cdd3f0;
    --mono:     'IBM Plex Mono', monospace;
    --sans:     'Syne', sans-serif;
  }

  body {
    background: var(--bg);
    color: var(--text);
    font-family: var(--mono);
    min-height: 100vh;
    overflow-x: hidden;
  }

  /* ── Layout ── */
  .shell {
    display: grid;
    grid-template-rows: auto 1fr auto;
    min-height: 100vh;
    max-width: 880px;
    margin: 0 auto;
    padding: 0 24px;
  }

  /* ── Header ── */
  .header {
    padding: 28px 0 20px;
    display: flex;
    align-items: center;
    gap: 14px;
    border-bottom: 1px solid var(--border);
  }
  .header-logo {
    width: 36px; height: 36px;
    background: var(--amber);
    border-radius: 8px;
    display: flex; align-items: center; justify-content: center;
    font-family: var(--sans);
    font-weight: 800;
    font-size: 15px;
    color: #0b0c0f;
    flex-shrink: 0;
  }
  .header-title {
    font-family: var(--sans);
    font-weight: 700;
    font-size: 18px;
    color: #fff;
    letter-spacing: -0.3px;
  }
  .header-sub {
    font-size: 11px;
    color: var(--muted);
    margin-left: auto;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  /* ── Main panel ── */
  .main { padding: 32px 0; display: flex; flex-direction: column; gap: 20px; }

  /* ── Task input ── */
  .task-wrap { display: flex; flex-direction: column; gap: 10px; }
  .task-label {
    font-size: 10px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .task-row { display: flex; gap: 10px; }
  .task-input {
    flex: 1;
    background: var(--surface);
    border: 1px solid var(--border2);
    border-radius: 8px;
    padding: 12px 16px;
    font-family: var(--mono);
    font-size: 13px;
    color: var(--text);
    outline: none;
    transition: border-color 0.15s;
    resize: none;
    min-height: 72px;
  }
  .task-input:focus { border-color: var(--amber); }
  .task-input::placeholder { color: var(--muted); }
  .task-input:disabled { opacity: 0.5; cursor: not-allowed; }

  /* ── Buttons ── */
  .btn {
    font-family: var(--mono);
    font-size: 12px;
    letter-spacing: 0.04em;
    border: none;
    border-radius: 7px;
    padding: 10px 20px;
    cursor: pointer;
    transition: opacity 0.15s, transform 0.1s;
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }
  .btn:hover:not(:disabled) { opacity: 0.88; transform: translateY(-1px); }
  .btn:active:not(:disabled) { transform: translateY(0); }
  .btn:disabled { opacity: 0.35; cursor: not-allowed; }
  .btn-amber { background: var(--amber); color: #0b0c0f; font-weight: 500; }
  .btn-green  { background: var(--green); color: #0b0c0f; font-weight: 500; }
  .btn-red    { background: var(--red); color: #fff; font-weight: 500; }
  .btn-ghost  { background: var(--border2); color: var(--text); }

  /* ── Run button row ── */
  .run-row { display: flex; justify-content: flex-end; }

  /* ── Event log ── */
  .log {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
  }
  .log-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
    background: var(--bg);
    border-bottom: 1px solid var(--border);
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .dot {
    width: 7px; height: 7px;
    border-radius: 50%;
    background: var(--border2);
  }
  .dot.active { background: var(--amber); animation: pulse 1s infinite; }
  .dot.done   { background: var(--green); }
  @keyframes pulse {
    0%,100% { opacity: 1; }
    50%      { opacity: 0.4; }
  }

  .log-body { padding: 16px; display: flex; flex-direction: column; gap: 12px; min-height: 80px; }
  .log-empty { color: var(--muted); font-size: 12px; padding: 8px 0; }

  /* ── Event rows ── */
  .ev {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    font-size: 12px;
    line-height: 1.6;
  }
  .ev-badge {
    flex-shrink: 0;
    font-size: 9px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    padding: 2px 7px;
    border-radius: 4px;
    margin-top: 2px;
    min-width: 80px;
    text-align: center;
  }
  .ev-badge.run_started   { background: #1a2340; color: #7fa3ff; }
  .ev-badge.text_message  { background: #1a2e26; color: var(--green); }
  .ev-badge.interrupt     { background: #2e1f0a; color: var(--amber2); }
  .ev-badge.run_finished  { background: #1a2e26; color: var(--green); }
  .ev-badge.error         { background: #2e0a0a; color: var(--red); }

  .ev-content { flex: 1; }
  .ev-title { color: #fff; font-weight: 500; }
  .ev-body {
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
    margin-top: 4px;
    padding: 10px 12px;
    background: var(--bg);
    border-radius: 6px;
    border-left: 2px solid var(--border2);
    font-size: 12px;
  }
  .ev-body.streaming { border-left-color: var(--amber); }
  .cursor {
    display: inline-block;
    width: 8px; height: 14px;
    background: var(--amber);
    vertical-align: middle;
    margin-left: 2px;
    animation: blink 0.7s infinite;
  }
  @keyframes blink { 0%,49% { opacity: 1; } 50%,100% { opacity: 0; } }

  /* ── Interrupt panel ── */
  .interrupt {
    border: 1px solid var(--amber);
    border-radius: 10px;
    overflow: hidden;
    animation: slideIn 0.3s ease;
  }
  @keyframes slideIn {
    from { opacity: 0; transform: translateY(8px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  .interrupt-header {
    background: #1a1200;
    border-bottom: 1px solid var(--amber);
    padding: 12px 18px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .interrupt-icon { font-size: 16px; }
  .interrupt-title {
    font-family: var(--sans);
    font-weight: 700;
    font-size: 14px;
    color: var(--amber2);
  }
  .interrupt-sub { font-size: 11px; color: var(--muted); margin-left: auto; }
  .interrupt-body { padding: 18px; display: flex; flex-direction: column; gap: 14px; }

  .feedback-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); }
  .feedback-input {
    background: var(--bg);
    border: 1px solid var(--border2);
    border-radius: 7px;
    padding: 10px 14px;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--text);
    outline: none;
    width: 100%;
    transition: border-color 0.15s;
  }
  .feedback-input:focus { border-color: var(--amber); }
  .feedback-input::placeholder { color: var(--muted); }

  .interrupt-actions { display: flex; gap: 10px; flex-wrap: wrap; }

  /* ── Footer ── */
  .footer {
    padding: 16px 0;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 10px;
    color: var(--muted);
    letter-spacing: 0.06em;
  }
  .footer-proto { display: flex; align-items: center; gap: 6px; }
  .footer-dot { width: 5px; height: 5px; background: var(--green); border-radius: 50%; }

  /* ── Reset ── */
  .reset-row { display: flex; justify-content: flex-end; }
`

/* ─── Component ───────────────────────────────────────────────────────────── */
export default function App() {
  const [task, setTask] = useState('')
  const [phase, setPhase] = useState(PHASE.IDLE)
  const [events, setEvents] = useState([])      // rendered event list
  const [streaming, setStreaming] = useState('') // current streamed text
  const [streamPhase, setStreamPhase] = useState(null) // 'draft' | 'result'
  const [interrupt, setInterrupt] = useState(null) // { runId, draft }
  const [feedback, setFeedback] = useState('')

  const runIdRef = useRef(null)
  const abortRef = useRef(null)

  /* ── Push a finished event block ── */
  const pushEvent = useCallback((type, content, title) => {
    setEvents(prev => [...prev, { id: Date.now() + Math.random(), type, title, content }])
  }, [])

  /* ── Start run ── */
  const startRun = useCallback(async () => {
    if (!task.trim()) return
    setPhase(PHASE.RUNNING)
    setEvents([])
    setStreaming('')
    setStreamPhase(null)
    setInterrupt(null)
    setFeedback('')

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch('/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task }),
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      let currentDraft = ''

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })

        // Split on double-newlines (SSE message boundaries)
        const chunks = buf.split('\n\n')
        buf = chunks.pop() // keep partial

        for (const chunk of chunks) {
          const evs = parseSSEChunk(chunk + '\n\n')
          for (const ev of evs) {
            handleEvent(ev, { currentDraft, setCurrentDraft: d => { currentDraft = d } })
          }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        pushEvent('error', err.message, 'Connection error')
        setPhase(PHASE.DONE)
      }
    }

    function handleEvent(ev, ctx) {
      const { type, payload } = ev

      if (type === 'RUN_STARTED') {
        runIdRef.current = payload.runId
        pushEvent('run_started', `Run ID: ${payload.runId.slice(0, 8)}…`, 'RUN STARTED')
        return
      }

      if (type === 'TEXT_MESSAGE_START') {
        setStreamPhase(payload.phase || 'draft')
        setStreaming('')
        return
      }

      if (type === 'TEXT_MESSAGE_CONTENT') {
        setStreaming(prev => prev + payload.delta)
        if (payload.phase === 'draft' || streamPhase === 'draft') {
          ctx.currentDraft += payload.delta
        }
        return
      }

      if (type === 'TEXT_MESSAGE_END') {
        // Flush streamed text into event log
        setStreaming(cur => {
          if (cur) pushEvent('text_message', cur, streamPhase === 'draft' ? 'DRAFT' : 'RESULT')
          return ''
        })
        setStreamPhase(null)
        return
      }

      if (type === 'INTERRUPT') {
        setInterrupt({ runId: payload.runId, draft: payload.draft })
        pushEvent('interrupt', payload.reason, 'HUMAN APPROVAL REQUIRED')
        setPhase(PHASE.INTERRUPT)
        return
      }

      if (type === 'RUN_FINISHED') {
        pushEvent('run_finished', `Status: ${payload.status}`, 'RUN FINISHED')
        setPhase(PHASE.DONE)
        return
      }

      if (type === 'ERROR') {
        pushEvent('error', payload.message, 'ERROR')
        setPhase(PHASE.DONE)
      }
    }
  }, [task, pushEvent, streamPhase])

  /* ── Human decision ── */
  const sendDecision = useCallback(async (decision) => {
    if (!interrupt) return
    setPhase(PHASE.RUNNING)
    setInterrupt(null)

    await fetch('/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_id: interrupt.runId, decision, feedback }),
    })
    setFeedback('')
  }, [interrupt, feedback])

  /* ── Reset ── */
  const reset = () => {
    abortRef.current?.abort()
    setPhase(PHASE.IDLE)
    setEvents([])
    setStreaming('')
    setStreamPhase(null)
    setInterrupt(null)
    setFeedback('')
    runIdRef.current = null
  }

  const isRunning = phase === PHASE.RUNNING
  const dotClass = isRunning ? 'active' : phase === PHASE.DONE ? 'done' : ''

  return (
    <>
      <style>{css}</style>
      <div className="shell">

        {/* Header */}
        <header className="header">
          <div className="header-logo">AG</div>
          <div>
            <div className="header-title">Human-in-the-Loop Agent</div>
          </div>
          <div className="header-sub">AG-UI Protocol · v1</div>
        </header>

        <main className="main">

          {/* Task input */}
          <div className="task-wrap">
            <div className="task-label">Task / Instruction</div>
            <textarea
              className="task-input"
              placeholder="e.g. Write an email to the design team asking for the new logo files by Friday"
              value={task}
              onChange={e => setTask(e.target.value)}
              disabled={isRunning || phase === PHASE.INTERRUPT}
            />
          </div>

          {/* Run / Reset */}
          <div className="run-row">
            {phase === PHASE.DONE
              ? <button className="btn btn-ghost" onClick={reset}>↩ New Run</button>
              : <button
                  className="btn btn-amber"
                  onClick={startRun}
                  disabled={isRunning || phase === PHASE.INTERRUPT || !task.trim()}
                >
                  {isRunning ? '⏳ Running…' : '▶ Run Agent'}
                </button>
            }
          </div>

          {/* Event log */}
          <div className="log">
            <div className="log-header">
              <div className={`dot ${dotClass}`} />
              AG-UI Event Stream
            </div>
            <div className="log-body">
              {events.length === 0 && !streaming && (
                <div className="log-empty">Events will appear here once the agent starts…</div>
              )}

              {events.map(ev => (
                <div key={ev.id} className="ev">
                  <span className={`ev-badge ${ev.type}`}>{ev.title}</span>
                  <div className="ev-content">
                    {ev.content && <div className="ev-body">{ev.content}</div>}
                  </div>
                </div>
              ))}

              {/* Live streaming text */}
              {streaming && (
                <div className="ev">
                  <span className={`ev-badge text_message`}>
                    {streamPhase === 'draft' ? 'DRAFT' : 'RESULT'}
                  </span>
                  <div className="ev-content">
                    <div className="ev-body streaming">
                      {streaming}
                      <span className="cursor" />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Interrupt panel */}
          {phase === PHASE.INTERRUPT && interrupt && (
            <div className="interrupt">
              <div className="interrupt-header">
                <span className="interrupt-icon">⚠</span>
                <span className="interrupt-title">Awaiting Your Decision</span>
                <span className="interrupt-sub">Run {interrupt.runId.slice(0, 8)}…</span>
              </div>
              <div className="interrupt-body">
                <div>
                  <div className="feedback-label" style={{ marginBottom: 8 }}>
                    Revision feedback (optional)
                  </div>
                  <textarea
                    className="feedback-input"
                    rows={3}
                    placeholder="e.g. Make it shorter, change the tone to informal…"
                    value={feedback}
                    onChange={e => setFeedback(e.target.value)}
                  />
                </div>
                <div className="interrupt-actions">
                  <button className="btn btn-green" onClick={() => sendDecision('approve')}>
                    ✓ Approve & Send
                  </button>
                  <button
                    className="btn btn-red"
                    onClick={() => sendDecision('revise')}
                    disabled={!feedback.trim()}
                  >
                    ✏ Request Revision
                  </button>
                  <button className="btn btn-ghost" onClick={reset}>
                    ✕ Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

        </main>

        {/* Footer */}
        <footer className="footer">
          <div className="footer-proto">
            <div className="footer-dot" />
            AG-UI Protocol · SSE transport
          </div>
          <div>FastAPI + React · HITL Demo</div>
        </footer>

      </div>
    </>
  )
}
