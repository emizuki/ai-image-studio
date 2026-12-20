import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { DEFAULT_OPTIONS } from '../options'
import Inspector from './Inspector'

const props = {
  provider: 'openai' as const, model: 'gpt-image-1', mode: 'generate' as const,
  options: DEFAULT_OPTIONS, prompt: 'A landscape', references: [], hasImage: false,
  busy: false, requestBusyElsewhere: false, cropApplying: false, cropActive: false, customSize: false, error: '', notice: '',
  onProvider: vi.fn(), onModel: vi.fn(), onMode: vi.fn(), onOptions: vi.fn(), onCustomSizeChange: vi.fn(),
  onPrompt: vi.fn(), onReferences: vi.fn(), onSubmit: vi.fn(), onCancel: vi.fn(),
}

it('keeps cancellation available while an image is being created', () => {
  const onCancel = vi.fn()
  render(<Inspector {...props} busy onCancel={onCancel} />)
  expect(screen.getByRole('button', { name: /generate image/i })).toBeDisabled()
  expect(screen.getByRole('status')).toHaveTextContent('Creating your image')
  const cancel = screen.getByRole('button', { name: 'Cancel' })
  expect(cancel).toBeEnabled()
  fireEvent.click(cancel)
  expect(onCancel).toHaveBeenCalledOnce()
})

it('announces errors and notices while retaining the available submit action', () => {
  render(<Inspector {...props} error="Request failed" notice="Try again" />)
  expect(screen.getByRole('alert')).toHaveTextContent('Request failed')
  expect(screen.getByRole('status')).toHaveTextContent('Try again')
  expect(screen.getByRole('button', { name: /generate image/i })).toBeEnabled()
})

it('disables submission for an empty prompt or an edit without an image', () => {
  const { rerender } = render(<Inspector {...props} prompt="  " />)
  expect(screen.getByRole('button', { name: /generate image/i })).toBeDisabled()
  rerender(<Inspector {...props} mode="edit" />)
  expect(screen.getByRole('button', { name: /apply edit/i })).toBeDisabled()
})
