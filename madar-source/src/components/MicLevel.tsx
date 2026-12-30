import { useEffect, useMemo, useState } from 'react'
import { watchLevel } from '../lib/audio'

/** While recording: a bar that moves with the voice, and a word when nothing has been heard for a while */
export function MicLevel({ stream }: { stream: MediaStream }) {
  const [level, setLevel] = useState(0)
  const [quiet, setQuiet] = useState<'' | 'faint' | 'dead'>('')
  useEffect(() => {
    let since = Date.now(), most = 0
    try {
      return watchLevel(stream, (v) => {
        setLevel(v)
        most = Math.max(most, v)
        if (v > 0.004) { since = Date.now(); most = 0; setQuiet('') }
        else if (Date.now() - since > 12_000) setQuiet(most < 0.0002 ? 'dead' : 'faint')
      })
    } catch { return }
  }, [stream])
  const share = Math.min(1, Math.max(0, Math.log10(Math.max(level, 1e-4) / 0.0005) / 2.3))
  return (
    <div className="stack" style={{ gap: 6, width: '100%', maxWidth: 260, alignItems: 'center' }}>
      <div aria-hidden style={{ width: '100%', height: 6, borderRadius: 3, background: 'var(--line, #0002)', overflow: 'hidden' }}>
        <div style={{ width: `${Math.round(share * 100)}%`, height: '100%', background: 'var(--cyan-2)', transition: 'width .2s' }} />
      </div>
      {quiet && <div role="status" style={{ fontSize: 13, textAlign: 'center' }}>{quiet === 'dead' ? 'المايك مش لاقط أي صوت. اتأكد إنه مش مقفول، وإن المتصفح مختار المايك الصح.' : 'مش سامع كلام واضح. لو حد بيتكلم، قرّب المايك منه أو علّي الصوت.'}</div>}
    </div>
  )
}

/** The recording so far, to hear whether the voices are clear. It plays from this device */
export function Playback({ files }: { files: File[] }) {
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls])
  return <>{urls.map((u, i) => <audio key={u} controls preload="metadata" src={u} style={{ width: '100%' }} aria-label={urls.length > 1 ? `التسجيل، جزء ${i + 1}` : 'التسجيل'} />)}</>
}
