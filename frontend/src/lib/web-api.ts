export interface ConversationSummary { id: string; title: string; createdAt: string; updatedAt: string; busy: boolean }
export interface Attachment { id: string; name: string; bytes: number; inputName: string; warning?: string }
export type Progress = { type: 'model_start'; call: number } | { type: 'thought'; call: number; reasoning: string; text: string }
  | { type: 'tool_start' | 'tool_end'; name: string; callId: string; args?: unknown; output?: unknown }
export interface Turn { id: string; text: string; attachments: Attachment[]; status: 'running' | 'completed' | 'failed'; events: Progress[]; answer?: string; error?: string }
export interface Conversation extends ConversationSummary { disabled?: string[]; turns: Turn[]; attachments: Attachment[] }
export interface ModelVersion { version: number; hash: string; valid: boolean; errors: string[]; model: Record<string, unknown> }
export interface Run { runId: string; modelVersion: number; success: boolean; executionStatus: string; selectedResultKey: string;
  request: { model: Record<string, unknown>; type?: string; parameters?: { analysisType?: string } }; results: Record<string, { success: boolean; message?: string; data?: Record<string, unknown> }>;
  [key: string]: unknown }
export interface Settings { model: string; baseUrl: string; hasApiKey: boolean; dataDir: string }
export interface Workspace { model: { current: ModelVersion | null; versions: Omit<ModelVersion, 'model'>[] }; results: { runs: Run[]; queries: { id?: string; value: number; unit: string; runId: string; component: string; location: unknown; selection: unknown }[]; sources: unknown[]; records: unknown[]; assumptions: unknown[]; ledger: unknown[] } }

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.error || `Request failed (${response.status})`)
  }
  return response.json()
}

export async function readTurn(response: Response, onEvent: (type: string, data: Record<string, unknown>) => void) {
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.error || `Request failed (${response.status})`)
  }
  if (!response.body) throw new Error('The response stream is missing')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let terminal = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n')
      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const type = block.split('\n').find(line => line.startsWith('event:'))?.slice(6).trim()
        const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (type && data) {
          terminal ||= type === 'answer' || type === 'turn_error'
          onEvent(type, JSON.parse(data))
        }
      }
      if (done) break
    }
    if (!terminal) throw new Error('Connection ended before the answer. Reopen this conversation to check its status.')
  } finally { reader.releaseLock() }
}
