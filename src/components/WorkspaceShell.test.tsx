import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import WorkspaceShell from './WorkspaceShell'

describe('WorkspaceShell', () => {
  it('renders each supplied slot in its corresponding landmark', () => {
    render(
      <WorkspaceShell
        view="editor"
        library={<p>Recent images</p>}
        actions={<button>Save project</button>}
        tools={<button>Brush tool</button>}
        canvas={<p>Image workspace</p>}
        inspector={<label>Prompt<input /></label>}
        status={<span>Ready to create</span>}
      />,
    )

    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Save project' })).toBeTruthy()
    expect(within(screen.getByRole('navigation', { name: 'Tools' })).getByRole('button', { name: 'Brush tool' })).toBeTruthy()
    expect(within(screen.getByRole('main')).getByText('Image workspace')).toBeTruthy()
    expect(within(screen.getByRole('complementary', { name: 'Inspector' })).getByRole('textbox', { name: 'Prompt' })).toBeTruthy()
    expect(within(screen.getByRole('contentinfo')).getByText('Ready to create')).toBeTruthy()
  })
})
