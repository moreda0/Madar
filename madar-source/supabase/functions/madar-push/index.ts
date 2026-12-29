// مدار: phone notifications with the app closed (Supabase Edge Function "madar-push", JWT verification OFF).
//
//  POST {"tick":true}   from the records trigger (every new notification) and Cron (every minute):
//                       creates due/overdue reminders the same way the app does, then pushes every fresh,
//                       unread notification to the devices of the person it's for.
//                       It also reminds everyone of their open tasks every 10 minutes (nag), straight to the
//                       device: nothing is saved, and on the device each one replaces the one before.
//                       When a company's working day ends, the owner gets a summary of it (daily).
// Tables and the signing key: supabase/push.sql. Safe to call any time: each notification goes to each
// device once.
import webpush from 'npm:web-push@3.6.7'
import { createClient } from 'npm:@supabase/supabase-js@2'

const env = (k: string, d = '') => Deno.env.get(k) ?? d
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
// the default pair's public half; a server with its own keys keeps it in private.settings (supabase/push.sql)
const VAPID_PUBLIC = 'BHUzRDOyP0IEV4Pmxk6xKs4U_Ln8BGw2BsXe4ZGvQ6P__T1tPUyfdg1-UITLJNwah0ldTrmfnUbzskVMhJ7zzrM'

type Rec = Record<string, any>
type NagTask = Rec
type NagStep = Rec
type NagCompany = Rec
type NagLeave = Rec
type DayTask = Rec
type DayCompany = Rec
type DayLeave = Rec
type DayMember = Rec
type DayUser = Rec

// the repeating reminder, copied word for word from src/lib/nag.ts (a test checks)
// --- nag:start
export const NAG_MS = 10 * 60e3

/** the company's own clock: minutes since midnight, its working hours and days, and today (0 = Sunday) */
export function clockOf(c: NagCompany, now: number) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: c.tz || 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(now)).map((x) => [x.type, x.value]),
  )
  const mins = (s: string | undefined, d: number) => { const m = /^(\d{1,2}):(\d{2})/.exec(s ?? ''); return m ? +m[1] * 60 + +m[2] : d }
  const start = mins(c.workStart, 540), end = mins(c.workEnd, 1020), at = +p.hour * 60 + +p.minute
  const night = end <= start
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  return { start, end, at, night, day, days: c.workDays?.length ? c.workDays : [0, 1, 2, 3, 4] }
}

/** is it a working hour of a working day there, on the company's own clock */
export function atWork(c: NagCompany, now: number): boolean {
  const { start, end, at, night, day, days } = clockOf(c, now)
  const shift = night && at < end ? (day + 6) % 7 : day // after midnight it is still yesterday's shift
  return days.includes(shift) && (night ? at >= start || at < end : at >= start && at < end)
}

/** steps with a deadline or an owner of their own, still open: whose they are, and when they are due */
export function stepDues(t: NagTask): { id: string; title: string; userId?: string; dueAt?: string }[] {
  return (t.subtasks ?? [])
    .filter((x: NagStep) => !x.done && (x.dueAt || (x.assigneeId && x.assigneeId !== t.assigneeId)))
    .map((x: NagStep) => ({ id: x.id, title: `${x.title} (${t.title})`, userId: x.assigneeId ?? t.assigneeId, dueAt: x.dueAt ?? t.dueAt }))
}

