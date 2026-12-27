import { useMemo, useState } from 'react'
import { ask, useStore, useUI } from '../lib/store'
import { roleIn, seesAll, taskGroups, useCompanyMap, useMyCompanies, useUserMap } from '../lib/access'
import { postStatus, receiptOf } from '../lib/receipts'
import type { ID, Post } from '../lib/types'
import { fmtShortDate, fmtTime, isToday, peopleCount } from '../lib/utils'
import { Avatar, CompanyTag, Empty, Overlay } from '../components/ui'
import { Icon } from '../components/Icon'

const when = (at: string) => (isToday(at) ? fmtTime(at) : `${fmtShortDate(at)} · ${fmtTime(at)}`)

export function Announcements() {
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const posts = useStore((s) => s.posts)
  const filter = useUI((s) => s.companyFilter)
  const [writing, setWriting] = useState(false)
  const companies = useMyCompanies()
  const canSend = companies.some((c) => roleIn(memberships, me, c.id) === 'admin')
  const list = posts
    .filter((p) => (filter === 'all' || p.companyId === filter) && (seesAll(roleIn(memberships, me, p.companyId)) || (p.toIds.includes(me) && roleIn(memberships, me, p.companyId))))
    .sort((a, b) => b.at.localeCompare(a.at))

  return (
    <div className="stack" style={{ gap: 14, maxWidth: 820 }}>
      {canSend && <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => setWriting(true)}><Icon name="plus" size={18} /> إعلان جديد</button>}
      {list.map((p) => <PostCard key={p.id} post={p} />)}
      {!list.length && <div className="card"><Empty icon="megaphone" title="مفيش إعلانات لسه" /></div>}
      {writing && <NewPost onClose={() => setWriting(false)} />}
    </div>
  )
}

function PostCard({ post }: { post: Post }) {
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const receipts = useStore((s) => s.receipts)
  const remindPost = useStore((s) => s.remindPost)
  const removePost = useStore((s) => s.removePost)
  const { openPost, toast } = useUI.getState()
  const companies = useCompanyMap()
  const users = useUserMap()
  const [open, setOpen] = useState(false)
  const role = roleIn(memberships, me, post.companyId)
  const { read, waiting } = postStatus({ memberships, receipts }, post)
  const total = read.length + waiting.length
  const mine = post.toIds.includes(me)
  const confirmed = receiptOf(receipts, post.id, me)

  return (
    <article className="card stack" style={{ gap: 12 }}>
      <div className="row wrap">
        <CompanyTag company={companies[post.companyId]} />
        <span className="muted" style={{ fontSize: 13 }}>{users[post.authorId]?.name} · <span className="num">{when(post.at)}</span></span>
        <span className="spacer" />
        {mine && (confirmed
          ? <span className="row" style={{ gap: 6, fontSize: 13, color: 'var(--green-2)' }}><Icon name="check" size={16} /> قريته</span>
          : <button className="btn primary sm" onClick={() => openPost(post.id)}>اقرا وأكّد</button>)}
      </div>
      <button className="post-open" onClick={() => openPost(post.id)}>
        <h3>{post.title}</h3>
        {post.body && <span className="soft post-short">{post.body}</span>}
      </button>
      {seesAll(role) && (
        <>
          <div className="progress" role="img" aria-label={`أكّد ${read.length} من ${total}`}><i style={{ width: `${total ? (read.length / total) * 100 : 0}%` }} /></div>
          <div className="row wrap">
            <span style={{ fontSize: 14 }}>أكّد <b className="num">{read.length}</b> من <b className="num">{total}</b></span>
            {post.remindedAt && waiting.length > 0 && <span className="muted" style={{ fontSize: 13 }}>آخر تذكير <span className="num">{when(post.remindedAt)}</span></span>}
            <span className="spacer" />
            <button className="btn ghost sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'اخفي الأسماء' : 'مين أكّد ومين لسه'}</button>
            {role === 'admin' && waiting.length > 0 && (
              <button className="btn sm" onClick={() => toast({ title: `اتبعت تذكير لـ ${peopleCount(remindPost(post.id))}`, body: post.title, tone: 'ok' })}>
                <Icon name="bell" size={16} /> فكّر اللي لسه
              </button>
            )}
            {role === 'admin' && (
              <button className="btn ghost icon sm" aria-label={`امسح ${post.title}`} onClick={async () => { if (await ask('نمسح الإعلان ده من عند الكل، ومعاه مين أكّد إنه قراه؟')) removePost(post.id) }}>
                <Icon name="trash" size={16} />
              </button>
            )}
          </div>
          {open && (
            <div className="grid grid-2" style={{ gap: 14 }}>
              <People title="لسه" tone="var(--rose)" list={waiting.map((userId) => ({ userId }))} />
              <People title="أكّدوا" tone="var(--green-2)" list={read} />
            </div>
          )}
        </>
      )}
    </article>
  )
}

