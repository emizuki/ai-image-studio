import type { ReactNode } from 'react'
import '../styles/workspace.css'

export interface WorkspaceShellProps {
  actions: ReactNode
  tools: ReactNode
  canvas: ReactNode
  inspector: ReactNode
  status: ReactNode
}

export default function WorkspaceShell({ actions, tools, canvas, inspector, status }: WorkspaceShellProps) {
  return (
    <div className="workspace-shell">
      <header className="workspace-header">
        <div className="workspace-brand" aria-label="AI Image Studio">
          <span className="workspace-brand-mark" aria-hidden="true">Ai</span>
          <span className="workspace-brand-name">Image <strong>Studio</strong></span>
        </div>
        <div className="workspace-actions">{actions}</div>
      </header>
      <nav className="workspace-tools" aria-label="Tools">{tools}</nav>
      <main className="workspace-canvas" aria-label="Canvas">{canvas}</main>
      <aside className="workspace-inspector" aria-label="Inspector">{inspector}</aside>
      <footer className="workspace-status">{status}</footer>
    </div>
  )
}
