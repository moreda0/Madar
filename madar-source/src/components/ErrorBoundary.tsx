import { Component, type ReactNode } from 'react'

/** One broken screen shows this instead of a white page. The data is safe on the device */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) { console.error(error) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="login-wrap">
        <div className="login-card card stack" style={{ gap: 14 }} role="alert">
          <h1 style={{ fontSize: 22 }}>حصلت مشكلة في الصفحة دي</h1>
          <p className="soft" style={{ margin: 0 }}>بياناتك محفوظة. افتح مدار تاني، ولو اتكررت ابعت السطر ده للي بيدعم مدار:</p>
          <code dir="ltr" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{String(this.state.error.message).slice(0, 300)}</code>
          <button className="btn primary" onClick={() => { location.hash = '#/'; location.reload() }}>افتح مدار تاني</button>
        </div>
      </div>
    )
  }
}
