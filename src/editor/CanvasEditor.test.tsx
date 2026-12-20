// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import CanvasEditor from './CanvasEditor'

describe('CanvasEditor', () => {
  it('passes an image dropped onto the editor to its owner', () => {
    const onDropImage = vi.fn()
    render(<CanvasEditor image={null} tool="hand" brushSize={20} zoom={1} cropRatio={null} onZoomChange={() => {}} onImageChange={() => {}} onCropRectChange={() => {}} onDropImage={onDropImage} />)
    const file = new File(['image'], 'photo.png', { type: 'image/png' })
    fireEvent.drop(screen.getByLabelText('Image editor'), { dataTransfer: { files: [file] } })
    expect(onDropImage).toHaveBeenCalledWith(file)
  })
})
