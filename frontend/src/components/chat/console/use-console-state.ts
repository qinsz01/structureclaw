'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { loadConsoleUiPreferences, saveConsoleUiPreferences } from '@/lib/layout-preference'
import { readTurn, request, type Attachment, type Conversation, type ConversationSummary, type Progress, type Turn, type Workspace } from '@/lib/web-api'

const endpoint = (id: string) => `/api/conversations/${id}`

export function useConsoleState() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [active, setActive] = useState<Conversation | null>(null)
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [runId, setRunId] = useState('')
  const [selection, setSelection] = useState('')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [sending, setSending] = useState(false)
  const [opening, setOpening] = useState(false)
  const selectedId = useRef<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const { t, locale, setLocale } = useI18n()
  const [historyCollapsed, setHistoryCollapsed] = useState(false)
  const [isSidebarLayout, setIsSidebarLayout] = useState(false)
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [resultDialogOpen, setResultDialogOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [pendingDeleteConversationId, setPendingDeleteConversationId] = useState('')
  const [activePanel, setActivePanel] = useState<'context' | 'analysis' | 'report'>('context')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1280px)')
    const layout = () => setIsSidebarLayout(media.matches)
    const preference = () => setHistoryCollapsed(loadConsoleUiPreferences().historyCollapsed)
    layout(); preference()
    media.addEventListener('change', layout)
    window.addEventListener('structureclaw:layout-changed', preference)
    return () => { media.removeEventListener('change', layout); window.removeEventListener('structureclaw:layout-changed', preference) }
  }, [])
  const bottom = useRef<HTMLDivElement>(null)
  const busy = sending || opening || Boolean(active?.busy)

  const refreshList = useCallback(async () => {
    const list = await request<ConversationSummary[]>('/api/conversations')
    setConversations(list)
    return list
  }, [])
  const loadWorkspace = useCallback(async (id: string) => {
    const [model, results] = await Promise.all([
      request<Workspace['model']>(`${endpoint(id)}/model`), request<Workspace['results']>(`${endpoint(id)}/results`),
    ])
    if (selectedId.current !== id) return
    setWorkspace({ model, results })
    setRunId(results.runs.filter(run => run.modelVersion === model.current?.version).at(-1)?.runId ?? '')
    setSelection('')
  }, [])
  const openConversation = useCallback(async (id: string) => {
    selectedId.current = id
    setOpening(true)
    try {
      const conversation = await request<Conversation>(endpoint(id))
      if (selectedId.current !== id) return
      setActive(conversation); setFiles([]); setText(''); setError('')
      localStorage.setItem('structureclaw.conversation', id)
      await loadWorkspace(id)
    } finally { if (selectedId.current === id) setOpening(false) }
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
    setOpening(true)
    try {
      const created = await request<ConversationSummary>('/api/conversations', { method: 'POST' })
      await openConversation(created.id); await refreshList()
      return created.id
    } finally { setOpening(false) }
  }
  async function deleteConversation(id: string) {
    try {
      await request(endpoint(id), { method: 'DELETE' })
      setPendingDeleteConversationId('')
      if (active?.id === id) { selectedId.current = null; setActive(null); setWorkspace(null); localStorage.removeItem('structureclaw.conversation') }
      await refreshList()
    } catch (error) { setError(String(error)) }
  }
  async function submit() {
    if (busy || submitting.current || (!text.trim() && !files.length)) return
    submitting.current = true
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
      setSending(false); submitting.current = false
    }
  }

  const setCollapsed = (historyCollapsed: boolean) => {
    setHistoryCollapsed(historyCollapsed); saveConsoleUiPreferences({ historyCollapsed })
  }
  const safe = (action: () => Promise<unknown>) => { void action().catch(error => setError(String(error))) }
  return { conversations, active, workspace, runId, setRunId, selection, setSelection, text, setText,
    files, setFiles, busy, uploading, error, t, locale, setLocale, bottom, fileInputRef,
    historyCollapsed, setCollapsed, isSidebarLayout, mobileHistoryOpen, setMobileHistoryOpen,
    settingsOpen, setSettingsOpen, resultDialogOpen, setResultDialogOpen, fullscreen, setFullscreen, activePanel, setActivePanel,
    pendingDeleteConversationId, setPendingDeleteConversationId, createConversation, openConversation,
    deleteConversation, submit, safe, isIdle: !active?.turns.length,
    quickPrompts: [t('quickPrompt1'), t('quickPrompt2'), t('quickPrompt3')], setInput: setText }
}
export type ConsoleState = ReturnType<typeof useConsoleState>
