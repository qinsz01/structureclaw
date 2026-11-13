'use client'

import { useEffect, useId, useState } from 'react'
import { DialogShell } from '@/components/ui/dialog-shell'
import { Button } from '@/components/ui/button'
import { LlmSettingsPanel } from './llm-settings-panel'
import { AppearanceSettingsPanel } from './appearance-settings-panel'
import { ExperimentSettingsPanel } from './experiment-settings-panel'
import { useI18n } from '@/lib/i18n'
import { request, type Settings } from '@/lib/web-api'
import { cn } from '@/lib/utils'

function DataSettingsPanel() {
  const { t } = useI18n()
  const [directory, setDirectory] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { let active = true; void request<Settings>('/api/settings').then(value => { if (active) setDirectory(value.dataDir) }).catch(error => { if (active) setError(String(error)) }); return () => { active = false } }, [])
  return <p className="break-all text-sm">{t('conversationStorage')}: {error || directory}</p>
}

export function WorkspaceSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const tabBaseId = useId()
  const [activeTab, setActiveTab] = useState<'llm' | 'appearance' | 'data' | 'experiment'>('llm')
  const tabs = { llm: { label: t('settingsModel'), panel: <LlmSettingsPanel /> }, appearance: { label: t('settingsAppearance'), panel: <AppearanceSettingsPanel /> }, data: { label: t('settingsData'), panel: <DataSettingsPanel /> }, experiment: { label: t('settingsExperiment'), panel: <ExperimentSettingsPanel /> } }
  return <DialogShell open={open} title={t('workspaceSettingsDialogTitle')} description={t('workspaceSettingsDialogDesc')} closeLabel={t('closeLabel')} onClose={onClose} className="max-w-7xl">
    <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label={t('workspaceSettingsDialogTitle')} onKeyDown={event => {
      const keys = Object.keys(tabs) as (keyof typeof tabs)[]
      const index = keys.indexOf(activeTab)
      const next = event.key === 'ArrowRight' ? keys[(index + 1) % keys.length] : event.key === 'ArrowLeft' ? keys[(index + keys.length - 1) % keys.length] : event.key === 'Home' ? keys[0] : event.key === 'End' ? keys.at(-1)! : null
      if (next) { event.preventDefault(); setActiveTab(next); document.getElementById(`${tabBaseId}-tab-${next}`)?.focus() }
    }}>
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(tab => <Button key={tab} type="button" variant="outline" role="tab" aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1}
        aria-controls={`${tabBaseId}-panel-${tab}`} id={`${tabBaseId}-tab-${tab}`} className={cn('rounded-full', activeTab === tab && 'border-cyan-300/50 bg-cyan-300/15 text-cyan-800 dark:text-cyan-100')} onClick={() => setActiveTab(tab)}>{tabs[tab].label}</Button>)}
    </div>
    <div role="tabpanel" id={`${tabBaseId}-panel-${activeTab}`} aria-labelledby={`${tabBaseId}-tab-${activeTab}`}>{tabs[activeTab].panel}</div>
  </DialogShell>
}
