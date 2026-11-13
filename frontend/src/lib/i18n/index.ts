'use client'

import { useCallback, useEffect, useLayoutEffect } from 'react'
import { create } from 'zustand'
import { visualizationMessages } from './messages/visualization'
import { consoleMessages } from './messages/console'
import { LOCALE_STORAGE_KEY, normalizeLocale, readLocaleCookieFromDocument, writeLocaleCookie } from '@/lib/locale-preference'
import type { AppLocale } from '@/lib/stores/slices/preferences'

export const messages = {
  en: { ...visualizationMessages.en, ...consoleMessages.en },
  zh: { ...visualizationMessages.zh, ...consoleMessages.zh },
}
export type MessageKey = keyof typeof messages.en
export const t = (key: MessageKey): string => messages.en[key]
const useLocale = create<{ locale: AppLocale; setLocale: (locale: AppLocale) => void }>(set => ({ locale: 'en', setLocale: locale => set({ locale }) }))

export function useI18n() {
  const { locale, setLocale } = useLocale()
  useLayoutEffect(() => {
    const value = readLocaleCookieFromDocument() ?? normalizeLocale(localStorage.getItem(LOCALE_STORAGE_KEY)) ?? 'en'
    setLocale(value)
    localStorage.setItem(LOCALE_STORAGE_KEY, value); writeLocaleCookie(value)
  }, [setLocale])
  useEffect(() => {
    // Read the store here because first-paint restoration can precede this effect.
    const value = useLocale.getState().locale
    localStorage.setItem(LOCALE_STORAGE_KEY, value); writeLocaleCookie(value)
    document.documentElement.lang = value === 'zh' ? 'zh-CN' : 'en'
  }, [locale])
  const t = useCallback((key: MessageKey): string => messages[locale][key], [locale])
  return { locale, setLocale, t }
}
