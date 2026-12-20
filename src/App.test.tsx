import 'fake-indexeddb/auto'
import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { DEFAULT_OPTIONS } from './options'
import { clearHistory, listHistory, saveHistory } from './storage/history'

const editorState = vi.hoisted(() => ({
  dirty: false, undo: vi.fn(), source: null as Blob | null,
  mask: null as Blob | null, selection: null as ImageData | null,
}))

vi.mock('./editor/CanvasEditor', () => ({
  default: forwardRef(function TestCanvas({ image, onImageInfo }: { image: Blob | null; onImageInfo: (info: { width: number; height: number }) => void }, ref) {
    const [drawn, setDrawn] = useState(false)
    useEffect(() => {
      if (image) onImageInfo({ width: 640, height: 480 })
    }, [image, onImageInfo])
    useImperativeHandle(ref, () => ({
      exportLayers: async () => image ? {
        source: editorState.source ?? image,
        ...(editorState.mask ? { mask: editorState.mask, selection: editorState.selection } : {}),
      } : null,
      hasEdits: () => editorState.dirty || drawn,
      undo: editorState.undo, clear: () => {}, fit: () => {},
    }))
    return <div>{image ? <><span>Image ready on canvas</span><span data-testid="canvas-image-size">{image.size}</span><button type="button" onClick={() => setDrawn(true)}>Draw stroke</button>{drawn && <span>Stroke on canvas</span>}</> : 'Empty canvas'}</div>
  }),
}))

const imageResponse = {
  created: 1,
  data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' }],
  usage: { input_tokens_details: { text_tokens: 10, image_tokens: 0 }, output_tokens: 20 },
}

beforeEach(async () => {
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  const nativeBlob = await new Response('').blob()
  vi.stubGlobal('Blob', nativeBlob.constructor)
  editorState.dirty = false
  editorState.undo.mockReset()
  editorState.source = null
  editorState.mask = null
  editorState.selection = null
  localStorage.clear()
  await clearHistory()
})

async function openLibrary(user: UserEvent) {
  await user.click(screen.getByRole('link', { name: 'Library' }))
  await screen.findByRole('main', { name: 'Recent creations' })
}

async function openEditor(user: UserEvent) {
  await user.click(screen.getByRole('link', { name: 'Editor' }))
  await waitFor(() => expect(screen.queryByRole('main', { name: 'Recent creations' })).not.toBeInTheDocument())
}

