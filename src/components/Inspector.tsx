import { useRef } from 'react'
import { ChevronRight, ImagePlus, LoaderCircle, Sparkles, X } from 'lucide-react'
import { GEMINI_IMAGE_SIZES, GEMINI_MODELS, GEMINI_RATIOS } from '../providers/gemini'
import { getOpenAIFormats, OPENAI_MODELS } from '../providers/openai-options'
import type { ImageMode, ImageOptions, Provider } from '../types'

interface InspectorProps {
  provider: Provider
  model: string
  mode: ImageMode
  options: ImageOptions
  prompt: string
  references: File[]
  hasImage: boolean
  busy: boolean
  requestBusyElsewhere: boolean
  cropApplying: boolean
  cropActive: boolean
  customSize: boolean
  error: string
  notice: string
  onProvider: (provider: Provider) => void
  onModel: (model: string) => void
  onMode: (mode: ImageMode) => void
  onOptions: (options: ImageOptions) => void
  onCustomSizeChange: (custom: boolean) => void
  onPrompt: (prompt: string) => void
  onReferences: (files: File[]) => void
  onSubmit: () => void
  onCancel: () => void
}

const presets = ['auto', '1024x1024', '1536x1024', '1024x1536', '2048x2048', '2048x1152', '1152x2048', '3840x2160', '2160x3840']

