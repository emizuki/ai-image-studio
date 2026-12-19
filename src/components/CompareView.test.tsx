import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import CompareView from './CompareView'

it('shows before and after and moves the comparison boundary with the slider', () => {
  render(<CompareView before={new Blob(['before'], { type: 'image/png' })} after={new Blob(['after'], { type: 'image/png' })} />)
  const before = screen.getByRole('img', { name: 'Before edit' })
  expect(screen.getByRole('img', { name: 'After edit' })).toBeInTheDocument()
  expect(before).toHaveStyle({ clipPath: 'inset(0 50% 0 0)' })
  fireEvent.change(screen.getByRole('slider', { name: 'Before and after position' }), { target: { value: '25' } })
  expect(before).toHaveStyle({ clipPath: 'inset(0 75% 0 0)' })
})
