import 'fake-indexeddb/auto'
import { forwardRef, useImperativeHandle } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { clearHistory } from './storage/history'

const editorState = vi.hoisted(() => ({ dirty: false, undo: vi.fn() }))

vi.mock('./editor/CanvasEditor', () => ({
  default: forwardRef(function TestCanvas({ image }: { image: Blob | null }, ref) {
    useImperativeHandle(ref, () => ({
      exportLayers: async () => image ? { source: image } : null,
      hasEdits: () => editorState.dirty,
      undo: editorState.undo, clear: () => {}, fit: () => {},
    }))
    return <div>{image ? 'Image ready on canvas' : 'Empty canvas'}</div>
  }),
}))

const imageResponse = {
  created: 1,
  data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' }],
  usage: { input_tokens_details: { text_tokens: 10, image_tokens: 0 }, output_tokens: 20 },
}

beforeEach(async () => {
  vi.unstubAllGlobals()
  const nativeBlob = await new Response('').blob()
  vi.stubGlobal('Blob', nativeBlob.constructor)
  editorState.dirty = false
  editorState.undo.mockReset()
  localStorage.clear()
  await clearHistory()
})

describe('image studio workflow', () => {
  it('prevents file drops outside the canvas from navigating away', () => {
    render(<App />)
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'] } })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('remembers a user-supplied key and generates an image into local history', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(imageResponse), {
      status: 200, headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const view = render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'test-openai-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    await user.type(screen.getByLabelText(/^prompt$/i), 'A red teapot on a wooden table')
    await user.click(screen.getByRole('button', { name: /generate image/i }))

    expect(await screen.findByText('Image ready on canvas')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Open history image: A red teapot on a wooden table' })).toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent('estimated request cost $0.0007 USD')
    editorState.dirty = true
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await user.click(screen.getByRole('button', { name: 'New' }))
    expect(screen.getByText('Image ready on canvas')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(editorState.undo).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    expect(editorState.undo).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: /generate image/i }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    view.unmount()
    render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    expect(screen.getByLabelText(/openai api key/i)).toHaveValue('test-openai-key')
  })

  it('generates with the selected Gemini provider using its own key', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: imageResponse.data[0].b64_json } }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/gemini api key/i), 'test-gemini-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    await user.selectOptions(screen.getByLabelText(/^provider$/i), 'gemini')
    await user.type(screen.getByLabelText(/^prompt$/i), 'A glass observatory')
    await user.click(screen.getByRole('button', { name: /generate image/i }))
    expect(await screen.findByRole('button', { name: 'Open history image: A glass observatory' })).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\//)
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('test-gemini-key')
  })

  it('keeps every generated image selectable when local history cannot save', async () => {
    const user = userEvent.setup()
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => { throw new DOMException('Storage full', 'QuotaExceededError') })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ...imageResponse, data: [imageResponse.data[0], imageResponse.data[0]],
    }), { status: 200, headers: { 'content-type': 'application/json' } })))
    render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'test-openai-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    await user.type(screen.getByLabelText(/^prompt$/i), 'Two saved outputs')
    await user.clear(screen.getByLabelText(/^images$/i))
    await user.type(screen.getByLabelText(/^images$/i), '2')
    await user.click(screen.getByRole('button', { name: /generate image/i }))
    expect(await screen.findAllByRole('button', { name: 'Open history image: Two saved outputs' })).toHaveLength(2)
    expect(screen.getByRole('alert')).toHaveTextContent(/not saved/i)
    expect(screen.getAllByText('NOT SAVED')).toHaveLength(2)
  })

  it('shows a provider error without exposing the API key', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ error: { message: 'Invalid API key secret-value' } }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    )))
    render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'secret-value')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    fireEvent.change(screen.getByLabelText(/^prompt$/i), { target: { value: 'A lighthouse' } })
    await user.click(screen.getByRole('button', { name: /generate image/i }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/invalid api key/i))
    expect(screen.getByRole('alert')).toHaveTextContent('[redacted]')
    expect(screen.getByRole('alert')).not.toHaveTextContent('secret-value')
  })
})