describe('image studio workflow', () => {
  it('prevents file drops outside the canvas from navigating away', () => {
    render(<App />)
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'] } })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('offers only the requested image models and their supported quality settings', async () => {
    const user = userEvent.setup()
    render(<App />)
    const values = (label: RegExp) => Array.from((screen.getByLabelText(label) as HTMLSelectElement).options, option => option.value)
    expect(values(/^model$/i)).toEqual(['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'])
    expect(values(/^quality$/i)).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
    await user.selectOptions(screen.getByLabelText(/^quality$/i), 'max')
    await user.selectOptions(screen.getByLabelText(/^model$/i), 'gpt-image-2.6-sunburst')
    expect(screen.getByLabelText(/^quality$/i)).toHaveValue('max')
    await user.selectOptions(screen.getByLabelText(/^provider$/i), 'gemini')
    expect(values(/^model$/i)).toEqual(['gemini-nano-banana-3'])
    expect(values(/^resolution$/i)).toEqual(['1K', '2K', '4K', '8K'])
    expect(screen.queryByLabelText(/^quality$/i)).not.toBeInTheDocument()
  })

  it.each([
    ['1K · Square', '1024x1024'],
    ['4K · Landscape', '3840x2160'],
    ['4K · Portrait', '2160x3840'],
  ])('requests the selected OpenAI resolution %s', async (label, size) => {
    const user = userEvent.setup()
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response(JSON.stringify(imageResponse), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'test-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    await user.selectOptions(screen.getByLabelText(/^size$/i), screen.getByRole('option', { name: label }))
    await user.type(screen.getByLabelText(/^prompt$/i), 'Test resolution')
    await user.click(screen.getByRole('button', { name: /generate image/i }))
    await openLibrary(user)
    await screen.findByRole('button', { name: 'Open history image: Test resolution' })
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ size })
  })

  it('rejects a custom 8K OpenAI size before sending a request', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'test-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    await user.selectOptions(screen.getByLabelText(/^size$/i), 'custom')
    await user.clear(screen.getByLabelText(/custom width/i))
    await user.type(screen.getByLabelText(/custom width/i), '7680x4320')
    await user.type(screen.getByLabelText(/^prompt$/i), 'Test resolution')
    await user.click(screen.getByRole('button', { name: /generate image/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('3840')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['openai', 'gpt-image-2.5-flare', 'gpt-image-2.6-flare'],
    ['gemini', 'gemini-2.5-flash-image', 'gemini-nano-banana-3'],
  ] as const)('preserves %s history from a retired model and selects the current default', async (provider, oldModel, currentModel) => {
    const user = userEvent.setup()
    const saved = await saveHistory({
      provider, model: oldModel, mode: 'generate', prompt: 'Older creation',
      image: new Blob(['old-image'], { type: 'image/png' }), options: { ...DEFAULT_OPTIONS },
    })
    render(<App />)
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: 'Open history image: Older creation' }))
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Recent creations' })).not.toBeInTheDocument())
    expect(screen.getByLabelText(/^model$/i)).toHaveValue(currentModel)
    expect(screen.getByRole('status')).toHaveTextContent('Original model is unavailable; the provider default is selected.')
    expect(screen.getByText('Image ready on canvas')).toBeInTheDocument()
    expect((await listHistory()).find(item => item.id === saved.id)?.model).toBe(oldModel)
  })

  it('protects a draft in another tab on close and reload until it is cleared', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<App />)
    const reloadBlocked = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    await user.type(screen.getByLabelText('Prompt'), 'A draft')
    await user.click(screen.getByRole('button', { name: 'New workspace' }))
    expect(reloadBlocked()).toBe(true)
    await user.click(screen.getAllByRole('button', { name: /Close workspace/ })[0])
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/prompt/i))
    await user.click(screen.getByRole('tab', { name: /unsaved edits/i }))
    expect(screen.getByLabelText('Prompt')).toHaveValue('A draft')
    await user.clear(screen.getByLabelText('Prompt'))
    expect(reloadBlocked()).toBe(false)
  })

  it('warns before discarding the only reference image, but not after removing it', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const view = render(<App />)
    await user.click(screen.getByRole('button', { name: 'Edit image' }))
    await user.upload(view.container.querySelector<HTMLInputElement>('input[multiple]')!, new File(['image'], 'ref.png', { type: 'image/png' }))
    await user.click(screen.getByRole('button', { name: /Close workspace/ }))
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/reference/i))
    await user.click(screen.getByRole('button', { name: 'Remove reference ref.png' }))
    confirm.mockClear()
    await user.click(screen.getByRole('button', { name: /Close workspace/ }))
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Generate' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens history in a new workspace without discarding strokes in the original', async () => {
    const user = userEvent.setup()
    await saveHistory({
      provider: 'openai', model: 'gpt-image-2.6-flare', mode: 'generate', prompt: 'Saved image',
      image: new Blob(['image'], { type: 'image/png' }), options: { ...DEFAULT_OPTIONS },
    })
    render(<App />)
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: 'Open history image: Saved image' }))
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Recent creations' })).not.toBeInTheDocument())
    expect(screen.getByText('640 × 480 px')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Draw stroke' }))
    const confirm = vi.spyOn(window, 'confirm')
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: 'Open history image: Saved image' }))
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Recent creations' })).not.toBeInTheDocument())
    expect(confirm).not.toHaveBeenCalled()
    expect(within(screen.getByRole('main', { name: 'Canvas' })).queryByText('Stroke on canvas')).not.toBeInTheDocument()
    const tabs = screen.getAllByRole('tab', { name: /Saved image/ })
    expect(tabs).toHaveLength(2)
    await user.click(tabs[0])
    expect(within(screen.getByRole('main', { name: 'Canvas' })).getByText('Stroke on canvas')).toBeVisible()
    expect(screen.getByText('640 × 480 px')).toBeInTheDocument()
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
    expect(screen.queryByRole('button', { name: /compare before and after/i })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('estimated request cost $0.0007 USD'))
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
    expect(screen.queryByText('A red teapot on a wooden table', { selector: '.library-prompt' })).not.toBeInTheDocument()
    await openLibrary(user)
    expect(await screen.findByRole('button', { name: 'Open history image: A red teapot on a wooden table' })).toBeInTheDocument()
    await openEditor(user)
    editorState.dirty = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await user.click(screen.getByRole('button', { name: 'New' }))
    expect(confirm).not.toHaveBeenCalled()
    expect(within(screen.getByRole('main', { name: 'Canvas' })).getByRole('heading', { name: 'Start with an image' })).toBeVisible()
    await user.click(screen.getByRole('tab', { name: /A red teapot on a wooden table/ }))
    expect(within(screen.getByRole('main', { name: 'Canvas' })).getByText('Image ready on canvas')).toBeVisible()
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

  it.each(['openai', 'gemini'] as const)('keeps the %s masked result exactly as the provider returned it', async provider => {
    const user = userEvent.setup()
    const generated = imageResponse.data[0].b64_json
    const payload = provider === 'openai'
      ? { data: [{ b64_json: generated }] }
      : { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: generated } }] } }] }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })))

    const png = 'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIAAQAAAADcA+lXAAAAN0lEQVR4nO3BAQEAAAABINNNN0SVBgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADg2gCFTwCBjMqouQAAAABJRU5ErkJggg=='
    const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0))
    editorState.source = new Blob([bytes], { type: 'image/png' })
    editorState.mask = new Blob([bytes], { type: 'image/png' })
    editorState.selection = { width: 512, height: 512, data: new Uint8ClampedArray(512 * 512 * 4), colorSpace: 'srgb' } as ImageData

    const view = render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(new RegExp(`${provider === 'openai' ? 'openai' : 'gemini'} api key`, 'i')), 'test-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    if (provider === 'gemini') await user.selectOptions(screen.getByLabelText(/^provider$/i), 'gemini')
    await user.upload(view.container.querySelector('input[accept="image/png,image/jpeg,image/webp"]:not([multiple])')!, new File([bytes], 'source.png', { type: 'image/png' }))
    await user.type(screen.getByLabelText(/^prompt$/i), 'Check the masked result')
    await user.click(screen.getByRole('button', { name: /apply edit/i }))
    await openLibrary(user)
    await screen.findByRole('button', { name: 'Open history image: Check the masked result' })
    await openEditor(user)

    vi.mocked(URL.createObjectURL).mockClear()
    await user.click(await screen.findByRole('button', { name: /compare before and after/i }))
    const displayed = vi.mocked(URL.createObjectURL).mock.calls.at(-1)?.[0] as Blob
    expect(new Uint8Array(await displayed.arrayBuffer())).toEqual(Uint8Array.from(atob(generated), char => char.charCodeAt(0)))
  })

  it('compares an edit and reverts to the exact source without deleting the result', async () => {
    const user = userEvent.setup()
    const output = { data: [{ b64_json: btoa('edited-image') }] }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(output), { status: 200 })))
    const view = render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'test-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    const source = new File(['original'], 'source.png', { type: 'image/png' })
    await user.upload(view.container.querySelector('input[accept="image/png,image/jpeg,image/webp"]:not([multiple])')!, source)
    await user.type(screen.getByLabelText(/^prompt$/i), 'Change the lamp')
    await user.click(screen.getByRole('button', { name: /apply edit/i }))
    const compare = await screen.findByRole('button', { name: /compare before and after/i })
    expect(screen.getByTestId('canvas-image-size')).toHaveTextContent('12')
    await user.click(compare)
    expect(screen.getByRole('img', { name: 'Before edit' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'After edit' })).toBeInTheDocument()
    editorState.dirty = true
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    await user.click(screen.getByRole('button', { name: /revert edit/i }))
    expect(screen.getByTestId('canvas-image-size')).toHaveTextContent('12')
    await user.click(screen.getByRole('button', { name: /revert edit/i }))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('canvas-image-size')).toHaveTextContent(String(source.size))
    expect(screen.queryByRole('button', { name: /compare before and after/i })).not.toBeInTheDocument()
    await openLibrary(user)
    expect(screen.getByRole('button', { name: 'Open history image: Change the lamp' })).toBeInTheDocument()
  })

  it('reverts only the most recent successful edit and keeps it available after a failed request', async () => {
    const user = userEvent.setup()
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ b64_json: btoa('first-result') }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ b64_json: btoa('second-result-longer') }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Request failed' } }), { status: 400 }))
    vi.stubGlobal('fetch', fetcher)
    const view = render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'test-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    const source = new File(['source'], 'source.png', { type: 'image/png' })
    await user.upload(view.container.querySelector('input[accept="image/png,image/jpeg,image/webp"]:not([multiple])')!, source)
    await user.type(screen.getByLabelText(/^prompt$/i), 'First edit')
    await user.click(screen.getByRole('button', { name: /apply edit/i }))
    await openLibrary(user)
    await screen.findByRole('button', { name: 'Open history image: First edit' })
    await openEditor(user)
    await waitFor(() => expect(screen.getByRole('button', { name: /apply edit/i })).toBeEnabled())
    await user.clear(screen.getByLabelText(/^prompt$/i))
    await user.type(screen.getByLabelText(/^prompt$/i), 'Second edit')
    await user.click(screen.getByRole('button', { name: /apply edit/i }))
    await openLibrary(user)
    await screen.findByRole('button', { name: 'Open history image: Second edit' })
    await openEditor(user)
    await waitFor(() => expect(screen.getByRole('button', { name: /apply edit/i })).toBeEnabled())
    expect(screen.getByTestId('canvas-image-size')).toHaveTextContent('20')
    await user.click(screen.getByRole('button', { name: /apply edit/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Request failed')
    await user.click(screen.getByRole('button', { name: /revert edit/i }))
    expect(screen.getByTestId('canvas-image-size')).toHaveTextContent('12')
    await openLibrary(user)
    expect(screen.getByRole('button', { name: 'Open history image: First edit' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Open history image: Second edit' })).toBeInTheDocument()
  })

  it('keeps comparison for sibling results but clears it after opening an unrelated image', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: btoa('first') }, { b64_json: btoa('second') }],
    }), { status: 200 })))
    const view = render(<App />)
    await user.click(screen.getByRole('button', { name: /api keys/i }))
    await user.type(screen.getByLabelText(/openai api key/i), 'test-key')
    await user.click(screen.getByRole('button', { name: /save keys/i }))
    const input = view.container.querySelector<HTMLInputElement>('input[accept="image/png,image/jpeg,image/webp"]:not([multiple])')!
    await user.upload(input, new File(['original'], 'source.png', { type: 'image/png' }))
    await user.type(screen.getByLabelText(/^prompt$/i), 'Two edits')
    await user.clear(screen.getByLabelText(/^images$/i))
    await user.type(screen.getByLabelText(/^images$/i), '2')
    await user.click(screen.getByRole('button', { name: /apply edit/i }))
    await openLibrary(user)
    const results = await screen.findAllByRole('button', { name: 'Open history image: Two edits' })
    expect(results).toHaveLength(2)
    await user.click(results[1])
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Recent creations' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /compare before and after/i })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'New workspace' }))
    await openLibrary(user)
    await user.click(screen.getAllByRole('button', { name: 'Open history image: Two edits' })[0])
    await user.click(screen.getByRole('button', { name: /compare before and after/i }))
    expect(screen.getByRole('img', { name: 'Before edit' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: /revert edit/i }))
    expect(within(screen.getByRole('main', { name: 'Canvas' })).getByTestId('canvas-image-size')).toHaveTextContent('8')
    await user.click(screen.getAllByRole('tab', { name: 'Two edits' })[1])
    expect(screen.getByRole('button', { name: /compare before and after/i })).toBeEnabled()
    const activeInput = Array.from(view.container.querySelectorAll<HTMLInputElement>('input[accept="image/png,image/jpeg,image/webp"]:not([multiple])'))
      .find(element => !element.closest('[hidden]'))
    expect(activeInput).toBeDefined()
    await user.upload(activeInput!, new File(['unrelated'], 'other.png', { type: 'image/png' }))
    expect(screen.queryByRole('button', { name: /compare before and after/i })).not.toBeInTheDocument()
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
    await openLibrary(user)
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
    expect(await screen.findByRole('alert')).toHaveTextContent(/not saved/i)
    await openLibrary(user)
    expect(await screen.findAllByRole('button', { name: 'Open history image: Two saved outputs' })).toHaveLength(2)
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
