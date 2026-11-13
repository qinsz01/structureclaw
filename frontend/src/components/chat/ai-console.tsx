'use client'

import { cn } from '@/lib/utils'
import { useConsoleState } from './console/use-console-state'
import { AblationLabel } from './console/ablation-label'
import { ConsoleComposer } from './console/console-composer'
import { HistorySidebar } from './console/history-sidebar'
import { IdleWelcome } from './console/idle-welcome'
import { ChatTranscript } from './console/chat-transcript'
import { AnalysisPanel } from './console/analysis-panel'
import { DialogShell } from '@/components/ui/dialog-shell'
import { WorkspaceSettingsDialog } from '@/components/settings/workspace-settings-dialog'

export function AIConsole() {
  const state = useConsoleState()
  const composer = <ConsoleComposer state={state} />
  return <div data-testid="console-layout-grid" data-history-collapsed={String(state.historyCollapsed)}
    className={cn('grid h-full min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden xl:grid-rows-1 transition-[grid-template-columns] duration-300 ease-in-out',
      state.historyCollapsed ? 'xl:grid-cols-[72px_minmax(0,1fr)] 2xl:grid-cols-[80px_minmax(0,1fr)]' : 'xl:grid-cols-[260px_minmax(0,1fr)] 2xl:grid-cols-[280px_minmax(0,1fr)]')}>
    <HistorySidebar state={state} handleNewConversation={() => state.safe(state.createConversation)}
      handleSelectConversation={state.openConversation} handleDeleteConversation={state.deleteConversation} />
    <section data-testid="console-chat-panel" className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-x border-border/50 bg-card/95 dark:border-white/5 dark:bg-slate-950/90">
      <AblationLabel disabled={state.active?.disabled} />
      {state.isIdle ? <IdleWelcome state={state} composer={composer} /> : <ChatTranscript state={state} composer={composer} />}
    </section>
    <DialogShell open={state.resultDialogOpen} suspended={state.fullscreen} title={state.t('resultPanelDialogTitle')} closeLabel={state.t('closeResultPanel')}
      onClose={() => state.setResultDialogOpen(false)} className="max-w-7xl" contentClassName="p-0">
      <div className="h-full p-2 sm:p-4"><AnalysisPanel state={state} /></div>
    </DialogShell>
    <WorkspaceSettingsDialog open={state.settingsOpen} onClose={() => state.setSettingsOpen(false)} />
  </div>
}
