'use client'

import { useI18n, type MessageKey } from '@/lib/i18n'

export function AblationLabel({ disabled = [] }: { disabled?: string[] }) {
  const { t, locale } = useI18n()
  if (!disabled.length) return null
  return <div className="border-b border-border/50 px-4 py-2 text-xs text-muted-foreground">
    <span className="rounded-full bg-muted px-2 py-1">{t('ablation')}{disabled.map(feature => t(`without_${feature}` as MessageKey)).join(locale === 'zh' ? '、' : ', ')}</span>
  </div>
}
