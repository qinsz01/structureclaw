type ConsoleUiPreferences = { historyCollapsed: boolean }

const CONSOLE_UI_PREFERENCES_STORAGE_KEY = 'structureclaw.console.ui-preferences'

const DEFAULT_CONSOLE_UI_PREFERENCES: ConsoleUiPreferences = {
  historyCollapsed: false,
}

export function loadConsoleUiPreferences(): ConsoleUiPreferences {
  if (typeof window === 'undefined') {
    return DEFAULT_CONSOLE_UI_PREFERENCES
  }

  try {
    const raw = window.localStorage.getItem(CONSOLE_UI_PREFERENCES_STORAGE_KEY)
    if (!raw) {
      return DEFAULT_CONSOLE_UI_PREFERENCES
    }
    const parsed = JSON.parse(raw) as Partial<ConsoleUiPreferences> | null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return DEFAULT_CONSOLE_UI_PREFERENCES
    }

    return {
      historyCollapsed: typeof parsed.historyCollapsed === 'boolean'
        ? parsed.historyCollapsed
        : DEFAULT_CONSOLE_UI_PREFERENCES.historyCollapsed,
    }
  } catch {
    return DEFAULT_CONSOLE_UI_PREFERENCES
  }
}

export function saveConsoleUiPreferences(preferences: ConsoleUiPreferences) {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(CONSOLE_UI_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    return
  }
}

