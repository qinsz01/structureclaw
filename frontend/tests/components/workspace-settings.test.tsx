import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { LlmSettingsPanel } from '@/components/settings/llm-settings-panel'
import { AppearanceSettingsPanel } from '@/components/settings/appearance-settings-panel'
import { useI18n } from '@/lib/i18n'

vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'dark', setTheme: vi.fn() }) }))
const settings = { model: 'local-model', baseUrl: 'http://localhost:1234/v1', hasApiKey: true, dataDir: '/tmp/web-data' }

beforeEach(() => {
  localStorage.clear()
  document.cookie = 'structureclaw.locale=en; path=/'
  const { result } = renderHook(() => useI18n())
  act(() => result.current.setLocale('en'))
})
afterEach(() => vi.unstubAllGlobals())

describe('restored settings', () => {
  it('sends a blank key to keep it, accepts a replacement and clears the password after saving', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => ({ ok: true, json: async () => init ? { ...settings, ...JSON.parse(String(init.body)), apiKey: undefined } : settings }))
    vi.stubGlobal('fetch', fetcher)
    render(<LlmSettingsPanel />)
    await screen.findByDisplayValue('local-model')
    const token = screen.getByLabelText('API Token')
    expect(token).toHaveValue('')
    expect(token).toHaveAttribute('type', 'password')
    expect(screen.getByText(/API key is set/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'next-model' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }))
    await screen.findByRole('status')
    expect(JSON.parse(fetcher.mock.calls[1][1]!.body as string)).toEqual({ model: 'next-model', baseUrl: settings.baseUrl, apiKey: '' })
    fireEvent.change(token, { target: { value: 'fake-new-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }))
    await waitFor(() => expect(token).toHaveValue(''))
    expect(JSON.parse(fetcher.mock.calls[2][1]!.body as string).apiKey).toBe('fake-new-key')
    expect(document.body.textContent).not.toContain('fake-new-key')
  })

  it('shows load failures and keeps the save button disabled', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Local service unavailable')))
    render(<LlmSettingsPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Local service unavailable')
    expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  })

  it('restores cookie before localStorage and defaults to English without either preference', () => {
    localStorage.setItem('structureclaw.locale', 'zh')
    const first = renderHook(() => useI18n())
    expect(first.result.current.locale).toBe('en')
    first.unmount()
    document.cookie = 'structureclaw.locale=; path=/; max-age=0'
    localStorage.setItem('structureclaw.locale', 'zh')
    const second = renderHook(() => useI18n())
    expect(second.result.current.locale).toBe('zh')
    expect(document.documentElement.lang).toBe('zh-CN')
    second.unmount()
    document.cookie = 'structureclaw.locale=; path=/; max-age=0'
    localStorage.removeItem('structureclaw.locale')
    const third = renderHook(() => useI18n())
    expect(third.result.current.locale).toBe('en')
  })

  it('persists Chinese and the collapsed sidebar using the old preference keys', () => {
    render(<AppearanceSettingsPanel />)
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'zh' } })
    expect(screen.getByLabelText('语言')).toHaveValue('zh')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(localStorage.getItem('structureclaw.locale')).toBe('zh')
    expect(document.cookie).toContain('structureclaw.locale=zh')
    fireEvent.change(screen.getByLabelText('会话侧栏'), { target: { value: 'collapsed' } })
    expect(JSON.parse(localStorage.getItem('structureclaw.console.ui-preferences')!)).toEqual({ historyCollapsed: true })
  })
})
