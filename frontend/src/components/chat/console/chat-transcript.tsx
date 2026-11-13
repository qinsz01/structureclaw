import type { ReactNode } from 'react'
import { Bot } from 'lucide-react'
import { ChatMessageBubble } from './chat-message-bubble'
import { ThoughtCard, ToolCallCard } from '../tool-call-card'
import type { ConsoleState } from './use-console-state'

export function ChatTranscript({ state, composer }: { state: ConsoleState; composer: ReactNode }) {
  const { active, t, error, bottom } = state
  return <div className="relative flex h-full min-h-0 flex-col">
    <div data-testid="console-chat-scroll" className="min-h-0 flex-1 overflow-auto px-4 py-4 2xl:px-5 2xl:py-5">
      <div className="flex w-full flex-col gap-4">
        {active?.turns.map(turn => <div key={turn.id} className="space-y-4">
          <ChatMessageBubble turn={turn} role="user" />
          {turn.events.some(event => event.type === 'tool_start' || event.type === 'thought') && <div className="flex gap-3">
            <div className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-cyan-400/15 text-cyan-700 dark:text-cyan-200"><Bot className="h-5 w-5" /></div>
            <div className="min-w-0 max-w-[88%] flex-1 space-y-2">{turn.events.map((event, index) => event.type === 'thought' ? <ThoughtCard key={index} event={event} t={t} /> : event.type === 'tool_start' ? <ToolCallCard key={index} event={event} t={t} failed={turn.status === 'failed'} end={turn.events.slice(index + 1).find(item => item.type === 'tool_end' && item.callId === event.callId)} /> : null)}</div>
          </div>}
          {turn.status === 'running' && <div role="status" className="ml-13 flex items-center gap-1.5 text-xs text-muted-foreground"><span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-500 dark:bg-cyan-400" />{t('streamingInProgress')}</div>}
          {turn.answer && <ChatMessageBubble turn={turn} role="assistant" />}
          {turn.error && <p role="alert" className="rounded-2xl bg-rose-400/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">{turn.error}</p>}
        </div>)}
        <div ref={bottom} />
      </div>
    </div>
    <div data-testid="console-composer" className="max-h-[60dvh] shrink-0 overflow-y-auto border-t border-border/70 px-3 py-3 2xl:px-4 xl:max-h-[40dvh] dark:border-white/10">
      <div className="w-full space-y-3">{error && <div role="alert" className="rounded-2xl border border-rose-400/20 bg-rose-400/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">{error}</div>}{composer}</div>
    </div>
  </div>
}
