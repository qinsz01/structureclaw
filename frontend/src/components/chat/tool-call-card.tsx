'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react'
import type { Progress } from '@/lib/web-api'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export function ToolCallCard({ event, end, failed, t }: { event: Exclude<Progress, { type: 'model_start' }>; end?: Progress; failed: boolean; t: (key: MessageKey) => string }) {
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