/** who to remind right now, and of which tasks: the nearest due date first */
export function nagList(d: { tasks: NagTask[]; companies: NagCompany[]; leaves: NagLeave[] }, now: number): Map<string, NagTask[]> {
  const open = new Map(d.companies.map((c) => [c.id, atWork(c, now)]))
  const off = d.leaves.filter((l) => (!l.status || l.status === 'approved') && Date.parse(l.from) <= now && now < Date.parse(l.to))
  const out = new Map<string, NagTask[]>()
  for (const t of d.tasks) {
    if (t.status !== 'todo' && t.status !== 'doing') continue
    if (!open.get(t.companyId) || now - Date.parse(t.createdAt) < NAG_MS) continue
    // the person doing it, and whoever owns an open step in it
    const work = [{ userId: t.assigneeId, task: t }, ...stepDues(t).filter((x) => x.userId !== t.assigneeId).map((x) => ({ userId: x.userId, task: { ...t, title: x.title, dueAt: x.dueAt } }))]
    for (const { userId, task } of work) {
      if (!userId || off.some((l) => (!l.companyId || l.companyId === t.companyId) && (!l.userId || l.userId === userId))) continue
      out.set(userId, [...(out.get(userId) ?? []), task])
    }
  }
  for (const list of out.values()) list.sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity) || Date.parse(a.createdAt) - Date.parse(b.createdAt))
  return out
}

export function nagText(tasks: NagTask[]): { title: string; body: string } {
  const n = tasks.length
  if (n === 1) return { title: 'مهمة لسه ما خلصتش', body: tasks[0].title }
  const count = n === 2 ? 'مهمتين' : n <= 10 ? `${n} مهام` : `${n} مهمة`
  return { title: `عندك ${count} لسه ما خلصوش`, body: tasks.slice(0, 3).map((t) => t.title).join(' · ') + (n > 3 ? ` · و${n - 3} كمان` : '') }
}
// --- nag:end

// the owner's end-of-day summary, copied word for word from src/lib/daily.ts (a test checks)
// --- daily:start
const DAY_MS = 864e5
/** a server that was down at closing time still sends it, up to this late */
const DAILY_LATE_MS = 2 * 36e5
/** too much on one person: this many open tasks, or this many late ones */
export const BUSY_OPEN = 5, BUSY_LATE = 3

/** the working day that has just ended there, and when the one before it ended. Nothing on days off and holidays */
export function dayEnded(c: DayCompany, leaves: DayLeave[], now: number): { from: number; to: number } | null {
  const k = clockOf(c, now)
  const to = Math.floor(now / 6e4) * 6e4 - ((k.at - k.end + 1440) % 1440) * 6e4
  if (now - to >= DAILY_LATE_MS) return null
  const day = clockOf(c, to).day - (k.night ? 1 : 0) // a night shift belongs to the day it started on
  const worked = (back: number) => {
    const at = to - back * DAY_MS - 6e4 // its last minute
    return k.days.includes((((day - back) % 7) + 7) % 7) &&
      !leaves.some((l) => !l.userId && (!l.companyId || l.companyId === c.id) && (!l.status || l.status === 'approved') && Date.parse(l.from) <= at && at < Date.parse(l.to))
  }
  if (!worked(0)) return null
  let back = 1
  while (back < 14 && !worked(back)) back++
  return { from: to - back * DAY_MS, to }
}

const tasksWord = (n: number) => (n === 1 ? 'مهمة واحدة' : n === 2 ? 'مهمتين' : n <= 10 ? `${n} مهام` : `${n} مهمة`)
const upTo3 = (list: string[]) => list.slice(0, 3).join('، ') + (list.length > 3 ? `، و${list.length - 3} كمان` : '')

