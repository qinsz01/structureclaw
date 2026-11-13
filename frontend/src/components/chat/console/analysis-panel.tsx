'use client'

import { cn } from '@/lib/utils'
import type { ConsoleState } from './use-console-state'
import { AnalysisTabContent } from './analysis-tab'
import { MarkdownBody } from '../markdown-body'

export function AnalysisPanel({ state }: { state: ConsoleState }) {
  const { t, activePanel, setActivePanel, workspace } = state
  const tabs = { context: t('contextTab'), analysis: t('analysisTab'), report: t('reportTab') }
  return <div data-testid="console-output-panel" className="flex h-full min-h-[320px] flex-col bg-card/95 xl:min-h-0 dark:bg-slate-950/90">
    <div className="flex flex-col gap-4 border-b border-border/70 px-5 py-4 sm:flex-row sm:items-start sm:justify-between dark:border-white/10">
      <div><p className="text-xs uppercase tracking-[0.24em] text-cyan-700/80 dark:text-cyan-200/70">{t('workspaceOutput')}</p><h2 className="mt-1 text-lg font-semibold">{t('analysisAndReport')}</h2></div>
      <div className="grid w-full grid-cols-3 rounded-2xl border border-border/70 bg-background/70 p-1 sm:w-auto dark:border-white/10 dark:bg-white/5" role="tablist" aria-label={t('workspaceOutput')}
        onKeyDown={event => {
          const keys = Object.keys(tabs) as (keyof typeof tabs)[]
          const index = keys.indexOf(activePanel)
          const next = event.key === 'ArrowRight' ? keys[(index + 1) % keys.length] : event.key === 'ArrowLeft' ? keys[(index + keys.length - 1) % keys.length] : event.key === 'Home' ? keys[0] : event.key === 'End' ? keys.at(-1)! : null
          if (next) { event.preventDefault(); setActivePanel(next); document.getElementById(`output-tab-${next}`)?.focus() }
        }}>
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map(tab => <button key={tab} type="button" role="tab" id={`output-tab-${tab}`} aria-controls="output-panel" aria-selected={activePanel === tab} tabIndex={activePanel === tab ? 0 : -1}
          className={cn('rounded-xl px-4 py-2.5 text-sm font-medium transition', activePanel === tab ? 'bg-foreground text-background shadow-xs' : 'text-muted-foreground hover:text-foreground')} onClick={() => setActivePanel(tab)}>{tabs[tab]}</button>)}
      </div>
    </div>
    <div data-testid="console-output-scroll" className="min-h-0 flex-1 overflow-auto p-5" role="tabpanel" id="output-panel" aria-labelledby={`output-tab-${activePanel}`}>
      {activePanel === 'analysis' && <AnalysisTabContent fullscreen={state.fullscreen} onFullscreenChange={state.setFullscreen} workspace={workspace} runId={state.runId} onRunChange={state.setRunId} selection={state.selection} onSelectionChange={state.setSelection} />}
      {activePanel === 'context' && <div className="space-y-4">
        <section className="rounded-2xl border border-border/70 p-5"><h3 className="font-semibold">{t('currentModel')}</h3>
          {workspace?.model.current ? <><p className="mt-2 text-sm">v{workspace.model.current.version} · {t(workspace.model.current.valid ? 'modelValid' : 'modelInvalid')}</p><pre className="mt-3 max-h-80 overflow-auto text-xs">{JSON.stringify(workspace.model.current.model, null, 2)}</pre></> : <p className="mt-2 text-sm text-muted-foreground">{t('analysisPanelIdleBody')}</p>}
        </section>
        {workspace?.model.versions.map(version => <details key={version.version} className="rounded-2xl border border-border/70 p-4"><summary>{t('modelVersion')} {version.version} · {t(version.valid ? 'modelValid' : 'modelInvalid')}</summary><pre className="mt-3 overflow-auto text-xs">{JSON.stringify(version, null, 2)}</pre></details>)}
        {workspace && <details className="rounded-2xl border border-border/70 p-4"><summary>{t('inputEvidence')}</summary><pre className="mt-3 max-h-96 overflow-auto text-xs">{JSON.stringify({ sources: workspace.results.sources, records: workspace.results.records, assumptions: workspace.results.assumptions, ledger: workspace.results.ledger }, null, 2)}</pre></details>}
      </div>}
      {activePanel === 'report' && <div className="space-y-4">
        {state.active?.turns.filter(turn => turn.answer).map(turn => <section key={turn.id} className="rounded-2xl border border-border/70 p-5"><MarkdownBody content={turn.answer!} /></section>)}
        {!state.active?.turns.some(turn => turn.answer) && <p className="text-sm text-muted-foreground">{t('analysisPanelIdleBody')}</p>}
        {!!workspace?.results.queries.length && <section className="rounded-2xl border border-border/70 p-5"><h3 className="mb-3 font-semibold">{t('resultQueries')}</h3><div className="overflow-auto"><table className="w-full text-left text-sm [&_td]:p-2 [&_th]:p-2"><thead><tr><th>ID</th><th>{t('resultComponent')}</th><th>{t('resultValue')}</th><th>{t('resultUnit')}</th><th>runId</th></tr></thead><tbody>{workspace.results.queries.map((query, index) => <tr key={index}><td>{query.id}</td><td>{query.component}</td><td>{query.value}</td><td>{query.unit}</td><td className="font-mono text-xs">{query.runId}</td></tr>)}</tbody></table></div></section>}
      </div>}
    </div>
  </div>
}