function People({ title, tone, list }: { title: string; tone: string; list: { userId: ID; at?: string }[] }) {
  const users = useUserMap()
  return (
    <div className="stack" style={{ gap: 8 }}>
      <b style={{ color: tone, fontSize: 14 }}>{title} <span className="num">{list.length}</span></b>
      {list.map((x) => (
        <div key={x.userId} className="row" style={{ gap: 8, fontSize: 14 }}>
          <Avatar user={users[x.userId]} size="sm" />
          <span style={{ flex: 1 }}>{users[x.userId]?.name}</span>
          {x.at && <span className="muted num" style={{ fontSize: 12 }}>{when(x.at)}</span>}
        </div>
      ))}
    </div>
  )
}

function NewPost({ onClose }: { onClose: () => void }) {
  const me = useStore((s) => s.currentUserId)!
  const users = useStore((s) => s.users)
  const units = useStore((s) => s.units)
  const memberships = useStore((s) => s.memberships)
  const addPost = useStore((s) => s.addPost)
  const filter = useUI((s) => s.companyFilter)
  const toast = useUI((s) => s.toast)
  const companies = useMyCompanies().filter((c) => roleIn(memberships, me, c.id) === 'admin')
  const [companyId, setCompanyId] = useState(companies.find((c) => c.id === filter)?.id ?? companies[0].id)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  /** null = the whole company */
  const [picked, setPicked] = useState<ID[] | null>(null)
  const people = useMemo(() => users.filter((u) => u.id !== me && roleIn(memberships, u.id, companyId)), [users, memberships, me, companyId])
  const groups = useMemo(() => taskGroups({ users, units, memberships }, me, companyId).filter((g) => g.id !== 'all'), [users, units, memberships, me, companyId])
  const to = picked ?? people.map((u) => u.id)
  const ready = !!title.trim() && to.length > 0

  return (
    <Overlay onClose={onClose} label="إعلان جديد">
      <form className="stack" style={{ gap: 14 }} onSubmit={(e) => {
        e.preventDefault()
        if (!ready) return
        addPost({ companyId, title: title.trim(), body: body.trim(), toIds: to }, me)
        toast({ title: `اتبعت الإعلان لـ ${peopleCount(to.length)}`, body: title.trim(), tone: 'ok' })
        onClose()
      }}>
        <div className="row">
          <h2>إعلان جديد</h2>
          <span className="spacer" />
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="إغلاق"><Icon name="close" /></button>
        </div>
        {companies.length > 1 && (
          <label className="field">
            <span>الشركة</span>
            <select className="select" value={companyId} onChange={(e) => { setCompanyId(e.target.value); setPicked(null) }}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <label className="field">
          <span>العنوان</span>
          <input className="input" autoFocus required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً: مواعيد الشغل الأسبوع الجاي" />
        </label>
        <label className="field">
          <span>الإعلان</span>
          <textarea className="textarea" style={{ minHeight: 140 }} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="اكتب التفاصيل هنا" />
        </label>
        <div className="field group-pick" role="group" aria-label="الإعلان لمين">
          <span>لمين</span>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className={`chip ${picked ? '' : 'on'}`} aria-pressed={!picked} onClick={() => setPicked(null)}>كل الشركة <span className="num">{people.length}</span></button>
            <button type="button" className={`chip ${picked ? 'on' : ''}`} aria-pressed={!!picked} onClick={() => setPicked(picked ?? [])}>ناس معينة</button>
            {picked && groups.map((g) => {
              const on = g.ids.every((id) => picked.includes(id))
              return (
                <button key={g.id} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on}
                  onClick={() => setPicked(on ? picked.filter((id) => !g.ids.includes(id)) : [...new Set([...picked, ...g.ids])])}>
                  {g.name} <span className="num">{g.ids.length}</span>
                </button>
              )
            })}
          </div>
          {picked && (
            <div className="group-people">
              {people.map((u) => (
                <label key={u.id}>
                  <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((id) => id !== u.id))} />
                  {u.name}
                </label>
              ))}
            </div>
          )}
          <small className="soft">الإعلان بيفضل فوق كل صفحة عند كل واحد لحد ما يدوس "قريت". بعد ما يتبعت مينفعش يتعدّل.</small>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>إلغاء</button>
          <button className="btn primary" disabled={!ready}><Icon name="send" size={18} /> {to.length ? `ابعت لـ ${peopleCount(to.length)}` : 'اختار لمين'}</button>
        </div>
      </form>
    </Overlay>
  )
}
