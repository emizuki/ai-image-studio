import { useEffect, useRef, useState } from 'react'
import { KeyRound, X } from 'lucide-react'
import type { ApiKeys } from '../keys'

interface KeyDialogProps {
  initialKeys: ApiKeys
  onClose: () => void
  onSave: (keys: ApiKeys) => void
}

export default function KeyDialog({ initialKeys, onClose, onSave }: KeyDialogProps) {
  const [draft, setDraft] = useState(initialKeys)
  const [error, setError] = useState('')
  const firstInput = useRef<HTMLInputElement>(null)
  useEffect(() => { firstInput.current?.focus() }, [])

  function save(keys: ApiKeys) {
    try { onSave(keys); onClose() }
    catch { setError('The browser could not save your keys. Check that site storage is available.') }
  }

  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="key-modal" role="dialog" aria-modal="true" aria-labelledby="keys-title" onKeyDown={event => {
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab') return
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'))
      if (!items.length) return
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items[items.length - 1].focus() }
      else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); items[0].focus() }
    }}>
      <div className="modal-heading"><div className="modal-icon"><KeyRound size={17} /></div><div><span className="eyebrow">YOUR CONNECTIONS</span><h2 id="keys-title">API keys</h2></div><button type="button" className="studio-icon-button modal-close" aria-label="Close API keys" onClick={onClose}><X size={17} /></button></div>
      <p className="modal-description">Use your own keys for the official OpenAI and Google Gemini APIs. Requests go directly from your browser to the selected provider.</p>
      <label className="studio-label" htmlFor="openai-key">OpenAI API key</label>
      <input ref={firstInput} className="studio-input" id="openai-key" type="password" autoComplete="off" value={draft.openai} placeholder="sk-…" onChange={event => setDraft({ ...draft, openai: event.target.value })} />
      <label className="studio-label key-label" htmlFor="gemini-key">Gemini API key</label>
      <input className="studio-input" id="gemini-key" type="password" autoComplete="off" value={draft.gemini} placeholder="Enter your Google AI Studio key" onChange={event => setDraft({ ...draft, gemini: event.target.value })} />
      <p className="key-warning"><strong>Stored on this device, unencrypted.</strong> Other scripts or browser extensions with access to this site may be able to read these keys. Use restricted keys and spending limits.</p>
      {error && <p role="alert" className="error-message">{error}</p>}
      <div className="modal-actions"><button type="button" className="studio-button" onClick={() => save({ openai: '', gemini: '' })}>Remove keys</button><button type="button" className="studio-button studio-button--primary" onClick={() => save({ openai: draft.openai.trim(), gemini: draft.gemini.trim() })}>Save keys</button></div>
    </section>
  </div>
}
