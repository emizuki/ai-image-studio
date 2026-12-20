export type Provider = 'openai' | 'gemini'
export type ImageMode = 'generate' | 'edit'
export type OutputFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'svg'
export type EditorTool = 'hand' | 'mask' | 'markup' | 'eraser' | 'zoom' | 'crop'
export type CropRect = { x: number; y: number; width: number; height: number }
export type EditorImageChange = 'crop' | 'undo-crop'

export interface ImageOptions {
  size: string
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  count: number
  outputFormat: OutputFormat
  background: 'auto' | 'opaque' | 'transparent'
  moderation: 'auto' | 'low'
  compression: number
  complexity: 'low' | 'medium' | 'high'
  frameCount: number
  frameDurationMs: number
  svgModel: string
  svgReasoningEffort: string
  stream: boolean
  partialImages: number
  aspectRatio: string
  imageSize: '1K' | '2K' | '4K' | '8K'
}

export interface ImageRequest {
  apiKey: string
  model: string
  prompt: string
  mode: ImageMode
  options: ImageOptions
  /** The source image comes first in edit mode; later images are references. */
  images: Blob[]
  /** Provider-specific mask, exported by the editor. */
  mask?: Blob
  /** Transparent PNG annotations for OpenAI. */
  markup?: Blob
  /** Source composited with the markup overlay for Gemini. */
  markedImage?: Blob
  signal?: AbortSignal
  onPartial?: (image: Blob) => void
}

export interface GeneratedImage {
  blob: Blob
  revisedPrompt?: string
}

export interface ImageResponse {
  images: GeneratedImage[]
  /** Raw usage is retained for accurate display without inventing prices. */
  usage?: unknown
}

export interface HistoryItem {
  id: string
  createdAt: number
  provider: Provider
  model: string
  mode: ImageMode
  prompt: string
  image: Blob
  options: ImageOptions
  usage?: unknown
  estimatedCostUsd?: number
}

export type NewHistoryItem = Omit<HistoryItem, 'id' | 'createdAt'>

export interface EditorLayers {
  source: Blob
  mask?: Blob
  markup?: Blob
  markedImage?: Blob
}

export interface EditorHandle {
  exportLayers: (provider: Provider) => Promise<EditorLayers | null>
  hasEdits: () => boolean
  undo: () => void
  clear: () => void
  fit: () => void
  applyCrop: () => Promise<boolean>
}

export interface EditorProps {
  image: Blob | null
  tool: EditorTool
  brushSize: number
  zoom: number
  cropRatio: number | null
  onZoomChange: (zoom: number) => void
  onImageChange: (image: Blob, change: EditorImageChange) => void
  onCropRectChange: (rect: CropRect | null) => void
  onDirtyChange?: (dirty: boolean) => void
  onImageInfo?: (info: { width: number; height: number } | null) => void
  onDropImage?: (file: File) => void
}
