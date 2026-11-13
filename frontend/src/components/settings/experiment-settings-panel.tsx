'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lib/i18n'
import { request } from '@/lib/web-api'

export const experimentFeatures = ['evidence', 'hints', 'versions', 'conventions', 'scripting'] as const

export function ExperimentSettingsPanel() {
  const { t } = useI18n()
  const [disabled, setDisabled] = useState<string[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let active = true
    void request<{ disabled: string[] }>('/api/experiment').then(value => { if (active) setDisabled(value.disabled) }).catch(error => { if (active) setError(String(error)) })
    return () => { active = false }
  }, [])
  return <form className="space-y-5" onSubmit={async event => {
    event.preventDefault(); if (!disabled || saving) return
    setSaving(true); setError(''); setSaved(false)
    try {
      const next = await request<{ disabled: string[] }>('/api/experiment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ disabled: [...disabled].sort() }) })
      setDisabled(next.disabled); setSaved(true)
    } catch (error) { setError(String(error)) } finally { setSaving(false) }
  }}>
    <p className="text-sm text-muted-foreground">{t('experimentNewOnly')}</p>
    <fieldset disabled={disabled === null || saving} className="space-y-4">
      {experimentFeatures.map(feature => <label key={feature} className="flex items-start gap-3">
        <input type="checkbox" className="mt-1" checked={!disabled?.includes(feature)} onChange={event => {
          setDisabled(previous => event.target.checked ? (previous ?? []).filter(name => name !== feature) : [...(previous ?? []), feature]); setSaved(false)
        }} />
        <span><span className="block font-medium">{t(feature)}</span><span className="text-sm text-muted-foreground">{t(`${feature}Description`)}</span></span>
      </label>)}
      <Button type="submit">{t(saving ? 'llmSettingsSaving' : 'llmSettingsSave')}</Button>
    </fieldset>
    {error && <p role="alert" className="text-sm text-amber-700 dark:text-amber-200">{error}</p>}
    {saved && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-200">{t('experimentSaved')}</p>}
  </form>
}
