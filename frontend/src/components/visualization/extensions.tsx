import type { MessageKey } from '@/lib/i18n'
import type { ForceMetric } from './structural-scene-utils'
import type {
  BucklingMode,
  VisualizationCase,
  VisualizationExtensionEntry,
  VisualizationExtensionId,
  VisualizationSnapshot,
  VisualizationViewMode,
} from './types'

type BucklingExtensionData = {
  bucklingModes: BucklingMode[]
}

type VisualizationLegendDefinition = {
  maxValue: number
  valueScale?: number
  unit?: string
  label: string
  colorMode?: 'scale' | 'utilization' | 'buckling'
}

type VisualizationExtensionContext = {
  snapshot: VisualizationSnapshot
  activeCase: VisualizationCase
  activeView: VisualizationViewMode
  bucklingModeIndex: number
  forceMetric: ForceMetric
  t: (key: MessageKey) => string
}

type VisualizationExtensionDefinition = {
  id: VisualizationExtensionId
  view: VisualizationViewMode
  viewLabelKey: MessageKey
  getLegend?: (context: VisualizationExtensionContext) => VisualizationLegendDefinition | null
}

function getExtensionEntry<TData>(
  snapshot: VisualizationSnapshot | null,
  extensionId: VisualizationExtensionId
): VisualizationExtensionEntry<TData> | null {
  if (!snapshot?.extensions) {
    return null
  }
  const entry = snapshot.extensions[extensionId]
  return entry?.available ? (entry as VisualizationExtensionEntry<TData>) : null
}

export function getBucklingModes(snapshot: VisualizationSnapshot | null, activeCase?: VisualizationCase | null): BucklingMode[] {
  const scopedCase = activeCase || snapshot?.cases.find(item => item.id === snapshot.defaultCaseId)
  if (scopedCase?.bucklingModes !== undefined) return scopedCase.bucklingModes
  const entry = getExtensionEntry<BucklingExtensionData>(snapshot, 'builtin.buckling')
  if (entry?.data?.bucklingModes?.length) {
    return entry.data.bucklingModes
  }
  return snapshot?.bucklingModes || []
}

/** A buckling mode is named by its load factor, a vibration mode by its period. */
function modeValue(mode: BucklingMode, index: number) {
  return mode.period === undefined
    ? { label: `λ${index + 1}`, value: mode.lambda!, unit: '' }
    : { label: `T${index + 1}`, value: mode.period, unit: 's' }
}

export function modeLabel(mode: BucklingMode, index: number) {
  const { label, value, unit } = modeValue(mode, index)
  return `${label} = ${value.toFixed(3)}${unit && ` ${unit}`}`
}

const visualizationExtensionRegistry: VisualizationExtensionDefinition[] = [
  {
    id: 'builtin.utilization',
    view: 'utilization',
    viewLabelKey: 'visualizationViewUtilization',
    getLegend: ({ snapshot, activeCase, t }) => {
      const maxUtilization = Math.max(1, ...snapshot.elements.map((element) => activeCase.elementResults[element.id]?.utilization ?? 0))
      return {
        maxValue: maxUtilization,
        valueScale: 100,
        label: t('visualizationUtilizationRatio'),
        unit: '%',
        colorMode: 'utilization' as const,
      }
    },
  },
  {
    id: 'builtin.buckling',
    view: 'buckling',
    viewLabelKey: 'visualizationViewBuckling',
    getLegend: ({ snapshot, activeCase, bucklingModeIndex }) => {
      const modes = getBucklingModes(snapshot, activeCase)
      if (!modes.length) {
        return null
      }
      const index = modes[bucklingModeIndex] ? bucklingModeIndex : 0
      const { label, value, unit } = modeValue(modes[index], index)
      return { maxValue: value, colorMode: 'buckling', label, unit }
    },
  },
]

export function getVisualizationViewLabelKey(view: VisualizationViewMode): MessageKey {
  if (view === 'model') return 'visualizationViewModel'
  if (view === 'deformed') return 'visualizationViewDeformed'
  if (view === 'forces') return 'visualizationViewForces'
  if (view === 'reactions') return 'visualizationViewReactions'
  const extension = visualizationExtensionRegistry.find((item) => item.view === view)
  return extension?.viewLabelKey || 'visualizationViewModel'
}

export function getVisualizationExtensionByView(view: VisualizationViewMode) {
  return visualizationExtensionRegistry.find((extension) => extension.view === view) || null
}