export default function Inspector(props: InspectorProps) {
  const { provider, model, mode, options, prompt, references, hasImage, busy, requestBusyElsewhere, cropApplying, cropActive, customSize, error, notice } = props
  const setCustomSize = props.onCustomSizeChange
  const referenceInput = useRef<HTMLInputElement>(null)
  const set = <K extends keyof ImageOptions>(key: K, value: ImageOptions[K]) => props.onOptions({ ...options, [key]: value })
  const isCustom = customSize || !presets.includes(options.size)
  const models = provider === 'openai' ? OPENAI_MODELS : GEMINI_MODELS

  return <form className="inspector-form" onSubmit={event => { event.preventDefault(); props.onSubmit() }}>
    <fieldset disabled={busy || cropApplying} className="inspector-fields">
      <section className="inspector-section inspector-header">
        <div className="section-title-row"><h1 className="inspector-heading">AI workspace</h1></div>
        <div className="segmented mode-segment" aria-label="Image mode">
          <button type="button" className={`studio-segment ${mode === 'generate' ? 'studio-segment--active' : ''}`} aria-pressed={mode === 'generate'} onClick={() => props.onMode('generate')}>Generate</button>
          <button type="button" className={`studio-segment ${mode === 'edit' ? 'studio-segment--active' : ''}`} aria-pressed={mode === 'edit'} onClick={() => props.onMode('edit')}>Edit image</button>
        </div>
      </section>
      <section className="inspector-section prompt-section"><div className="section-title-row"><label className="section-heading" htmlFor="prompt">Prompt</label></div><textarea className="studio-textarea" id="prompt" value={prompt} onChange={event => props.onPrompt(event.target.value)} placeholder={mode === 'generate' ? 'Describe what you want to create…' : 'Describe what you want to change…'} /><p className="helper-text">Be specific about the subject, mood, light, and details.</p>
        {mode === 'edit' && <div className="reference-area"><div className="section-title-row"><span className="studio-label">Reference images</span><button type="button" className="text-button" onClick={() => referenceInput.current?.click()}><ImagePlus size={14} /> Add</button></div><input ref={referenceInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={event => { const files = Array.from(event.currentTarget.files || []); if (files.length) props.onReferences([...references, ...files]); event.currentTarget.value = '' }} />
          {!hasImage && <p className="helper-text">Open a source image on the canvas to begin editing.</p>}
          {references.map((file, index) => <div className="reference-row" key={`${file.name}-${index}`}><span title={file.name}>{file.name}</span><button type="button" className="studio-icon-button" aria-label={`Remove reference ${file.name}`} onClick={() => props.onReferences(references.filter((_, i) => i !== index))}><X size={13} /></button></div>)}
          <p className="helper-text">Use the mask brush to select an area, or markup to guide an edit. Do not combine them. Providers may also change pixels outside the mask, especially near its edges.</p>
        </div>}
      </section>
      <section className="inspector-section">
        <div className="section-title-row"><h2 className="section-heading">AI model</h2></div>
        <div className="field-grid model-fields"><div><label className="studio-label" htmlFor="provider">Provider</label><select className="studio-select" id="provider" value={provider} onChange={event => props.onProvider(event.target.value as Provider)}><option value="openai">OpenAI</option><option value="gemini">Gemini</option></select></div><div><label className="studio-label" htmlFor="model">Model</label><select className="studio-select" id="model" value={model} onChange={event => props.onModel(event.target.value)}>{models.map(item => <option key={item} value={item}>{item}</option>)}</select></div></div>
      </section>
      <section className="inspector-section"><div className="section-title-row"><h2 className="section-heading">Output</h2></div>
        {provider === 'openai' ? <><div className="field-grid"><div><label className="studio-label" htmlFor="size">Size</label><select id="size" className="studio-select" value={isCustom ? 'custom' : options.size} onChange={event => { if (event.target.value === 'custom') { setCustomSize(true); set('size', options.size === 'auto' ? '1024x1024' : options.size) } else { setCustomSize(false); set('size', event.target.value) } }}><option value="auto">Auto</option><option value="1024x1024">1K · Square</option><option value="1536x1024">1K · Landscape</option><option value="1024x1536">1K · Portrait</option><option value="2048x2048">2K · Square</option><option value="2048x1152">2K · Landscape</option><option value="1152x2048">2K · Portrait</option><option value="3840x2160">4K · Landscape</option><option value="2160x3840">4K · Portrait</option><option value="custom">Custom</option></select></div>
          <div><label className="studio-label" htmlFor="quality">Quality</label><select id="quality" className="studio-select" value={options.quality} onChange={event => set('quality', event.target.value as ImageOptions['quality'])}>{['auto', 'low', 'medium', 'high', 'xhigh', 'max'].map(item => <option key={item} value={item}>{item}</option>)}</select></div></div>
          <p className="helper-text">OpenAI supports up to 4K; 8K is not available.</p>
          {isCustom && <div className="field-gap"><label className="studio-label" htmlFor="custom-size">Custom width × height</label><input id="custom-size" className="studio-input" value={options.size} onChange={event => set('size', event.target.value)} placeholder="1536x864" /></div>}
          <div className="field-grid field-gap"><div><label className="studio-label" htmlFor="format">Format</label><select id="format" className="studio-select" value={options.outputFormat} onChange={event => set('outputFormat', event.target.value as ImageOptions['outputFormat'])}>{getOpenAIFormats(model, mode).map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}</select></div><div><label className="studio-label" htmlFor="count">Images</label><input className="studio-input" id="count" type="number" min="1" max="10" value={options.count} onChange={event => set('count', Number(event.target.value))} /></div></div></> :
          <div className="field-grid"><div><label className="studio-label" htmlFor="aspect">Aspect ratio</label><select id="aspect" className="studio-select" value={options.aspectRatio} onChange={event => set('aspectRatio', event.target.value)}>{GEMINI_RATIOS.map(ratio => <option key={ratio} value={ratio}>{ratio === 'auto' ? 'Auto' : ratio}</option>)}</select></div><div><label className="studio-label" htmlFor="image-size">Resolution</label><select id="image-size" className="studio-select" value={options.imageSize} onChange={event => set('imageSize', event.target.value as ImageOptions['imageSize'])}>{GEMINI_IMAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}</select></div></div>}
        {provider === 'gemini' && mode === 'edit' && <p className="helper-text">Hard masks require Nano Banana 3 and an opaque source image at 2K or smaller. Masked output matches the source dimensions; the resolution setting is ignored.</p>}
        {provider === 'openai' && <details className="advanced-options">
          <summary><ChevronRight size={14} aria-hidden="true" />Advanced settings</summary>
          <div className="advanced-content">
          <label className="studio-label" htmlFor="background">Background</label><select className="studio-select" id="background" value={options.background} onChange={event => set('background', event.target.value as ImageOptions['background'])}><option value="auto">Auto</option><option value="opaque">Opaque</option>{['png', 'webp'].includes(options.outputFormat) && <option value="transparent">Transparent</option>}</select>
          <label className="studio-label field-gap" htmlFor="moderation">Moderation</label><select className="studio-select" id="moderation" value={options.moderation} onChange={event => set('moderation', event.target.value as ImageOptions['moderation'])}><option value="auto">Auto</option><option value="low">Low</option></select>
          <label className="studio-label field-gap" htmlFor="complexity">Complexity</label><select className="studio-select" id="complexity" value={options.complexity} onChange={event => set('complexity', event.target.value as ImageOptions['complexity'])}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
          {['jpeg', 'webp'].includes(options.outputFormat) && <><label className="studio-label field-gap" htmlFor="compression">Compression · {options.compression}%</label><input id="compression" type="range" min="0" max="100" value={options.compression} onChange={event => set('compression', Number(event.target.value))} /></>}
          {options.outputFormat === 'gif' && <div className="field-grid field-gap"><div><label className="studio-label" htmlFor="frames">GIF frames</label><input className="studio-input" id="frames" type="number" min="2" max="16" value={options.frameCount} onChange={event => set('frameCount', Number(event.target.value))} /></div><div><label className="studio-label" htmlFor="duration">Frame ms</label><input className="studio-input" id="duration" type="number" min="20" max="2000" step="10" value={options.frameDurationMs} onChange={event => set('frameDurationMs', Number(event.target.value))} /></div></div>}
          {options.outputFormat === 'svg' && <><label className="studio-label field-gap" htmlFor="svg-model">SVG author model</label><select className="studio-select" id="svg-model" value={options.svgModel} onChange={event => set('svgModel', event.target.value)}>{['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.1-terra', 'gpt-6-luna'].map(item => <option key={item} value={item}>{item}</option>)}</select><label className="studio-label field-gap" htmlFor="svg-effort">SVG reasoning effort</label><select className="studio-select" id="svg-effort" value={options.svgReasoningEffort} onChange={event => set('svgReasoningEffort', event.target.value)}>{['low', 'medium', 'high', 'xhigh', 'max', ...(['gpt-6.1-terra', 'gpt-6-luna'].includes(options.svgModel) ? ['none'] : [])].map(item => <option key={item} value={item}>{item}</option>)}</select></>}
          {options.count === 1 && !['gif', 'svg'].includes(options.outputFormat) && <><label className="check-row field-gap"><input type="checkbox" checked={options.stream} onChange={event => set('stream', event.target.checked)} /> Stream previews</label>{options.stream && <><label className="studio-label field-gap" htmlFor="partials">Partial previews</label><input className="studio-input" id="partials" type="number" min="1" max="3" value={options.partialImages} onChange={event => set('partialImages', Number(event.target.value))} /></>}</>}
        </div></details>}
      </section>
    </fieldset>
    <div className="submit-area">
      {busy && <div className="request-progress"><span role="status"><LoaderCircle size={15} className="spin" /> Creating your image…</span><button className="text-button" type="button" onClick={props.onCancel}>Cancel</button></div>}
      {cropApplying && <div className="request-progress"><span role="status"><LoaderCircle size={15} className="spin" /> Applying crop…</span></div>}
      {error && <p role="alert" className="error-message inspector-message">{error}</p>}
      {notice && <p role="status" className="notice-message inspector-message">{notice}</p>}
      <button type="submit" className="studio-button studio-button--primary generate-button" disabled={busy || requestBusyElsewhere || cropApplying || cropActive || !prompt.trim() || (mode === 'edit' && !hasImage)}><Sparkles size={16} /> {mode === 'generate' ? 'Generate image' : 'Apply edit'} <span>↗</span></button>
      {cropActive && <p className="helper-text">Apply or cancel the crop before editing.</p>}
      {requestBusyElsewhere && <p className="helper-text">Another workspace is creating an image.</p>}
      <p className="helper-text">Uses your own API key · Provider charges may apply</p>
    </div>
  </form>
}
