'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Plus, Trash2, Paperclip, ArrowUp, Settings2, X, Box, MessageSquare } from 'lucide-react'
import { MarkdownBody } from '@/components/chat/markdown-body'
import { WorkspaceResults } from '@/components/workspace-results'
import { readTurn, request, type Attachment, type Conversation, type ConversationSummary, type Progress, type Turn, type Workspace } from '@/lib/web-api'

const endpoint = (id: string) => `/api/conversations/${id}`
function progressText(event: Progress) {
  return event.type === 'model_start' ? `Model call ${event.call} — thinking` : `${event.name} — ${event.type === 'tool_start' ? 'running' : 'finished'}`
}

export default function HomePage() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [active, setActive] = useState<Conversation | null>(null)
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [runId, setRunId] = useState('')
  const [selection, setSelection] = useState('')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<{ model: string; baseUrl: string } | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const busy = sending || Boolean(active?.busy)

  const refreshList = useCallback(async () => {
    const list = await request<ConversationSummary[]>('/api/conversations')
    setConversations(list)
    return list
  }, [])
  const loadWorkspace = useCallback(async (id: string) => {
    const [model, results] = await Promise.all([
      request<Workspace['model']>(`${endpoint(id)}/model`), request<Workspace['results']>(`${endpoint(id)}/results`),
    ])
    setWorkspace({ model, results })
    setRunId(results.runs.filter(run => run.modelVersion === model.current?.version).at(-1)?.runId ?? '')
    setSelection('')
  }, [])
  const openConversation = useCallback(async (id: string) => {
    const conversation = await request<Conversation>(endpoint(id))
    setActive(conversation); setFiles([]); setText(''); setError('')
    localStorage.setItem('structureclaw.conversation', id)
    await loadWorkspace(id)
  }, [loadWorkspace])

  useEffect(() => {
    let cancelled = false
    async function initialize() {
      try {
        const list = await request<ConversationSummary[]>('/api/conversations')
        if (cancelled) return
        setConversations(list)
        const previous = localStorage.getItem('structureclaw.conversation')
        const id = list.find(item => item.id === previous)?.id ?? list[0]?.id
        if (id) await openConversation(id)
        const value = await request<{ model: string; baseUrl: string }>('/api/settings')
        if (!cancelled) setSettings(value)
      } catch (error) { if (!cancelled) setError(String(error)) }
    }
    void initialize()
    return () => { cancelled = true }
  }, [openConversation])

  useEffect(() => {
    if (!active?.busy || sending) return
    const id = active.id
    const timer = setInterval(() => {
      void request<Conversation>(endpoint(id)).then(conversation => {
        setActive(conversation)
        void loadWorkspace(id).catch(error => setError(String(error)))
        if (!conversation.busy) void refreshList()
      }).catch(error => setError(String(error)))
    }, 2000)
    return () => clearInterval(timer)
  }, [active?.busy, active?.id, sending, loadWorkspace, refreshList])

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [active?.turns])

  async function createConversation() {
    const created = await request<ConversationSummary>('/api/conversations', { method: 'POST' })
    await openConversation(created.id); await refreshList()
    return created.id
  }
  async function deleteConversation(id: string) {
    try {
      await request(endpoint(id), { method: 'DELETE' })
      setDeleteId(null)
      if (active?.id === id) { setActive(null); setWorkspace(null); localStorage.removeItem('structureclaw.conversation') }
      await refreshList()
    } catch (error) { setError(String(error)) }
  }
  async function submit() {
    if (busy || (!text.trim() && !files.length)) return
    setSending(true); setError('')
    let id = active?.id
    const message = text
    const pendingFiles = files
    try {
      if (!id) id = await createConversation()
      const conversationId = id
      setUploading(true)
      const attachments: Attachment[] = []
      for (const file of pendingFiles) attachments.push(await request<Attachment>(`${endpoint(id)}/attachments?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }))
      setUploading(false)
      const turn: Turn = { id: 'pending', text: message, attachments, status: 'running', events: [] }
      setActive(previous => previous?.id === conversationId ? { ...previous, turns: [...previous.turns, turn] } : previous)
      setText(''); setFiles([])
      const response = await fetch(`${endpoint(id)}/turns`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: message, attachments: attachments.map(file => file.id) }) })
      await readTurn(response, (type, data) => {
        setActive(previous => {
          if (!previous || previous.id !== conversationId) return previous
          const turns = [...previous.turns]
          const last = { ...turns[turns.length - 1] }
          if (type === 'turn_start') last.id = String(data.id)
          if (type === 'progress') last.events = [...last.events, data as Progress]
          if (type === 'answer') { last.answer = String(data.answer); last.status = 'completed' }
          if (type === 'turn_error') { last.error = String(data.message); last.status = 'failed' }
          turns[turns.length - 1] = last
          return { ...previous, turns }
        })
        if (type === 'progress' && data.type === 'tool_end') void loadWorkspace(conversationId).catch(error => setError(String(error)))
      })
    } catch (error) {
      setError(String(error)); setText(message); setFiles(pendingFiles)
    } finally {
      setUploading(false)
      if (id) {
        try {
          setActive(await request<Conversation>(endpoint(id)))
          await loadWorkspace(id); await refreshList()
        } catch (error) { setError(String(error)) }
      }
      setSending(false)
    }
  }

  return <div className="web-workspace">
    <aside className="history-sidebar">
      <Link className="brand" href="/"><Box size={26} /><span>StructureClaw<small>ENGINEERING WORKSPACE</small></span></Link>
      <button className="new-conversation" disabled={busy} onClick={() => void createConversation().catch(error => setError(String(error)))}><Plus size={17} /> New conversation</button>
      <div className="history-label">CONVERSATIONS <span>{conversations.length}</span></div>
      <nav aria-label="Conversations">{conversations.map(item => <div className={`history-item ${active?.id === item.id ? 'active' : ''}`} key={item.id}>
        <button className="conversation-link" disabled={busy} onClick={() => void openConversation(item.id).catch(error => setError(String(error)))}><MessageSquare size={15} /><span>{item.title}</span></button>
        <button aria-label={`Delete ${item.title}`} className="delete-button" disabled={busy || item.busy} onClick={() => setDeleteId(item.id)}><Trash2 size={14} /></button>
      </div>)}</nav>
      <button className="settings-button" onClick={() => setSettingsOpen(true)}><Settings2 size={17} /> Model settings</button>
      <div className="local-note"><span /> Local workspace · saved to disk</div>
    </aside>
    <main className="conversation-panel">
      <header className="conversation-heading"><div><span className="eyebrow">CONVERSATION</span><h1>{active?.title ?? 'Let’s work on your structure'}</h1></div><span className="model-label">{settings?.model ?? 'Loading model…'}</span></header>
      <div className="transcript" aria-label="Messages" aria-live="polite">
        {!active?.turns.length && <div className="welcome"><div className="welcome-icon"><Box size={30} /></div><h2>From a question to a structure.</h2><p>Attach your inputs, describe the task, and follow the model and analysis as they take shape.</p><div className="welcome-tags"><span>Build models</span><span>Run analysis</span><span>Explore results</span></div></div>}
        {active?.turns.map((turn, index) => <article className="turn" key={`${turn.id}-${index}`}>
          <div className="message user-message"><span className="message-role">YOU</span><p>{turn.text}</p>{turn.attachments.map(file => <div className="attachment-chip" key={file.id}><Paperclip size={13} />{file.name}{file.warning && <p className="error">{file.warning}</p>}</div>)}</div>
          {turn.events.length > 0 && <details className="progress-log" open={turn.status === 'running'}><summary>{turn.status === 'running' ? progressText(turn.events.at(-1)!) : `${turn.events.filter(event => event.type === 'tool_end').length} tool calls · ${turn.status}`}</summary><ol>{turn.events.map((event, index) => <li key={index}>{progressText(event)}</li>)}</ol></details>}
          {turn.status === 'running' && !turn.events.length && <p role="status" className="working">Starting…</p>}
          {turn.answer && <div className="message assistant-message" data-testid="assistant-answer"><span className="message-role">STRUCTURECLAW</span><MarkdownBody content={turn.answer} /></div>}
          {turn.error && <p className="error" role="alert">{turn.error}</p>}
        </article>)}<div ref={bottom} />
      </div>
      <div className="composer-area">{error && <p role="alert" className="error">{error}</p>}
        <form className="composer" onSubmit={event => { event.preventDefault(); void submit() }}>
          {files.length > 0 && <div className="pending-files">{files.map((file, index) => <span key={index}>{file.name}<button type="button" aria-label={`Remove ${file.name}`} disabled={busy} onClick={() => setFiles(previous => previous.filter((_, at) => at !== index))}><X size={13} /></button></span>)}</div>}
          <textarea aria-label="Message" placeholder="Describe your structure or ask a question…" value={text} disabled={busy} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }} />
          <div className="composer-tools"><label className={`attach-button ${busy ? 'disabled' : ''}`}><Paperclip size={17} /><span>Attach files</span><input aria-label="Attach files" type="file" multiple disabled={busy} onChange={event => { const selected = Array.from(event.target.files ?? []); setFiles(previous => [...previous, ...selected]); event.target.value = '' }} /></label><span className="upload-limit">20 MB / file</span>
            <button aria-label="Send message" className="send-button" disabled={busy || (!text.trim() && !files.length)} type="submit">{uploading ? 'Uploading…' : busy ? 'Working…' : <ArrowUp size={19} />}</button></div>
        </form><p className="composer-hint">Enter to send · Shift + Enter for a new line</p>
      </div>
    </main>
    <WorkspaceResults workspace={workspace} runId={runId} onRunChange={setRunId} selection={selection} onSelectionChange={setSelection} />
    {settingsOpen && <div className="dialog-backdrop" onClick={() => setSettingsOpen(false)}><section role="dialog" aria-modal="true" aria-label="Model settings" className="web-dialog" onClick={event => event.stopPropagation()}><button aria-label="Close settings" className="dialog-close" onClick={() => setSettingsOpen(false)}><X size={18} /></button><span className="eyebrow">CONFIGURATION</span><h2>Model settings</h2>{settings ? <dl><dt>Model</dt><dd>{settings.model}</dd><dt>API endpoint</dt><dd>{settings.baseUrl}</dd></dl> : <p>Settings unavailable.</p>}<p>Edit the local configuration file and restart the service to change these settings.</p></section></div>}
    {deleteId && <div className="dialog-backdrop"><section role="dialog" aria-modal="true" aria-label="Delete conversation" className="web-dialog"><h2>Delete conversation?</h2><p>This removes its messages, attachments, models and analysis results from disk.</p><div className="dialog-actions"><button onClick={() => setDeleteId(null)}>Cancel</button><button className="danger" onClick={() => void deleteConversation(deleteId)}>Delete conversation</button></div></section></div>}
  </div>
}
