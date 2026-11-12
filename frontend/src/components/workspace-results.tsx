'use client'

import dynamic from 'next/dynamic'
import { useMemo, useState } from 'react'
import { buildVisualizationSnapshot } from './visualization/adapter'
import { t } from '@/lib/i18n'
import type { Workspace } from '@/lib/web-api'

const StructuralViewer = dynamic(() => import('./visualization/structural-viewer').then(module => module.StructuralViewer), { ssr: false, loading: () => <p className="empty">Loading 3D viewer…</p> })

function numericFields(value: unknown, prefix = ''): [string, number][] {
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, item]): [string, number][] => typeof item === 'number'
    ? [[`${prefix}${key}`, item]] : ['n1', 'n2'].includes(key) ? numericFields(item, `${prefix}${key}.`) : [])
}

function ResultTable({ title, values }: { title: string; values: unknown }) {
  if (!values || typeof values !== 'object') return null
  const rows = Object.entries(values).flatMap(([id, entry]) => numericFields(entry).map(([component, value]) => ({ id, component, value })))
  if (!rows.length) return null
  return <details className="result-table" open>
    <summary>{title} <span>{rows.length} values</span></summary>
    <div className="table-scroll"><table><thead><tr><th>Object</th><th>Component</th><th>Value</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}><td>{row.id}</td><td>{row.component}</td><td>{row.value.toPrecision(7)}</td></tr>)}</tbody>
    </table></div>
  </details>
}

export function WorkspaceResults({ workspace, runId, onRunChange, selection, onSelectionChange }: {
  workspace: Workspace | null; runId: string; onRunChange: (id: string) => void; selection: string; onSelectionChange: (key: string) => void
}) {
  const [fullscreen, setFullscreen] = useState(false)
  const current = workspace?.model.current
  const { run, key, result, snapshot } = useMemo(() => {
    const current = workspace?.model.current
    const run = workspace?.results.runs.find(item => item.runId === runId)
    const key = selection && run?.results[selection] ? selection : run?.selectedResultKey
    const result = key ? run?.results[key] : undefined
    const built = buildVisualizationSnapshot({
      title: run ? `Analysis · model v${run.modelVersion}` : `Current model${current ? ` · v${current.version}` : ''}`,
      model: run?.request.model ?? current?.model ?? null,
      analysis: run ? { ...run, selectedResultKey: key } : null,
      mode: run ? 'analysis-result' : 'model-only',
    })
    return { run, key, result, snapshot: built && run ? { ...built, runId: run.runId } : built }
  }, [workspace, runId, selection])
  return <section className="workspace-panel" aria-label="Model and results">
    <div className="panel-heading"><div><span className="eyebrow">STRUCTURE</span><h2>Model & results</h2></div>
      {current && <span className="version">v{current.version} · {current.valid ? 'Validated' : 'Invalid'}</span>}</div>
    {current && !current.valid && <p role="alert" className="error">{current.errors.join('\n')}</p>}
    <div className="result-selectors">
      <label>Source<select aria-label="Result run" value={runId} onChange={event => { onRunChange(event.target.value); onSelectionChange('') }}>
        <option value="">Current model</option>
        {workspace?.results.runs.map(item => <option key={item.runId} value={item.runId}>v{item.modelVersion} · {item.runId.slice(0, 8)} · {item.executionStatus}</option>)}
      </select></label>
      {run && <label>Case / combination<select aria-label="Result case" value={key} onChange={event => onSelectionChange(event.target.value)}>
        {Object.keys(run.results).map(item => <option key={item}>{item}</option>)}
      </select></label>}
    </div>
    {snapshot ? <div className="viewer" data-testid="model-view"><StructuralViewer embedded open snapshot={snapshot} locale="en" t={t}
      fullscreen={fullscreen} onFullscreenChange={setFullscreen} onClose={() => setFullscreen(false)} /></div>
      : <div className="empty model-empty"><div className="model-symbol">◇</div><h3>{current ? 'This model cannot be displayed' : 'Your structure appears here'}</h3><p>{current ? 'Check model validity and coordinate declarations.' : 'Describe a structure or attach a model, then ask StructureClaw to build or analyze it.'}</p></div>}
    {run && <div className="analysis-results" data-testid="analysis-results">
      <div className="run-heading"><h3>Analysis results</h3><code>{run.runId}</code></div>
      {result?.success === false && <p role="alert" className="error">{result.message || 'This result is unavailable.'}</p>}
      <ResultTable title="Displacements · m / rad" values={result?.data?.displacements} />
      <ResultTable title="Reactions · kN / kN.m" values={result?.data?.reactions} />
      <ResultTable title="Member end forces · kN / kN.m" values={result?.data?.forces} />
      <details className="result-table"><summary>Complete result data</summary><pre>{JSON.stringify(result, null, 2)}</pre></details>
    </div>}
  </section>
}
