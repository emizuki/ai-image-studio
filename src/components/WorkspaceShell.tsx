import type { ReactNode } from 'react'
import '../styles/workspace.css'

export interface WorkspaceShellProps {
  view: 'editor' | 'library'
  actions: ReactNode
  tools: ReactNode
  canvas: ReactNode
  inspector: ReactNode
  library: ReactNode
  status: ReactNode
}

export default function WorkspaceShell({ view, actions, tools, canvas, inspector, library, status }: WorkspaceShellProps) {
  return (
    <div className={`workspace-shell${view === 'library' ? ' workspace-shell--library' : ''}`}>
      <header className="workspace-header">
        <div className="workspace-brand" aria-label="AI Image Studio">
          <span className="workspace-brand-mark" aria-hidden="true">Ai</span>
          <span className="workspace-brand-name">Image <strong>Studio</strong></span>
        </div>
        <div className="workspace-actions">{actions}</div>
      </header>
      <nav className="workspace-tools" aria-label="Tools" hidden={view !== 'editor'}>{tools}</nav>
      <main className="workspace-canvas" aria-label="Canvas" hidden={view !== 'editor'}>{canvas}</main>
      <aside className="workspace-inspector" aria-label="Inspector" hidden={view !== 'editor'}>{inspector}</aside>
      <main className="workspace-library" aria-label="Recent creations" hidden={view !== 'library'}>{library}</main>
      <footer className="workspace-status">{status}</footer>
    </div>
  )
}
