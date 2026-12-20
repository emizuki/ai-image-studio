import { useId, useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import type { CropRect } from '../types'
import '../styles/crop.css'

export type CropRatio = number | 'original' | 'swapped-original' | null

interface CropControlsProps {
  rect: CropRect | null
  disabled: boolean
  onRatioChange: (ratio: CropRatio, valid: boolean) => void
  onApply: () => void
  onCancel: () => void
}

type RatioPreset = 'free' | 'original' | '1:1' | '4:5' | '5:7' | '2:3' | '16:9' | 'custom'

const presetRatios: Record<Exclude<RatioPreset, 'free' | 'original' | 'custom'>, number> = {
  '1:1': 1,
  '4:5': 4 / 5,
  '5:7': 5 / 7,
  '2:3': 2 / 3,
  '16:9': 16 / 9,
}

function customRatio(width: string, height: string): number | null {
  const w = Number(width)
  const h = Number(height)
  const ratio = w / h
  return width.trim() && height.trim() && w > 0 && h > 0 && Number.isFinite(ratio) && ratio > 0 ? ratio : null
}

export default function CropControls({ rect, disabled, onRatioChange, onApply, onCancel }: CropControlsProps) {
  const ratioId = useId()
  const [preset, setPreset] = useState<RatioPreset>('free')
  const [swapped, setSwapped] = useState(false)
  const [width, setWidth] = useState('1')
  const [height, setHeight] = useState('1')
  const ratio = customRatio(width, height)
  const valid = preset !== 'custom' || ratio !== null

  function selectPreset(next: RatioPreset) {
    setPreset(next)
    setSwapped(false)
    if (next === 'free') onRatioChange(null, true)
    else if (next === 'custom') onRatioChange(ratio, ratio !== null)
    else onRatioChange(next === 'original' ? 'original' : presetRatios[next], true)
  }

  function updateCustom(nextWidth: string, nextHeight: string) {
    setWidth(nextWidth)
    setHeight(nextHeight)
    const nextRatio = customRatio(nextWidth, nextHeight)
    onRatioChange(nextRatio, nextRatio !== null)
  }

  function swapOrientation() {
    if (preset === 'custom') {
      updateCustom(height, width)
    } else if (preset !== 'free') {
      if (preset === 'original') onRatioChange(swapped ? 'original' : 'swapped-original', true)
      else onRatioChange(swapped ? presetRatios[preset] : 1 / presetRatios[preset], true)
      setSwapped(!swapped)
    }
  }

  return <div className="crop-controls" role="group" aria-label="Crop controls">
    <label className="crop-control-label" htmlFor={ratioId}>Ratio</label>
    <select id={ratioId} className="studio-select crop-ratio-select" aria-label="Crop ratio" value={preset} disabled={disabled} onChange={(event) => selectPreset(event.target.value as RatioPreset)}>
      <option value="free">Free</option>
      <option value="original">{preset === 'original' && swapped ? 'Original (swapped)' : 'Original'}</option>
      <option value="1:1">1:1</option>
      <option value="4:5">{preset === '4:5' && swapped ? '5:4' : '4:5'}</option>
      <option value="5:7">{preset === '5:7' && swapped ? '7:5' : '5:7'}</option>
      <option value="2:3">{preset === '2:3' && swapped ? '3:2' : '2:3'}</option>
      <option value="16:9">{preset === '16:9' && swapped ? '9:16' : '16:9'}</option>
      <option value="custom">Custom</option>
    </select>
    {preset === 'custom' && <div className="crop-custom-ratio">
      <input className="studio-input crop-ratio-input" type="number" min="0" step="any" aria-label="Crop ratio width" aria-invalid={!valid} value={width} disabled={disabled} onChange={(event) => updateCustom(event.target.value, height)} />
      <span aria-hidden="true">:</span>
      <input className="studio-input crop-ratio-input" type="number" min="0" step="any" aria-label="Crop ratio height" aria-invalid={!valid} value={height} disabled={disabled} onChange={(event) => updateCustom(width, event.target.value)} />
    </div>}
    <button className="studio-icon-button crop-swap" type="button" aria-label="Swap orientation" title="Swap orientation" disabled={disabled || preset === 'free'} onClick={swapOrientation}><ArrowLeftRight size={16} /></button>
    <span className="crop-dimensions" aria-live="polite">{rect ? `${rect.width} × ${rect.height} px` : 'No selection'}</span>
    <button className="studio-button studio-button--primary crop-action" type="button" disabled={disabled || !valid || !rect} onClick={onApply}>Apply crop</button>
    <button className="studio-button crop-action" type="button" disabled={disabled} onClick={onCancel}>Cancel crop</button>
  </div>
}
