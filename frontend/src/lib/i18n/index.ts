import { visualizationMessages } from './messages/visualization'

export const messages = {
  en: { ...visualizationMessages.en, analysisOverviewCountsElements: 'Elements', analysisOverviewCountsNodes: 'Nodes', close: 'Close' },
  zh: { ...visualizationMessages.zh, analysisOverviewCountsElements: '单元数', analysisOverviewCountsNodes: '节点数', close: '关闭' },
}
export type MessageKey = keyof typeof messages.en
export const t = (key: MessageKey): string => messages.en[key]
