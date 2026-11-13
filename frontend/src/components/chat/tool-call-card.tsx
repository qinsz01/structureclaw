'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, CheckCircle2, AlertCircle, Brain, Loader2 } from 'lucide-react'
import type { Progress } from '@/lib/web-api'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export function ToolCallCard({ event, end, failed, t }: { event: Exclude<Progress, { type: 'model_start' | 'thought' }>; end?: Progress; failed: boolean; t: (key: MessageKey) => string }) {
  const [expanded, setExpanded] = useState(false)
  const output = end && 'output' in end ? end.output : undefined
  const error = output && typeof output === 'object' && 'error' in output ? output.error : null
  const status = error || (!end && failed) ? 'error' : end ? 'done' : 'running'
  const hasArgs = event.args !== undefined
  const hasOutput = output !== undefined
  const done = status === 'done'
  return <div data-testid="tool-call-card" className={cn('rounded-lg border overflow-hidden', status === 'running' ? 'border-cyan-500/30 bg-cyan-500/5 dark:border-cyan-400/20 dark:bg-cyan-400/5' : done ? 'border-emerald-500/20 bg-emerald-500/5 dark:border-emerald-400/15 dark:bg-emerald-400/5' : 'border-rose-500/30 bg-rose-500/5 dark:border-rose-400/20 dark:bg-rose-400/5')}>
    <div className="flex items-center gap-2 px-3 py-2">
      {status === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500 dark:text-cyan-400" /> : done ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" /> : <AlertCircle className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />}
      <span className="font-mono text-xs font-medium text-foreground">{event.name}</span>
      <span className={cn('text-[10px] uppercase tracking-wide', done ? 'text-emerald-600 dark:text-emerald-400' : status === 'running' ? 'text-cyan-600 dark:text-cyan-400' : 'text-rose-600 dark:text-rose-400')}>{t(done ? 'toolCompleted' : status === 'running' ? 'toolRunning' : 'toolError')}</span>
      {(hasArgs || hasOutput) && <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="ml-auto flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground">
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}{t(expanded ? 'hideDetails' : 'showDetails')}
      </button>}
    </div>
    {expanded && hasArgs && <div className="border-t border-border/30 bg-background/50 px-3 py-2"><div className="mb-1 text-[10px] font-medium text-muted-foreground">{t('inputLabel')}</div><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-relaxed text-muted-foreground">{JSON.stringify(event.args, null, 2)}</pre></div>}
    {expanded && hasOutput && <div className="border-t border-border/30 bg-background/50 px-3 py-2"><div className="mb-1 text-[10px] font-medium text-muted-foreground">{t('outputLabel')}</div><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-relaxed text-muted-foreground">{JSON.stringify(output, null, 2)}</pre></div>}
    {!expanded && hasOutput && <div className="truncate border-t border-border/20 px-3 py-1.5 text-[10px] text-muted-foreground">{JSON.stringify(output).slice(0, 300)}</div>}
  </div>
}

/** The model's reasoning and working note for one reply, folded so the tool steps stay easy to scan. */
export function ThoughtCard({ event, t }: { event: Extract<Progress, { type: 'thought' }>; t: (key: MessageKey) => string }) {
  const [expanded, setExpanded] = useState(false)
  return <div data-testid="thought-card" className="overflow-hidden rounded-lg border border-border/50 bg-muted/30">
    <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-muted-foreground hover:text-foreground">
      {expanded ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
      <Brain className="h-3.5 w-3.5 shrink-0" />
      <span className="shrink-0 font-medium">{t('thinkingLabel')}</span>
      {!expanded && <span className="truncate">{(event.text || event.reasoning).slice(0, 200)}</span>}
    </button>
    {expanded && <div className="max-h-64 space-y-2 overflow-auto whitespace-pre-wrap border-t border-border/30 bg-background/50 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
      {event.text && <p className="text-foreground">{event.text}</p>}
      {event.reasoning && <p>{event.reasoning}</p>}
    </div>}
  </div>
}
