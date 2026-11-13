'use client'

import { useEffect, useState } from 'react'
import { Bot, KeyRound, Link2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lib/i18n'
import { request, type Settings } from '@/lib/web-api'

export function LlmSettingsPanel() {
  const { t } = useI18n()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let active = true
    void request<Settings>('/api/settings').then(value => { if (active) setSettings(value) }).catch(error => { if (active) setError(String(error)) })
    return () => { active = false }
  }, [])
  const inputClass = 'mt-2 w-full rounded-2xl border border-border/70 bg-background/80 px-4 py-3 pl-11 text-sm text-foreground outline-hidden transition focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/20 dark:border-white/10 dark:bg-white/5'
  return <div className="grid gap-6 xl:grid-cols-[1.3fr_0.7fr]">
    <section className="rounded-lg border border-border/70 bg-card/85 dark:border-white/10 dark:bg-slate-950/70">
      <div className="space-y-1.5 p-6"><h3 className="text-lg font-semibold">{t('llmSettingsTitle')}</h3><p className="text-sm text-muted-foreground">{t('llmSettingsIntro')}</p></div>
      <form className="space-y-5 p-6 pt-0" onSubmit={async event => {
        event.preventDefault(); if (!settings || saving) return
        setSaving(true); setError(''); setSaved(false)
        try {
          const next = await request<Settings>('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: settings.model, baseUrl: settings.baseUrl, apiKey: token }) })
          setSettings(next); setToken(''); setSaved(true)
        } catch (error) { setError(String(error)) } finally { setSaving(false) }
      }}>
        <fieldset disabled={!settings || saving} className="space-y-5">
          <div className="rounded-[24px] border border-border/70 bg-background/75 p-4 dark:border-white/10 dark:bg-white/5">
            <label className="block text-sm font-medium" htmlFor="llm-base-url">{t('llmSettingsBaseUrl')}</label>
            <div className="relative"><Link2 className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input id="llm-base-url" type="url" className={inputClass} value={settings?.baseUrl ?? ''} onChange={event => setSettings(value => value && { ...value, baseUrl: event.target.value })} required /></div>
          </div>
          <div className="rounded-[24px] border border-border/70 bg-background/75 p-4 dark:border-white/10 dark:bg-white/5">
            <label className="block text-sm font-medium" htmlFor="llm-model">{t('llmSettingsModel')}</label>
            <div className="relative"><Bot className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input id="llm-model" className={inputClass} value={settings?.model ?? ''} onChange={event => setSettings(value => value && { ...value, model: event.target.value })} required /></div>
          </div>
          <div className="rounded-[24px] border border-border/70 bg-background/75 p-4 dark:border-white/10 dark:bg-white/5">
            <label className="block text-sm font-medium" htmlFor="llm-token">{t('llmSettingsToken')}</label>
            <div className="relative"><KeyRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input id="llm-token" type="password" className={inputClass} value={token} onChange={event => setToken(event.target.value)} placeholder={t('llmSettingsTokenPlaceholder')} autoComplete="new-password" /></div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{t(settings?.hasApiKey ? 'tokenIsSet' : 'tokenNotSet')} {t('tokenWriteOnly')}</p>
          </div>
          <Button className="rounded-full px-6" type="submit">{t(saving ? 'llmSettingsSaving' : 'llmSettingsSave')}</Button>
        </fieldset>
        {error && <p role="alert" className="text-sm text-amber-700 dark:text-amber-200">{error}</p>}
        {saved && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-200">{t('llmSettingsSaved')}</p>}
      </form>
    </section>
    <section className="rounded-lg border border-border/70 bg-card/85 p-6 dark:border-white/10 dark:bg-slate-950/70"><h3 className="text-lg font-semibold">{t('llmSettingsRuntimeTitle')}</h3><p className="mt-4 text-sm leading-6 text-muted-foreground">{t('webSettingsHelp')}</p></section>
  </div>
}
