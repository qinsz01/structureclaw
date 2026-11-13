import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ThoughtCard, ToolCallCard } from '@/components/chat/tool-call-card'
import { t } from '@/lib/i18n'

describe('kernel tool cards', () => {
  const event = { type: 'tool_start' as const, name: 'write_model', callId: 'call-1', args: { model: { nodes: [] } } }
  it('changes from running to done and expands actual arguments and output', () => {
    const { rerender } = render(<ToolCallCard event={event} failed={false} t={t} />)
    expect(screen.getByText('Running')).toBeVisible()
    rerender(<ToolCallCard event={event} end={{ type: 'tool_end', name: 'write_model', callId: 'call-1', output: { version: 2 } }} failed={false} t={t} />)
    expect(screen.getByText('Completed')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(screen.getByText('Input')).toBeVisible()
    expect(screen.getByText('Output')).toBeVisible()
    expect(screen.getByText(/"nodes": \[\]/)).toBeVisible()
    expect(screen.getByText(/"version": 2/)).toBeVisible()
  })
  it('shows a kernel tool error and an interrupted call as errors', () => {
    const { rerender } = render(<ToolCallCard event={event} end={{ type: 'tool_end', name: 'write_model', callId: 'call-1', output: { error: 'Invalid nodes' } }} failed={false} t={t} />)
    expect(screen.getByText('Error')).toBeVisible()
    rerender(<ToolCallCard event={event} failed t={t} />)
    expect(screen.getByText('Error')).toBeVisible()
    expect(screen.queryByText('Completed')).not.toBeInTheDocument()
  })
})

describe('thought cards', () => {
  it('fold the reasoning under a one-line preview of the note', () => {
    render(<ThoughtCard event={{ type: 'thought', call: 1, reasoning: 'The tip load governs.', text: 'Checking the cantilever first.' }} t={t} />)
    expect(screen.getByText('Thinking')).toBeVisible()
    expect(screen.getByText('Checking the cantilever first.')).toBeVisible()
    expect(screen.queryByText('The tip load governs.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Thinking/ }))
    expect(screen.getByText('The tip load governs.')).toBeVisible()
  })
})
