'use client'

import dynamic from 'next/dynamic'
import { useMemo } from 'react'
import { buildVisualizationSnapshot } from '@/components/visualization/adapter'
import { useI18n } from '@/lib/i18n'
import type { Workspace } from '@/lib/web-api'

const StructuralViewer = dynamic(() => import('@/components/visualization/structural-viewer').then(module => module.StructuralViewer), { ssr: false, loading: () => <p>…</p> })

/** Names a run by its analysis so a modal run can be told from a static one. */
function runKind(run: Workspace['results']['runs'][number], t: (key: 'runStatic' | 'runModal') => string) {
  const kind = run.request.parameters?.analysisType ?? run.request.type
  return kind === 'static' ? t('runStatic') : kind === 'modal' ? t('runModal') : kind ?? ''
}

function numericFields(value: unknown, prefix = ''): [string, number][] {
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, item]): [string, number][] => typeof item === 'number'
    ? [[`${prefix}${key}`, item]] : ['n1', 'n2'].includes(key) ? numericFields(item, `${prefix}${key}.`) : [])
}

function ResultTable({ title, values }: { title: string; values: unknown }) {
  const { t } = useI18n()
  if (!values || typeof values !== 'object') return null
  const rows = Object.entries(values).flatMap(([id, entry]) => numericFields(entry).map(([component, value]) => ({ id, component, value })))
  if (!rows.length) return null
  return <details className="rounded-2xl border border-border/70 p-4" open>
    <summary>{title} <span>{rows.length} {t('resultValues')}</span></summary>
    <div className="overflow-auto"><table className="w-full text-left text-xs [&_td]:p-2 [&_th]:p-2"><thead><tr><th>{t('resultObject')}</th><th>{t('resultComponent')}</th><th>{t('resultValue')}</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}><td>{row.id}</td><td>{row.component}</td><td>{row.value.toPrecision(7)}</td></tr>)}</tbody>
    </table></div>
  </details>
}

export function AnalysisTabContent({ workspace, runId, onRunChange, selection, onSelectionChange, fullscreen, onFullscreenChange }: {
  fullscreen: boolean; onFullscreenChange: (value: boolean) => void; workspace: Workspace | null; runId: string; onRunChange: (id: string) => void; selection: string; onSelectionChange: (key: string) => void
}) {
  const { t, locale } = useI18n()
  const current = workspace?.model.current
  const { run, key, result, snapshot } = useMemo(() => {
    const current = workspace?.model.current
    const run = workspace?.results.runs.find(item => item.runId === runId)
    const key = selection && run?.results[selection] ? selection : run?.selectedResultKey
    const result = key ? run?.results[key] : undefined
    const built = buildVisualizationSnapshot({
      title: run ? `${t('analysisTab')} · v${run.modelVersion}` : `${t('currentModel')}${current ? ` · v${current.version}` : ''}`,
      model: run?.request.model ?? current?.model ?? null,
      analysis: run ? { ...run, selectedResultKey: key } : null,
      mode: run ? 'analysis-result' : 'model-only',
    })
    return { run, key, result, snapshot: built && run ? { ...built, runId: run.runId } : built }
  }, [workspace, runId, selection, t])
  return <section className="space-y-4" aria-label={t('analysisAndReport')}>
    {current && !current.valid && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{current.errors.join('\n')}</p>}
    <div className="flex flex-wrap gap-3 text-sm [&_select]:ml-2 [&_select]:rounded-lg [&_select]:border [&_select]:bg-background [&_select]:p-2">
      <label>{t('resultSource')}<select aria-label={t('resultSource')} value={runId} onChange={event => { onRunChange(event.target.value); onSelectionChange('') }}>
        <option value="">{t('currentModel')}</option>
        {workspace?.results.runs.map(item => <option key={item.runId} value={item.runId}>v{item.modelVersion} · {runKind(item, t)} · {item.runId.slice(0, 8)}{item.executionStatus === 'completed' ? '' : ` · ${item.executionStatus}`}</option>)}
      </select></label>
      {run && !snapshot && <label>{t('resultCase')}<select aria-label={t('resultCase')} value={key} onChange={event => onSelectionChange(event.target.value)}>
        {Object.keys(run.results).map(item => <option key={item}>{item}</option>)}
      </select></label>}
    </div>
    {snapshot ? <div className="h-[max(420px,calc(100vh-332px))] overflow-hidden rounded-2xl border border-border/70" data-testid="model-view"><StructuralViewer embedded open snapshot={snapshot} locale={locale} t={t}
      figureKey={run?.runId ?? 'model'} onSelectCase={run ? onSelectionChange : undefined} fullscreen={fullscreen} onFullscreenChange={onFullscreenChange} onClose={() => onFullscreenChange(false)} /></div>
      : <div className="rounded-2xl border border-dashed border-border/70 p-6 text-sm text-muted-foreground">{t(current ? 'modelUnavailable' : 'analysisPanelIdleBody')}</div>}
    {run && <div className="space-y-4" data-testid="analysis-results">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><h3>{t('analysisTab')}</h3><code>{run.runId}</code></div>
      {result?.success === false && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{result.message || t('modelUnavailable')}</p>}
      <ResultTable title={t('resultDisplacements')} values={result?.data?.displacements} />
      <ResultTable title={t('resultReactions')} values={result?.data?.reactions} />
      <ResultTable title={t('resultForces')} values={result?.data?.forces} />
      <details className="rounded-2xl border border-border/70 p-4"><summary>{t('resultComplete')}</summary><pre className="overflow-auto text-xs">{JSON.stringify(result, null, 2)}</pre></details>
    </div>}
  </section>
}