/** the summary of one company's day, or nothing when there was no work to speak of */
export function dailyText(d: { tasks: DayTask[]; users: DayUser[]; memberships?: DayMember[] }, c: DayCompany, { from, to }: { from: number; to: number }): { title: string; body: string } | null {
  const tasks = d.tasks.filter((t) => t.companyId === c.id)
  // two words of the name, or more when someone else shares them
  const nameOf = (id?: string) => {
    const words = d.users.find((u) => u.id === id)?.name.trim().split(/\s+/)
    if (!words) return 'من غير مسؤول'
    let n = 2
    while (n < words.length && d.users.some((u) => u.id !== id && u.name.trim().split(/\s+/).slice(0, n).join(' ') === words.slice(0, n).join(' '))) n++
    return words.slice(0, n).join(' ')
  }

  // finished = handed in, however long the review takes, the same as in the score
  const done = tasks.filter((t) => {
    const at = Date.parse((t.status === 'done' || t.status === 'review' ? t.submittedAt ?? t.completedAt : undefined) ?? '')
    return at >= from && at < to
  })
  // everything handed in and not closed yet, from any day: with its reviewer, or waiting for the owner to receive it
  const pending = { review: 0, receive: 0 }
  for (const t of tasks) {
    if (t.status !== 'review' || !t.assigneeId || t.assigneeId === t.creatorId || t.peer) continue
    const people = (d.memberships ?? []).filter((m) => m.companyId === c.id)
    const reviewer = people.find((m) => m.userId === t.assigneeId)?.reviewerId
    pending[!t.reviewedAt && reviewer && reviewer !== t.assigneeId && people.some((m) => m.userId === reviewer) ? 'review' : 'receive']++
  }
  const doneBy = new Map<string, number>()
  for (const t of done) doneBy.set(nameOf(t.assigneeId), (doneBy.get(nameOf(t.assigneeId)) ?? 0) + 1)

  // open work: the tasks, and the steps that are on someone else or have a deadline of their own
  const isLate = (dueAt?: string) => !!dueAt && Date.parse(dueAt) < to
  const late: { title: string; userId?: string; dueAt: string }[] = []
  const load = new Map<string, { open: number; late: number }>()
  for (const t of tasks) {
    if (t.status !== 'todo' && t.status !== 'doing') continue
    const steps = stepDues(t)
    if (isLate(t.dueAt)) late.push({ title: t.title, userId: t.assigneeId, dueAt: t.dueAt! })
    else for (const x of steps) if (isLate(x.dueAt)) late.push({ title: x.title, userId: x.userId, dueAt: x.dueAt! })
    // one task counts once for each person with work in it
    for (const userId of new Set([t.assigneeId, ...steps.map((x) => x.userId)])) {
      if (!userId) continue
      const l = load.get(userId) ?? { open: 0, late: 0 }
      const mine = steps.filter((x) => x.userId === userId)
      l.open++
      if ((userId === t.assigneeId && isLate(t.dueAt)) || mine.some((x) => isLate(x.dueAt))) l.late++
      load.set(userId, l)
    }
  }
  if (!done.length && !load.size && !late.length && !pending.review && !pending.receive) return null
  late.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))
  const busy = [...load].filter(([, l]) => l.open >= BUSY_OPEN || l.late >= BUSY_LATE).sort(([, a], [, b]) => b.open + b.late - a.open - a.late)

  return {
    title: `ملخص النهارده في ${c.short || c.name}`,
    body: [
      done.length
        ? `خلص ${tasksWord(done.length)}: ${upTo3([...doneBy].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} (${n})`))}`
        : 'خلص: مفيش مهام خلصت',
      late.length ? `متأخر ${tasksWord(late.length)}: ${upTo3(late.map((t) => `${t.title} (${nameOf(t.userId)})`))}` : 'متأخر: مفيش',
      busy.length ? `عليه ضغط: ${upTo3(busy.map(([id, l]) => `${nameOf(id)} (${l.open} مفتوحة${l.late ? `، ${l.late} متأخرة` : ''})`))}` : 'عليه ضغط: محدش',
      ...(pending.receive ? [`مستني استلامك: ${tasksWord(pending.receive)}`] : []),
      ...(pending.review ? [`عند المراجعين: ${tasksWord(pending.review)}`] : []),
    ].join('\n'),
  }
}
// --- daily:end

async function load(kind: string, recentOnly = false) {
  const out: Rec[] = []
  for (let from = 0; ; from += 1000) {
    let q = db.from('records').select('data').eq('kind', kind).eq('deleted', false).range(from, from + 999)
    if (recentOnly) q = q.gt('updated_at', new Date(Date.now() - 864e5).toISOString())
    const { data, error } = await q
    if (error) throw error
    out.push(...data.map((r) => r.data))
    if (data.length < 1000) break
  }
  return out
}

/** Saves only alerts that never existed. One that was read or cleared stays that way. Returns the new ones */
async function addNew(list: Rec[]): Promise<Rec[]> {
  if (!list.length) return []
  const { data, error } = await db.from('records').upsert(list.map((n) => ({ kind: 'notifications', id: n.id, data: n, deleted: false })), { onConflict: 'kind,id', ignoreDuplicates: true }).select('data')
  if (error) throw error
  return data.map((r) => r.data)
}

let keyReady = false
async function vapid() {
  if (keyReady) return true
  const [{ data, error }, { data: pub }, { data: owner }] = await Promise.all([
    db.rpc('push_private_key'), db.rpc('push_public_key'), db.from('workspace_members').select('email').eq('role', 'owner').maybeSingle(),
  ])
  if (error || !data) { console.error('no push key', error); return false }
  // the push services want a contact address: the workspace owner's, unless CONTACT_EMAIL is set
  webpush.setVapidDetails(`mailto:${env('CONTACT_EMAIL') || owner?.email}`, pub || VAPID_PUBLIC, data)
  return (keyReady = true)
}

async function tick() {
  const [users, tasks, notifications, companies, leaves, memberships] = await Promise.all([load('users'), load('tasks'), load('notifications', true), load('companies'), load('leaves'), load('memberships')])
  const now = Date.now()
  const have = new Set(notifications.map((n) => n.id))
  const fired: Rec[] = []
  const add = (n: Rec) => { if (!have.has(n.id)) { have.add(n.id); fired.push({ ...n, at: new Date().toISOString(), read: false }) } }

  // the same reminders the app fires, with the same ids, so the app and the server never double up
  for (const t of tasks) {
    if (t.status === 'done' || t.status === 'review') continue // handed in: the wait isn't the employee's
    for (const x of stepDues(t)) {
      if (!x.dueAt) continue
      const due = new Date(x.dueAt).getTime()
      if (t.remindBefore > 0 && now >= due - t.remindBefore * 60000 && now < due && x.userId)
        add({ id: `rem:${t.id}:${x.id}:${x.dueAt}`, userId: x.userId, companyId: t.companyId, kind: 'reminder', title: `فاضل ${Math.max(1, Math.round((due - now) / 60000))} دقيقة على ميعاد خطوة`, body: x.title, taskId: t.id })
      if (now >= due && now - due < 3 * 864e5)
        for (const u of new Set([x.userId, t.assigneeId, t.creatorId].filter(Boolean)))
          add({ id: `late:${t.id}:${x.id}:${x.dueAt}:${u}`, userId: u, companyId: t.companyId, kind: 'overdue', title: 'خطوة عدّت ميعادها', body: x.title, taskId: t.id })
    }
    if (!t.dueAt) continue
    const due = new Date(t.dueAt).getTime()
    if (t.remindBefore > 0 && now >= due - t.remindBefore * 60000 && now < due && t.assigneeId)
      add({ id: `rem:${t.id}:${t.dueAt}`, userId: t.assigneeId, companyId: t.companyId, kind: 'reminder', title: `فاضل ${Math.max(1, Math.round((due - now) / 60000))} دقيقة على الميعاد`, body: t.title, taskId: t.id })
    if (now >= due && now - due < 3 * 864e5)
      for (const u of new Set([t.assigneeId, t.creatorId].filter(Boolean)))
        add({ id: `late:${t.id}:${t.dueAt}:${u}`, userId: u, companyId: t.companyId, kind: 'overdue', title: 'مهمة عدّت ميعادها', body: t.title, taskId: t.id })
  }

  // the owner's summary of each company whose working day has just ended
  const ended = companies.filter((c) => !c.sample).map((c) => ({ c, day: dayEnded(c, leaves, now) })).filter((x) => x.day)
  if (ended.length) {
    const { data: owner } = await db.from('workspace_members').select('email').eq('role', 'owner').maybeSingle()
    const boss = owner?.email && users.find((u) => u.email?.trim().toLowerCase() === owner.email.toLowerCase())
    for (const { c, day } of ended) {
      const id = `day:${c.id}:${new Date(day!.to).toISOString().slice(0, 10)}`
      const text = boss && !have.has(id) && dailyText({ tasks, users, memberships } as any, c, day!)
      if (text) add({ id, userId: boss.id, companyId: c.id, kind: 'system', ...text })
    }
  }

  notifications.push(...await addNew(fired))

  // fresh = unread and from the last 15 minutes (a device that was off doesn't get a pile of old ones)
  const fresh = notifications.filter((n) => !n.read && now - new Date(n.at).getTime() < 15 * 60e3)
  const nags = nagList({ tasks, companies, leaves } as any, now)
  if (!fresh.length && !nags.size) return { sent: 0 }

  // Madar person -> sign-in email -> their devices
  const [{ data: members }, { data: subs }] = await Promise.all([
    db.from('workspace_members').select('email, user_id'),
    db.from('push_subs').select('*'),
  ])
  if (!subs?.length) return { sent: 0, devices: 0 }
  const uidByEmail = new Map((members ?? []).filter((m) => m.user_id).map((m) => [m.email, m.user_id]))
  const devicesOf = (userId: string) => {
    const email = users.find((u) => u.id === userId)?.email?.toLowerCase()
    const uid = email && uidByEmail.get(email)
    return uid ? subs.filter((s) => s.auth_uid === uid) : []
  }

  if (!(await vapid())) return { error: 'no key' }
  let count = 0
  for (const n of fresh) {
    for (const s of devicesOf(n.userId)) {
      if (new Date(s.created_at).getTime() - 60e3 > new Date(n.at).getTime()) continue // older than the device
      // claim first so two ticks never push the same thing twice
      const { error } = await db.from('push_sent').insert({ notification_id: n.id, endpoint: s.endpoint })
      if (error) continue
      const payload = JSON.stringify({ title: n.title, body: n.body, tag: n.id, taskId: n.taskId ?? null, kind: n.kind })
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: n.kind === 'overdue' || n.kind === 'assigned' ? 'high' : 'normal' })
        count++
      } catch (e: any) {
        // the phone unsubscribed or the app was removed: forget the device
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.from('push_subs').delete().eq('endpoint', s.endpoint)
        else {
          // a passing problem: give the claim back so the next minute tries again
          console.error('push failed', e?.statusCode, e?.body ?? e)
          await db.from('push_sent').delete().eq('notification_id', n.id).eq('endpoint', s.endpoint)
        }
      }
    }
  }

  // the row in push_sent holds when this device was last reminded, so it is one row per device, not one per reminder
  let nagged = 0
  const at = new Date(now).toISOString()
  const before = new Date(now - NAG_MS + 30e3).toISOString() // Cron is a few seconds early or late
  for (const [userId, list] of nags) {
    const id = `nag:${userId}`
    for (const s of devicesOf(userId)) {
      // claim first here too: only one tick can move the time on
      const { data: again, error } = await db.from('push_sent').update({ at }).eq('notification_id', id).eq('endpoint', s.endpoint).lt('at', before).select('endpoint')
      if (error) { console.error('nag claim failed', error); continue }
      if (!again.length && (await db.from('push_sent').insert({ notification_id: id, endpoint: s.endpoint, at })).error) continue // reminded less than 10 minutes ago
      const payload = JSON.stringify({ ...nagText(list as any), tag: 'nag', kind: 'reminder', taskId: list.length === 1 ? list[0].id : null, url: './#/tasks' })
      try {
        // a phone that was off gets only the latest one, and only while it is still current
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: NAG_MS / 1000, urgency: 'high', topic: 'nags' })
        nagged++
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.from('push_subs').delete().eq('endpoint', s.endpoint)
        else console.error('nag failed', e?.statusCode, e?.body ?? e)
      }
    }
  }
  return { sent: count, nagged }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('madar-push ok', { status: 200 })
  let body: Rec = {}
  try { body = await req.json() } catch { /* empty */ }
  if (!body.tick) return new Response('ignored', { status: 200 })
  try { return Response.json(await tick()) } catch (e) { console.error('tick failed', e); return Response.json({ error: 'tick' }, { status: 500 }) }
})
