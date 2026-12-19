import { useEffect, useRef, useState } from 'react'

interface CompareViewProps {
  before: Blob
  after: Blob
}

export default function CompareView({ before, after }: CompareViewProps) {
  const beforeImage = useRef<HTMLImageElement>(null)
  const afterImage = useRef<HTMLImageElement>(null)
  const [position, setPosition] = useState(50)

  useEffect(() => {
    const beforeUrl = URL.createObjectURL(before)
    const afterUrl = URL.createObjectURL(after)
    if (beforeImage.current) beforeImage.current.src = beforeUrl
    if (afterImage.current) afterImage.current.src = afterUrl
    return () => { URL.revokeObjectURL(beforeUrl); URL.revokeObjectURL(afterUrl) }
  }, [before, after])

  return <div className="compare-view" role="region" aria-label="Before and after comparison">
    <img ref={afterImage} className="compare-image" alt="After edit" />
    <img ref={beforeImage} className="compare-image" alt="Before edit" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }} />
    <span className="compare-label compare-label-before">BEFORE</span>
    <span className="compare-label compare-label-after">AFTER</span>
    <span className="compare-divider" aria-hidden="true" style={{ left: `${position}%` }}><span>↔</span></span>
    <input className="compare-range" type="range" min="0" max="100" value={position} aria-label="Before and after position" aria-valuetext={`${position}% before`} onChange={event => setPosition(Number(event.target.value))} />
  </div>
}
