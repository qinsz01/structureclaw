import { Bot, BrainCircuit, FileText, User } from 'lucide-react'
import { cn } from '@/lib/utils'
import { MarkdownBody } from '../markdown-body'
import { useI18n } from '@/lib/i18n'
import type { Turn } from '@/lib/web-api'

export function ChatMessageBubble({ turn, role }: { turn: Turn; role: 'user' | 'assistant' }) {
  const { t } = useI18n()
  return <div className={cn('flex gap-3', role === 'user' ? 'justify-end' : 'justify-start')}>
    {role === 'assistant' && <div className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-cyan-400/15 text-cyan-700 dark:text-cyan-200"><Bot className="h-5 w-5" /></div>}
    <div data-testid={role === 'assistant' ? 'assistant-answer' : 'user-message'} className={cn('max-w-[82%] min-w-0 rounded-[26px] border px-5 py-4 shadow-lg', role === 'user' ? 'border-cyan-400/30 bg-cyan-400/15 text-foreground dark:text-white' : 'border-border/70 bg-background/70 text-foreground dark:border-white/10 dark:bg-white/5')}>
      <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-muted-foreground">{role === 'user' ? <User className="h-3.5 w-3.5" /> : <BrainCircuit className="h-3.5 w-3.5" />}<span>{t(role === 'user' ? 'you' : 'structureClawAi')}</span></div>
      {role === 'assistant' ? <MarkdownBody compact content={turn.answer ?? ''} /> : <div className="whitespace-pre-wrap text-sm leading-7">{turn.text}</div>}
      {role === 'user' && turn.attachments.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{turn.attachments.map(file => <span key={file.id} className="inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[11px] text-foreground/80 dark:text-white/80"><FileText className="h-3 w-3 shrink-0" /><span className="max-w-[180px] truncate">{file.name}</span><span className="text-muted-foreground">{file.bytes}B</span>{file.warning && <span role="alert">{file.warning}</span>}</span>)}</div>}
    </div>
    {role === 'user' && <div className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-muted/70 text-muted-foreground dark:bg-white/10 dark:text-slate-200"><User className="h-5 w-5" /></div>}
  </div>
}
