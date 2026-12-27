import { useStore, useUI } from '../lib/store'
import { roleIn, useCompanyMap, useUserMap } from '../lib/access'
import { pendingPosts, receiptOf } from '../lib/receipts'
import { fmtDay, fmtTime } from '../lib/utils'
import { CompanyTag, Overlay } from './ui'
import { Icon } from './Icon'

/** On top of every page until the person confirms, one announcement at a time */
export function PostBanner() {
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const posts = useStore((s) => s.posts)
  const receipts = useStore((s) => s.receipts)
  const openPost = useUI((s) => s.openPost)
  const users = useUserMap()
  const waiting = pendingPosts({ memberships, posts, receipts }, me)
  if (!waiting.length) return null
  const p = waiting[0]
  return (
    <button className="card glow row post-banner" onClick={() => openPost(p.id)}>
      <Icon name="megaphone" size={24} style={{ color: 'var(--cyan-2)' }} />
      <span className="body">
        <b>{p.title}</b>
        <span className="soft">إعلان من {users[p.authorId]?.name ?? 'المدير'}{waiting.length > 1 ? `، وفيه ${waiting.length - 1} غيره` : ''}</span>
      </span>
      <span className="btn primary sm">اقرا وأكّد</span>
    </button>
  )
}

/** One announcement, with the "قريت" button for whoever it was sent to */
export function PostReader() {
  const id = useUI((s) => s.openPostId)
  const close = () => useUI.getState().openPost(null)
  const me = useStore((s) => s.currentUserId)!
  const post = useStore((s) => s.posts.find((p) => p.id === id))
  const mine = useStore((s) => !!post && post.toIds.includes(me) && !!roleIn(s.memberships, me, post.companyId))
  const done = useStore((s) => (post ? receiptOf(s.receipts, post.id, me) : undefined))
  const confirmPost = useStore((s) => s.confirmPost)
  const toast = useUI((s) => s.toast)
  const companies = useCompanyMap()
  const users = useUserMap()
  if (!post) return null
  return (
    <Overlay onClose={close} label={post.title}>
      <div className="stack" style={{ gap: 16 }}>
        <div className="row">
          <CompanyTag company={companies[post.companyId]} />
          <span className="spacer" />
          <button className="btn ghost icon" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        </div>
        <div>
          <h2 style={{ fontSize: 22, lineHeight: 1.4 }}>{post.title}</h2>
          <div className="muted" style={{ fontSize: 13 }}>{users[post.authorId]?.name} · {fmtDay(post.at)} · <span className="num">{fmtTime(post.at)}</span></div>
        </div>
        {post.body && <p className="post-body">{post.body}</p>}
        {mine && (done ? (
          <div className="row" style={{ color: 'var(--green-2)', fontSize: 14 }}>
            <Icon name="check" size={18} /><span>أكّدت إنك قريته · {fmtDay(done.at)} · <span className="num">{fmtTime(done.at)}</span></span>
          </div>
        ) : (
          <div className="stack">
            <button className="btn primary" onClick={() => { confirmPost(post.id, me); close(); toast({ title: 'اتسجل إنك قريت الإعلان', body: post.title, tone: 'ok' }) }}>
              <Icon name="check" size={18} /> قريت
            </button>
            <small className="soft">اسمك ووقت التأكيد بيظهروا للمدير العام.</small>
          </div>
        ))}
      </div>
    </Overlay>
  )
}
