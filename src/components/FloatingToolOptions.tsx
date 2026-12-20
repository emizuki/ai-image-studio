import { useCallback, useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent, ReactNode, RefObject } from 'react'
import { ChevronDown, ChevronUp, GripHorizontal } from 'lucide-react'
import '../styles/floating-tool-options.css'

export type ToolPalettePosition = { x: number; y: number }

interface FloatingToolOptionsProps {
  title: string
  active: boolean
  anchorRef: RefObject<HTMLElement | null>
  position: ToolPalettePosition | null
  onPositionChange: (position: ToolPalettePosition) => void
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  actions?: ReactNode
  children: ReactNode
}

export default function FloatingToolOptions({ title, active, anchorRef, position, onPositionChange, collapsed, onCollapsedChange, actions, children }: FloatingToolOptionsProps) {
  const panelRef = useRef<HTMLElement>(null)
  const dragRef = useRef<{ pointerId: number; x: number; y: number; origin: ToolPalettePosition } | null>(null)
  const currentPosition = useRef(position)

  useLayoutEffect(() => {
    currentPosition.current = position
  }, [position])

  const clamp = useCallback((next: ToolPalettePosition): ToolPalettePosition => {
    const panel = panelRef.current
    if (!panel) return next
    const viewport = window.visualViewport
    const left = viewport?.offsetLeft ?? 0
    const top = viewport?.offsetTop ?? 0
    const width = viewport?.width ?? window.innerWidth
    const height = viewport?.height ?? window.innerHeight
    const rect = panel.getBoundingClientRect()
    const anchor = anchorRef.current?.getBoundingClientRect()
    const minX = Math.max(left, anchor?.left ?? left)
    const minY = Math.max(top, anchor?.top ?? top)
    const bottom = Math.min(top + height, anchor?.bottom ?? top + height)
    return {
      x: Math.max(minX, Math.min(next.x, left + width - rect.width)),
      y: Math.max(minY, Math.min(next.y, bottom - rect.height)),
    }
  }, [anchorRef])

  const move = useCallback((next: ToolPalettePosition) => {
    const bounded = clamp(next)
    const current = currentPosition.current
    if (!current || bounded.x !== current.x || bounded.y !== current.y) {
      currentPosition.current = bounded
      onPositionChange(bounded)
    }
  }, [clamp, onPositionChange])

  useLayoutEffect(() => {
    if (!active) {
      dragRef.current = null
      return
    }
    const panel = panelRef.current
    if (!panel) return

    const update = () => {
      const anchor = anchorRef.current?.getBoundingClientRect()
      move(currentPosition.current ?? { x: (anchor?.left ?? 0) + 12, y: (anchor?.top ?? 0) + 12 })
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(panel)
    if (anchorRef.current) observer?.observe(anchorRef.current)
    window.addEventListener('resize', update)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
    }
  }, [active, anchorRef, move, collapsed])

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!active || !event.isPrimary || event.button !== 0) return
    const origin = currentPosition.current
    if (!origin) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin }
  }

  function drag(event: PointerEvent<HTMLButtonElement>) {
    const start = dragRef.current
    if (!start || start.pointerId !== event.pointerId) return
    move({ x: start.origin.x + event.clientX - start.x, y: start.origin.y + event.clientY - start.y })
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null
  }

  function moveWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    const direction: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    }
    const delta = direction[event.key]
    const current = currentPosition.current
    if (!delta || !current) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 10 : 1
    move({ x: current.x + delta[0] * step, y: current.y + delta[1] * step })
  }

  return <section ref={panelRef} className="floating-tool-options" role="region" aria-label={`${title} options`} hidden={!active} style={{ left: position?.x ?? 0, top: position?.y ?? 0, visibility: position ? undefined : 'hidden' }}>
    <div className="floating-tool-options__header">
      <button className="floating-tool-options__handle" type="button" aria-label="Move tool options" title="Move tool options (arrow keys to move)" onPointerDown={startDrag} onPointerMove={drag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} onKeyDown={moveWithKeyboard}><GripHorizontal size={18} aria-hidden="true" /></button>
      <span className="floating-tool-options__title">{title}</span>
      {!collapsed && actions}
      <button className="floating-tool-options__toggle" type="button" aria-label={collapsed ? 'Expand tool options' : 'Collapse tool options'} aria-expanded={!collapsed} onClick={() => onCollapsedChange(!collapsed)}>{collapsed ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}</button>
    </div>
    <div className="floating-tool-options__content" hidden={collapsed}>{children}</div>
  </section>
}
