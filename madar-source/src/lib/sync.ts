import { toPieces, toSound } from './audio'
import { canListenHere, listenHere } from './listen'
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import { create } from 'zustand'
import { useChat } from './chat'
import { merge3, same } from './merge'
import { kvDel, kvGet, kvSet, saver } from './storage'
import { emptyData, useStore, useUI, type Data, type State } from './store'
import { owner } from './review'
import type { User } from './types'
import type { SaidTask } from './voice'
import { initialsOf, uid } from './utils'

/**
 * Online sync with Supabase (supabase/sync.sql).
 *
 * The local store stays the source the UI reads from, so the app keeps working offline.
 * Every change to a synced collection is diffed (by object identity — the store never
 * mutates in place) and sent as one row per record, together with the version it was edited
 * from. The server merges the two, so people editing the same task keep each other's work,
 * checks that this person may make the change, and answers row by row. A refused change goes
 * back to what the server has. Changes from other devices arrive over realtime.
 */

export const COLLECTIONS = ['users', 'companies', 'units', 'memberships', 'tasks', 'notifications', 'attendance', 'kpis', 'ratings', 'reviews', 'promotions', 'meetings', 'leaves', 'posts', 'receipts'] as const
type Kind = (typeof COLLECTIONS)[number]
type Item = Record<string, unknown>
interface Row { kind: Kind; id: string; data: Item; deleted: boolean; updated_at?: string }
/** base = the server's version this edit started from (missing = a new record) */
interface Edit { kind: Kind; id: string; data: Item; base?: Item; deleted: boolean }

const keyOf = (kind: Kind, item: Item) => (kind === 'memberships' ? `${item.userId}:${item.companyId}` : String(item.id))
const rowKey = (r: { kind: string; id: string }) => `${r.kind}|${r.id}`

/* ---------- config ---------- */

export interface SyncConfig { url: string; key: string }
const CFG_KEY = 'madar-sync-config'
const PENDING_KEY = 'madar-sync-pending'
/** the account whose data is on this device */
const OWNER_KEY = 'madar-sync-account'

const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* storage blocked */ } }

export const builtInConfig: SyncConfig | null =
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
    ? { url: import.meta.env.VITE_SUPABASE_URL, key: import.meta.env.VITE_SUPABASE_ANON_KEY }
    : null

export function getSyncConfig(): SyncConfig | null {
  if (builtInConfig) return builtInConfig
  try { const c = JSON.parse(read(CFG_KEY) ?? 'null'); return c?.url && c?.key ? c : null } catch { return null }
}
export function setSyncConfig(c: SyncConfig | null) {
  write(CFG_KEY, c ? JSON.stringify(c) : null)
  client = null
}

/* ---------- status for the UI ---------- */

export type SyncStatus = 'off' | 'signed-out' | 'connecting' | 'synced' | 'saving' | 'offline' | 'error'
interface SyncState {
  status: SyncStatus
  email?: string
  role?: string
  error?: string
  pending: number
  lastSync?: string
  needsFirstUpload: boolean
  /** opened from the "forgot my password" email, or signed in with a temporary password: a new password comes first */
  recovery: boolean
}
export const useSync = create<SyncState>()(() => ({ status: getSyncConfig() ? 'connecting' : 'off', pending: 0, needsFirstUpload: false, recovery: false }))
const setStatus = (p: Partial<SyncState>) => useSync.setState(p)

export const isOwnerRole = (role?: string) => role === 'owner' || role === 'owner-new'
/** Madar's settings are the owner's alone (or whoever is on this device, without a server) */
export const useIsOwner = () => useSync((s) => s.status === 'off' || isOwnerRole(s.role))
owner.isHere = () => { const s = useSync.getState(); return s.status === 'off' || isOwnerRole(s.role) }
/** signed in, but not let into the workspace (yet) */
export const isBlocked = (role?: string) => role === 'not-invited' || needsCode(role)
export const needsCode = (role?: string) => role === 'needs-code' || role === 'bad-code' || role === 'locked'

/* ---------- engine state ---------- */

let client: SupabaseClient | null = null
let channel: RealtimeChannel | null = null
let unsubStore: (() => void) | null = null
let applying = false
let flushTimer: ReturnType<typeof setTimeout> | null = null
let ticker: ReturnType<typeof setInterval> | null = null
/** false once we learn the server still runs the older sync.sql */
let newServer = true
let stamp: string | null | undefined
let lastFull = 0
let lastSeen = ''
const snapshot = Object.fromEntries(COLLECTIONS.map((k) => [k, new Map<string, Item>()])) as Record<Kind, Map<string, Item>>
const pending = new Map<string, Edit>()
/** newest version of each record we've seen, so an older one arriving late is ignored */
const versions = new Map<string, string>()
const inFlight = new Set<string>()
/** arrived while our own edit of the same record was on its way */
let held: Row[] = []
const failures = new Map<string, number>()

async function loadPending() {
  try {
    const saved = JSON.parse((await kvGet<string>(PENDING_KEY)) ?? '[]') as [string, Edit][]
    for (const [k, e] of saved) if (!pending.has(k)) pending.set(k, e)
  } catch { /* unreadable: nothing to send */ }
  setStatus({ pending: pending.size })
}
function savePending() {
  saver.set(PENDING_KEY, () => JSON.stringify([...pending.entries()]))
  setStatus({ pending: pending.size })
}

export function getClient(): SupabaseClient | null {
  const cfg = getSyncConfig()
  if (!cfg) return null
  if (!client) client = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'madar-auth' } })
  return client
}

const isMissing = (e: { code?: string } | null) => e?.code === 'PGRST202'

const arabicError = (msg?: string) => {
  const m = (msg ?? '').toLowerCase()
  if (m.includes('invalid login')) return 'الإيميل أو الباسورد غلط'
  if (m.includes('already registered')) return 'الإيميل ده عامل حساب قبل كده، ادخل من "دخول"'
  if (m.includes('should be different')) return 'اختار باسورد غير القديم'
  if (m.includes('password should')) return 'الباسورد ضعيف. خليه 8 حروف أو أكتر، وفيه أرقام وحروف'
  if (m.includes('email not confirmed')) return 'لازم تأكد الإيميل الأول من الرسالة اللي وصلتك'
  if (m.includes('failed to fetch') || m.includes('network') || m.includes('load failed')) return 'مش قادرين نوصل للسيرفر، اتأكد من النت'
  if (m.includes('rate limit') || m.includes('security purposes')) return 'محاولات كتير، استنى دقيقة وجرب تاني'
  if (m.includes('expired') || m.includes('invalid or has')) return 'اللينك ده خلصت مدته. اطلب واحد جديد من "نسيت الباسورد"'
  console.warn('sync:', msg)
  return 'حصلت مشكلة، جرب تاني'
}

/* ---------- auth ---------- */

const backHere = () => location.origin + location.pathname

export async function signIn(email: string, password: string, mode: 'login' | 'signup'): Promise<{ ok: boolean; error?: string; needsConfirm?: boolean }> {
  const c = getClient()
  if (!c) return { ok: false, error: 'المزامنة مش متظبطة' }
  const e = email.trim().toLowerCase()
  const res = mode === 'signup' ? await c.auth.signUp({ email: e, password, options: { emailRedirectTo: backHere() } }) : await c.auth.signInWithPassword({ email: e, password })
  if (res.error) return { ok: false, error: arabicError(res.error.message) }
  // already registered and confirmed: "first time" with the same password should just log in
  if (mode === 'signup' && !res.data.session && !res.data.user?.identities?.length) {
    const again = await c.auth.signInWithPassword({ email: e, password })
    if (!again.error && again.data.session) return { ok: true }
    return { ok: false, error: 'الإيميل ده متسجل قبل كده. اختار "دخول" واكتب الباسورد بتاعك.' }
  }
  if (!res.data.session) return { ok: false, needsConfirm: true, error: 'بعتنالك إيميل تأكيد. افتحه ودوس على اللينك، وبعدين ادخل هنا.' }
  return { ok: true }
}

/** Emails a link that opens Madar on the "new password" screen */
export async function forgotPassword(email: string): Promise<string | undefined> {
  const { error } = (await getClient()?.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: backHere() })) ?? { error: null }
  return error ? arabicError(error.message) : undefined
}

export async function setNewPassword(password: string): Promise<string | undefined> {
  const { error } = (await getClient()?.auth.updateUser({ password, data: { temp_password: null } })) ?? { error: null }
  if (error) return arabicError(error.message)
  setStatus({ recovery: false })
  await connect()
}

/** Try to send what's waiting. Returns how many edits are still unsent */
export async function sendAll(): Promise<number> {
  if (flushTimer) clearTimeout(flushTimer)
  for (let i = 0; i < 20 && pending.size && navigator.onLine && channel; i++) {
    const before = pending.size
    await flush()
    if (pending.size >= before) break
  }
  return pending.size
}

export async function signOut() {
  stop()
  // this phone shouldn't keep getting the last person's alerts
  try { await (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription())?.unsubscribe() } catch { /* no push here */ }
  try { await getClient()?.auth.signOut({ scope: 'local' }) } catch { /* offline */ }
  // what came from the server leaves with the account. Data that was only ever on this device stays
  if (await kvGet(OWNER_KEY)) await clearDevice()
  setStatus({ status: getSyncConfig() ? 'signed-out' : 'off', email: undefined, role: undefined, error: undefined, needsFirstUpload: false, recovery: false })
}

async function clearDevice() {
  pending.clear()
  versions.clear()
  failures.clear()
  held = []
  lastSeen = ''
  stamp = undefined
  savePending()
  applying = true
  useStore.getState().wipe()
  applying = false
  takeSnapshot()
  useChat.setState({ msgs: [], online: null })
  await saver.flush()
  await kvDel(PENDING_KEY)
  await kvDel(DRAFT_KEY)
  await kvDel(OWNER_KEY)
}

/** an unfinished meeting (pages/Meetings.tsx) */
export const DRAFT_KEY = 'madar-meeting-draft'

/* ---------- connect / pull ---------- */

let connecting: Promise<string | null> | null = null

/** Call on app start and after sign-in. Resolves to the workspace role, or null when not signed in. */
export function connect(code?: string): Promise<string | null> {
  return (connecting ??= doConnect(code).finally(() => { connecting = null }))
}

async function doConnect(code?: string): Promise<string | null> {
  const c = getClient()
  if (!c) return null
  const { data } = await c.auth.getSession()
  const session = data.session
  if (!session) { setStatus({ status: 'signed-out' }); return null }
  const email = session.user.email?.toLowerCase() ?? ''
  // signed in with a temporary password (reset_password): their own comes first
  if (session.user.user_metadata?.temp_password) { setStatus({ status: 'connecting', email, error: undefined, recovery: true }); return null }
  setStatus({ status: 'connecting', email, error: undefined })

  // someone else's data on this device: it never mixes with, or is sent as, this person's
  const account = await kvGet<string>(OWNER_KEY)
  if (account && account !== session.user.id) await clearDevice()

  const claim = await (code ? c.rpc('claim_workspace', { p_code: code }) : c.rpc('claim_workspace'))
  if (claim.error) {
    // offline with a saved session: keep working locally, sync later
    setStatus({ status: navigator.onLine ? 'error' : 'offline', error: arabicError(claim.error.message) })
    if (account || useStore.getState().users.some((u) => u.email?.toLowerCase() === email)) startLocalTracking()
    return null
  }
  const role = String(claim.data)
  setStatus({ role })
  if (role === 'not-invited') {
    stop()
    if (account) await clearDevice() // removed from the team
    setStatus({ status: 'error', error: 'الإيميل ده مش متضاف في مدار. اطلب من المدير يضيفك بإيميلك في الفريق.' })
    return role
  }
  if (needsCode(role)) {
    stop()
    setStatus({ status: 'error', error: role === 'bad-code' ? 'الكود ده مش صح، راجعه وجرب تاني' : role === 'locked' ? 'محاولات كتير غلط. اطلب كود جديد من المدير' : undefined })
    return role
  }

  await readStamp()
  const rows = await pullAll()
  if (rows === null) return role
  if (rows.length === 0 && isOwnerRole(role)) {
    // brand-new workspace: ask the owner what to upload (see firstUpload)
    setStatus({ needsFirstUpload: true, status: 'synced' })
    return role
  }
  await kvSet(OWNER_KEY, session.user.id)
  replaceLocal(rows)
  bindMe(email)
  startLiveSync()
  return role
}

/** My place in the companies as the server sees it. Returns false when it changed since last time */
async function readStamp(): Promise<boolean> {
  const { data, error } = await getClient()!.rpc('access_stamp')
  if (error) { if (isMissing(error)) newServer = false; return true }
  newServer = true
  if (data === null) { if (!connecting) await connect(); return true } // removed: connect() says so and clears the device
  const ok = stamp === undefined || stamp === data
  stamp = data as string
  return ok
}

const failedPull = (message: string) => { setStatus({ status: navigator.onLine ? 'error' : 'offline', error: arabicError(message) }); return null }

/** Every live record I may see. Pages by key, so records changing meanwhile are never skipped */
async function pullAll(): Promise<Row[] | null> {
  const c = getClient()!
  const out: Row[] = []
  let after: Row | undefined
  for (;;) {
    let q = c.from('records').select('kind,id,data,deleted,updated_at').eq('deleted', false).order('kind').order('id').limit(1000)
    if (after) { const id = `"${after.id.replace(/(["\\])/g, '\\$1')}"`; q = q.or(`kind.gt.${after.kind},and(kind.eq.${after.kind},id.gt.${id})`) }
    const { data, error } = await q
    if (error) return failedPull(error.message)
    out.push(...(data as Row[]))
    if (data.length < 1000) break
    after = out[out.length - 1]
  }
  lastFull = Date.now()
  return out
}

/** Changes since the last look, with a small overlap: a slow save can land with a slightly older time */
async function pullSince(): Promise<Row[] | null> {
  const c = getClient()!
  const from = lastSeen ? new Date(Date.parse(lastSeen) - 60e3).toISOString() : '1970-01-01T00:00:00Z'
  const out: Row[] = []
  for (let at = 0; ; at += 1000) {
    const { data, error } = await c.from('records').select('kind,id,data,deleted,updated_at').gt('updated_at', from).order('updated_at').order('kind').order('id').range(at, at + 999)
    if (error) return failedPull(error.message)
    out.push(...(data as Row[]))
    if (data.length < 1000) break
  }
  return out
}

const isNewer = (r: Row) => {
  const k = rowKey(r), t = r.updated_at
  if (!t) return true
  const known = versions.get(k)
  if (known && Date.parse(known) > Date.parse(t)) return false
  versions.set(k, t)
  if (!lastSeen || Date.parse(t) > Date.parse(lastSeen)) lastSeen = t
  return true
}

/** Make the local store equal to the server (plus any of our own unsent changes) */
function replaceLocal(rows: Row[]) {
  const s = useStore.getState() as unknown as Record<Kind, Item[]>
  const next = Object.fromEntries(COLLECTIONS.map((k) => [k, [] as Item[]])) as Record<Kind, Item[]>
  const old = Object.fromEntries(COLLECTIONS.map((k) => [k, new Map((s[k] ?? []).map((x) => [keyOf(k, x), x]))])) as Record<Kind, Map<string, Item>>
  const left = new Map(pending)
  versions.clear()
  for (const r of rows) {
    if (!COLLECTIONS.includes(r.kind)) continue
    isNewer(r)
    const mine = rebase(r)
    left.delete(rowKey(r))
    if (mine === null) continue
    const was = old[r.kind].get(r.id)
    next[r.kind].push(was && same(was, mine) ? was : mine)
  }
  for (const [k, e] of left) {
    // edited here, but gone from the server (or no longer mine to see)
    if (e.base || e.deleted) { if (!inFlight.has(k)) pending.delete(k) }
    else next[e.kind].push(e.data)
  }
  savePending()
  applying = true
  useStore.setState(next as unknown as Partial<State>)
  applying = false
  takeSnapshot()
}

/** My unsent edit of this record on top of the server's new version. null = I removed it */
function rebase(r: Row): Item | null {
  const e = pending.get(rowKey(r))
  if (!e) return r.data
  if (e.deleted) return null
  if (inFlight.has(rowKey(r))) return e.data
  const data = merge3(r.data, e.base, e.data) as Item
  if (same(data, r.data)) pending.delete(rowKey(r))
  else pending.set(rowKey(r), { ...e, data, base: r.data })
  return data
}

function takeSnapshot() {
  const s = useStore.getState() as unknown as Record<Kind, Item[]>
  for (const k of COLLECTIONS) snapshot[k] = new Map((s[k] ?? []).map((x) => [keyOf(k, x), x]))
}

/** Point the app at the person who signed in */
function bindMe(email: string) {
  const s = useStore.getState()
  const me = s.users.find((u) => u.email?.toLowerCase() === email)
  if (me) { if (s.currentUserId !== me.id) s.login(me.id) }
  else {
    s.logout()
    setStatus({ status: 'error', error: 'دخلت، بس مش لاقيين اسمك في الفريق. اطلب من المدير يكتب إيميلك جنب اسمك في صفحة الهيكل.' })
  }
}

/** Owner's first connection: upload what's on this device, or start clean. Returns an error to show */
export async function firstUpload(mode: 'local' | 'empty', myName?: string): Promise<string | undefined> {
  const email = useSync.getState().email ?? ''
  const name = myName?.trim()
  if (mode === 'empty') useStore.getState().startFresh()
  const st = useStore.getState()
  // whoever is signed in on this device; otherwise the first general manager in the data
  let me = st.users.find((u) => u.id === st.currentUserId) ?? st.users.find((u) => st.memberships.some((m) => m.userId === u.id && m.role === 'admin'))
  if (!me) {
    const u: User = { id: uid('u_'), name: name || email.split('@')[0], initials: initialsOf(name || email), email }
    useStore.setState({ users: [...st.users, u] })
    me = u
  }
  useStore.getState().updateUser(me.id, { email, ...(name ? { name, initials: initialsOf(name) } : {}) })
  const err = await uploadRows(rowsOf(useStore.getState()))
  if (err) return err
  setStatus({ needsFirstUpload: false })
  await connect()
}

const rowsOf = (d: Data): Edit[] => COLLECTIONS.flatMap((k) => ((d[k] ?? []) as unknown as Item[]).map((x) => ({ kind: k, id: keyOf(k, x), data: x, deleted: false })))

/** Owner only: stores records exactly as they are (first upload, backups) */
async function uploadRows(rows: Edit[]): Promise<string | undefined> {
  const c = getClient()!
  for (let i = 0; i < rows.length; i += 300) {
    const batch = rows.slice(i, i + 300)
    let { error } = await c.rpc('push_records', { p_rows: batch, p_restore: true })
    if (isMissing(error)) error = await legacyPush(batch)
    if (error) return arabicError(error.message)
  }
}

/** servers that haven't run the new sync.sql yet */
async function legacyPush(rows: Edit[]) {
  newServer = false
  const c = getClient()!
  const { error } = await c.from('records').upsert(rows.map(({ kind, id, data, deleted }) => ({ kind, id, data, deleted })), { onConflict: 'kind,id' })
  if (error) return error
  const emails = rows.filter((r) => r.kind === 'users' && !r.deleted && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(r.data.email ?? ''))).map((r) => ({ email: String(r.data.email).toLowerCase() }))
  if (emails.length) await c.from('workspace_members').upsert(emails, { onConflict: 'email', ignoreDuplicates: true })
  return null
}

/* ---------- backup ---------- */

interface Backup { app: 'madar'; version: 2; exportedAt: string; data: Partial<Data> }

/** Everything, as one file on this device */
export function downloadBackup() {
  const s = useStore.getState()
  const data = Object.fromEntries(COLLECTIONS.map((k) => [k, s[k]])) as Partial<Data>
  const file: Backup = { app: 'madar', version: 2, exportedAt: new Date().toISOString(), data }
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `madar-backup-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
  const email = useSync.getState().email
  const me = email && s.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())
  if (me) s.updateUser(me.id, { backupAt: file.exportedAt })
}

export interface ServerBackup { id: number; at: string; count: number }
/** The nightly copies, newest first (supabase/backup.sql). null = not the owner, or couldn't ask */
export async function serverBackups(): Promise<ServerBackup[] | null> {
  if (!channel || !newServer || !isOwnerRole(useSync.getState().role)) return null
  const { data, error } = await getClient()!.rpc('list_backups')
  return error ? null : (data as ServerBackup[])
}
export async function readServerBackup(id: number) {
  const { data, error } = await getClient()!.rpc('get_backup', { p_id: id })
  return error || !data ? null : parseBackup(JSON.stringify(data))
}

/** Reads a backup file, the older format too. null = not one of ours */
export function parseBackup(text: string): { data: Data; at?: string; count: number } | null {
  try {
    const raw = JSON.parse(text)
    const src = (raw?.app === 'madar' ? raw.data : raw) as Record<string, unknown>
    if (!Array.isArray(src?.users) || !Array.isArray(src.companies)) return null
    const data = emptyData()
    let count = 0
    for (const k of COLLECTIONS) {
      const list = src[k] ?? []
      if (!Array.isArray(list) || !list.every((x) => x && typeof x === 'object' && (k === 'memberships' ? x.userId && x.companyId : typeof x.id === 'string'))) return null
      ;(data as unknown as Record<string, unknown>)[k] = list
      count += list.length
    }
    return { data, at: raw.exportedAt, count }
  } catch { return null }
}

/** Puts back everything in the file. What was added after the backup stays. Returns an error to show */
export async function restoreBackup(data: Data): Promise<string | undefined> {
  if (getSyncConfig() && useSync.getState().email) {
    if (!isOwnerRole(useSync.getState().role)) return 'استرجاع النسخة لصاحب مدار بس'
    if (!navigator.onLine) return 'لازم يكون فيه نت عشان نرجّع النسخة'
    await sendAll()
    // a copy of how things are now, so the restore itself can be undone
    const { error } = await getClient()!.rpc('backup_now')
    if (error && !isMissing(error)) return arabicError(error.message)
    const err = await uploadRows(rowsOf(data))
    if (!err) await fullPull()
    return err
  }
  const s = useStore.getState()
  const next: Record<string, Item[]> = {}
  for (const k of COLLECTIONS) {
    const all = new Map((s[k] as unknown as Item[]).map((x) => [keyOf(k, x), x]))
    for (const x of data[k] as unknown as Item[]) all.set(keyOf(k, x), x)
    next[k] = [...all.values()]
  }
  useStore.setState(next as unknown as Partial<State>)
}

/* ---------- live sync ---------- */

function startLocalTracking() {
  if (unsubStore) return
  takeSnapshot()
  unsubStore = useStore.subscribe(() => {
    if (applying) return
    diffAndQueue()
  })
  window.addEventListener('online', onOnline)
  window.addEventListener('focus', onFocus)
  let n = 0
  ticker = setInterval(() => {
    if (document.hidden && !pending.size) return
    if (!channel) { if (navigator.onLine) connect().catch(() => {}); return }
    if (pending.size) flush()
    // live updates can drop without a sound: look again every minute
    if (++n % 4 === 0) catchUp(true)
  }, 15000)
}

function startLiveSync() {
  startLocalTracking()
  const c = getClient()!
  channel?.unsubscribe()
  channel = c
    .channel('madar-records')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, (payload) => {
      const row = payload.new as Row
      if (row?.kind) applyRemote([row])
    })
    .subscribe((st) => { if (st === 'SUBSCRIBED') catchUp() })
  setStatus({ status: pending.size ? 'saving' : 'synced', error: undefined, lastSync: new Date().toISOString() })
  if (pending.size) flush()
}

function stop() {
  unsubStore?.()
  unsubStore = null
  channel?.unsubscribe()
  channel = null
  if (ticker) clearInterval(ticker)
  ticker = null
  if (flushTimer) clearTimeout(flushTimer)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('focus', onFocus)
}

// started offline: do the full connect once the network is back
const onOnline = () => { if (!channel) connect().catch(() => {}); else { flush(); catchUp(true) } }
const onFocus = () => { if (channel) catchUp(true) }

async function fullPull() {
  const rows = await pullAll()
  if (rows && channel) replaceLocal(rows)
  return rows
}

async function catchUp(checkAccess = false) {
  if (!getClient() || !channel || useSync.getState().needsFirstUpload) return
  try {
    const sameAccess = !checkAccess || (await readStamp())
    if (!channel) return
    // records I can no longer see (or can see now) don't arrive as changes
    const full = !sameAccess || Date.now() - lastFull > 15 * 60e3
    const rows = full ? await fullPull() : await pullSince()
    if (!rows || !channel) return
    if (!full) applyRemote(rows)
    setStatus({ status: pending.size ? 'saving' : 'synced', error: undefined, lastSync: new Date().toISOString() })
  } catch { setStatus({ status: 'offline' }) }
}

function applyRemote(rows: Row[]) {
  const s = useStore.getState() as unknown as Record<Kind, Item[]>
  const next: Partial<Record<Kind, Item[]>> = {}
  let queueChanged = false
  for (const r of rows) {
    if (!COLLECTIONS.includes(r.kind)) continue
    if (inFlight.has(rowKey(r))) { held.push(r); continue }
    if (!isNewer(r)) continue
    const arr = next[r.kind] ?? s[r.kind] ?? []
    const i = arr.findIndex((x) => keyOf(r.kind, x) === r.id)
    const had = pending.has(rowKey(r))
    if (r.deleted && had) pending.delete(rowKey(r))
    const mine = r.deleted ? null : rebase(r)
    if (had) queueChanged = true
    if (mine === null ? i < 0 : i >= 0 && same(arr[i], mine)) continue
    const copy = next[r.kind] ?? (next[r.kind] = [...arr])
    if (mine === null) copy.splice(i, 1)
    else if (i >= 0) copy[i] = mine
    else copy.push(mine)
  }
  if (queueChanged) savePending()
  if (!Object.keys(next).length) return
  applying = true
  useStore.setState(next as Partial<State>)
  applying = false
  for (const k of Object.keys(next) as Kind[]) snapshot[k] = new Map(next[k]!.map((x) => [keyOf(k, x), x]))
  setStatus({ lastSync: new Date().toISOString() })
}

function diffAndQueue() {
  const s = useStore.getState() as unknown as Record<Kind, Item[]>
  let changed = false
  for (const k of COLLECTIONS) {
    const arr = s[k] ?? []
    const prev = snapshot[k]
    if (prev.size === arr.length && arr.every((x) => prev.get(keyOf(k, x)) === x)) continue
    const now = new Map(arr.map((x) => [keyOf(k, x), x]))
    const queue = (id: string, data: Item, deleted: boolean) => {
      const key = `${k}|${id}`
      const was = pending.get(key)
      // made and removed before it was ever sent
      if (deleted && was && !was.base && !inFlight.has(key)) pending.delete(key)
      else pending.set(key, { kind: k, id, data, base: was ? was.base : prev.get(id), deleted })
      changed = true
    }
    for (const [id, x] of now) if (prev.get(id) !== x) queue(id, x, false)
    for (const [id, x] of prev) if (!now.has(id)) queue(id, x, true)
    snapshot[k] = now
  }
  if (!changed) return
  savePending()
  setStatus({ status: navigator.onLine ? 'saving' : 'offline' })
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(flush, 700)
}

let flushing: Promise<void> | null = null
const flush = () => (flushing ??= doFlush().finally(() => { flushing = null }))

async function doFlush() {
  const c = getClient()
  if (!c || !channel || !pending.size || useSync.getState().needsFirstUpload) return
  if (!navigator.onLine) { setStatus({ status: 'offline' }); return }
  // companies before their people, people before their tasks
  const batch = [...pending.entries()].sort((a, b) => COLLECTIONS.indexOf(a[1].kind) - COLLECTIONS.indexOf(b[1].kind)).slice(0, 300)
  for (const [k] of batch) inFlight.add(k)
  let refused: { kind: Kind; id: string; reason: string }[] = []
  try {
    const edits = batch.map(([, e]) => e)
    const { data, error } = newServer ? await c.rpc('push_records', { p_rows: edits }) : { data: null, error: { code: 'PGRST202' } as { code: string; message?: string } }
    if (isMissing(error)) {
      const old = await legacyPush(edits)
      if (old) throw new Error(old.message)
    } else if (error) throw new Error(error.message ?? '')
    else refused = (data as { kind: Kind; id: string; ok: boolean; reason: string }[]).filter((r) => !r.ok)
  } catch (e) {
    for (const [k] of batch) inFlight.delete(k)
    const h = held; held = []
    applyRemote(h)
    setStatus({ status: navigator.onLine ? 'error' : 'offline', error: arabicError((e as Error).message) })
    return
  }
  const retry = new Set<string>()
  for (const r of refused) {
    const n = (failures.get(rowKey(r)) ?? 0) + 1
    failures.set(rowKey(r), n)
    if (r.reason === 'error' && n < 3) retry.add(rowKey(r)) // the server stumbled: worth another try
  }
  const no = new Set(refused.map(rowKey))
  for (const [key, sent] of batch) {
    inFlight.delete(key)
    if (!no.has(key)) failures.delete(key)
    const now = pending.get(key)
    if (retry.has(key)) continue
    if (now === sent || no.has(key)) pending.delete(key)
    else if (now) pending.set(key, { ...now, base: sent.data }) // changed again meanwhile: only the newer part is left to send
  }
  savePending()
  const h = held; held = []
  applyRemote(h)
  const lost = refused.filter((r) => !retry.has(rowKey(r)))
  if (lost.length) await undoRefused(lost)
  setStatus({ status: pending.size ? 'saving' : 'synced', error: undefined, lastSync: new Date().toISOString() })
  if (pending.size && !retry.size) setTimeout(flush, 50)
}

const REFUSED: Record<string, string> = {
  forbidden: 'التعديل ده محتاج صلاحية مش معاك، فرجعناه زي ما كان',
  deleted: 'حد مسح ده قبل ما تعديلك يوصل',
  'email-taken': 'الإيميل ده مستخدم لحد تاني في مدار',
  'phone-taken': 'رقم الموبايل ده مستخدم لحد تاني في مدار',
  'bad-phone': 'رقم الواتساب ده مش مظبوط، راجعه',
  'owner-email': 'إيميل صاحب مدار مينفعش يتغير من هنا',
  'not-in-company': 'الشخص ده مش في الشركة دي',
  'needs-photo': 'المهمة دي لازم يترفع عليها صورة من اللي بينفذها قبل ما تتسلم',
  'bad-time': 'الوقت ده مش مظبوط، راجعه',
  'postpone-late': 'الميعاد فات قبل ما التأجيل يوصل، فالمهمة فضلت على ميعادها',
  'postpone-limit': 'أجّلت المهمة دي مرتين، وده الحد الأقصى',
  'postpone-reason': 'لازم تكتب سبب التأجيل',
  'postpone-changed': 'ميعاد المهمة اتغيّر في نفس الوقت، راجعها وجرب تاني',
}

/** Put back the server's version of what it refused, and say why */
async function undoRefused(rows: { kind: Kind; id: string; reason: string }[]) {
  const c = getClient()!
  const back: Row[] = []
  for (const kind of new Set(rows.map((r) => r.kind))) {
    const ids = rows.filter((r) => r.kind === kind).map((r) => r.id)
    const { data, error } = await c.from('records').select('kind,id,data,deleted,updated_at').eq('kind', kind).in('id', ids)
    if (error) { lastFull = 0; continue } // the next look brings everything
    for (const id of ids) back.push((data as Row[]).find((r) => r.id === id) ?? { kind, id, data: {}, deleted: true })
  }
  for (const r of back) versions.delete(rowKey(r))
  applyRemote(back)
  const shown = rows.filter((r) => r.kind !== 'notifications' && r.kind !== 'receipts')
  if (shown.length) useUI.getState().toast({ title: 'فيه تعديل متحفظش', body: (REFUSED[shown[0].reason] && (REFUSED[shown[0].reason])) ?? 'السيرفر مقبلش التعديل، فرجعناه زي ما كان', tone: 'warn' })
}

/** "Sync now" button. true when everything is up to date */
export async function syncNow(): Promise<boolean> {
  if (!channel) await connect()
  else {
    await flush()
    lastFull = 0
    await catchUp(true)
  }
  return useSync.getState().status === 'synced'
}

/** Start sync on app load if this device is set up and signed in. The page is drawn once this settles what to show first */
export async function initSync() {
  if (!getSyncConfig()) { setStatus({ status: 'off' }); return }
  const hash = location.hash
  await loadPending()
  const c = getClient()!
  if (/type=recovery/.test(hash)) setStatus({ recovery: true })
  // reads a sign-in link from the address before the router takes the address over
  await c.auth.getSession()
  if (/error_description=/.test(hash)) {
    setStatus({ status: 'signed-out', recovery: false, error: arabicError(decodeURIComponent(hash.split('error_description=')[1].split('&')[0]).replace(/\+/g, ' ')) })
  }
  if (/(^#|&)(access_token|error)=/.test(hash)) history.replaceState(null, '', location.pathname + location.search)
  if (useSync.getState().recovery || useSync.getState().error) return
  connect().catch((e) => setStatus({ status: 'error', error: arabicError((e as Error).message) }))
}

/* ---------- team access and the attendance code (admins) ---------- */

export interface TeamAccess { email: string; joined: boolean; invite_code: string | null }

/** null when the server doesn't have this yet, or can't be reached */
export async function teamAccess(): Promise<TeamAccess[] | null> {
  if (!channel || !newServer) return null
  const { data, error } = await getClient()!.rpc('team_access')
  return error ? null : (data as TeamAccess[])
}
export async function newInvite(email: string): Promise<string | null> {
  const { data, error } = await getClient()!.rpc('new_invite', { p_email: email })
  return error ? null : (data as string)
}

/** Owner only: a temporary password for someone who forgot theirs, shown once. null = it didn't work */
export async function resetPassword(email: string): Promise<string | null> {
  const { data, error } = await getClient()!.rpc('reset_password', { p_email: email })
  return error ? null : (data as string)
}

export async function companyQr(companyId: string, rotate = false): Promise<string | null> {
  if (!channel || !newServer) return null
  const { data, error } = await getClient()!.rpc('company_qr', { p_company: companyId, p_rotate: rotate })
  return error ? null : (data as string)
}
/** 'offline' = couldn't ask. The check-in is kept and flagged */
export async function verifyQr(companyId: string, code: string): Promise<'ok' | 'bad' | 'locked' | 'offline'> {
  if (!navigator.onLine || !channel) return 'offline'
  await sendAll() // a company made a minute ago
  const { data, error } = await getClient()!.rpc('verify_qr', { p_company: companyId, p_code: code })
  return error ? 'offline' : (data as 'ok' | 'bad' | 'locked')
}

export interface DeletedCompany { id: string; name: string; deleted_at: string }
export async function deletedCompanies(): Promise<DeletedCompany[]> {
  if (!channel || !newServer || !isOwnerRole(useSync.getState().role)) return []
  const { data } = await getClient()!.rpc('deleted_companies')
  return (data as DeletedCompany[]) ?? []
}
export async function restoreCompany(id: string): Promise<boolean> {
  const { error } = await getClient()!.rpc('restore_company', { p_company: id })
  if (error) return false
  await fullPull()
  return true
}

export const SYNC_LABEL: Record<SyncStatus, string> = {
  off: 'المزامنة مقفولة',
  'signed-out': 'مش متسجل دخول',
  connecting: 'بنتصل…',
  synced: 'متزامن',
  saving: 'بنحفظ…',
  offline: 'من غير نت، هنزامن لما يرجع',
  error: 'في مشكلة في المزامنة',
}
export const SYNC_COLOR: Record<SyncStatus, string> = {
  off: 'var(--muted)',
  'signed-out': 'var(--muted)',
  connecting: 'var(--cyan-2)',
  synced: 'var(--green)',
  saving: 'var(--cyan-2)',
  offline: 'var(--amber)',
  error: 'var(--rose)',
}

/* ---------- online assistant (supabase/functions/madar-assistant) ---------- */

export interface OnlineAnswer {
  reply: string
  taskIds: string[]
  actions: Record<string, string | null>[]
}

/** not set up on the server: no point asking again before this time */
let assistantOffUntil = 0

/** null when the online assistant isn't reachable (sync off, not signed in, or not set up) */
export async function askOnline(messages: { role: 'user' | 'assistant'; text: string }[], context: unknown): Promise<OnlineAnswer | null> {
  const c = getClient()
  const st = useSync.getState()
  if (!c || Date.now() < assistantOffUntil || !navigator.onLine || !st.email || isBlocked(st.role)) return null
  const { data, error } = await c.functions.invoke('madar-assistant', { body: { messages, context } })
  if (error) {
    const status = (error as { context?: Response }).context?.status
    if (status === 404 || status === 500) assistantOffUntil = Date.now() + 10 * 60e3 // not deployed yet / no API key
    return null
  }
  return data?.reply ? (data as OnlineAnswer) : null
}

export const onlineAssistantReady = () => !!getSyncConfig() && Date.now() >= assistantOffUntil

/* ---------- meetings (supabase/functions/madar-meetings) ---------- */

export interface MeetingDraft {
  transcript: string
  title: string
  summary: string
  decisions: string[]
  points: string[]
  tasks: { title: string; description: string; assigneeId: string | null; dueAt: string | null; priority: string }[]
  off?: string
}

/** Which service reads the written words: Claude once its key is on the server, else Cloudflare. Unknown until the server says */
export const useTextGoes = create<{ to: '' | 'claude' | 'cloudflare'; off: string }>()(() => ({ to: '', off: '' }))
export async function checkTextGoes() {
  if (useTextGoes.getState().to) return
  try {
    const d = await callMeetings({ only: 'where' }) as { text?: string }
    if (d?.text === 'claude' || d?.text === 'cloudflare') useTextGoes.setState({ to: d.text })
  } catch { /* an older function, or no connection: the page names both */ }
}

export class MeetingError extends Error {
  code: string
  constructor(code: string, message: string) { super(message); this.code = code }
}

async function callMeetings(body: FormData | object) {
  const c = getClient()
  const st = useSync.getState()
  if (!c || !st.email || isBlocked(st.role)) throw new Error('لازم المزامنة أونلاين تكون شغالة ومتسجل دخول.')
  if (!navigator.onLine) throw new MeetingError('offline', 'مفيش نت دلوقتي. الاجتماع متسجل عندك، جرب تاني لما النت يرجع.')
  const { data, error } = await c.functions.invoke('madar-meetings', { body })
  if (error) {
    const res = (error as { context?: Response }).context
    const code = (res && typeof res.json === 'function' ? ((await res.json().catch(() => ({}))) as { error?: string }).error : undefined) ?? (res?.status === 404 ? 'missing' : '')
    throw new MeetingError(code, (MEETING_ERRORS[code] ?? 'حصلت مشكلة، جرب تاني كمان شوية.'))
  }
  return data
}

/** A small recording goes as it is; a bigger one, or one the service can't read, is cut into plain pieces here first */
const SEND_AS_IS = 2.5 * 1024 * 1024
// pieces already written down, so trying again after a dropped connection doesn't start over
const heard = new WeakMap<Blob, Map<string, string>>()

/** Recording -> text, piece by piece */
export async function transcribeMeeting(parts: File[], context: unknown, onStep?: (done: number, of: number) => void): Promise<string> {
  const hear = async (from: File, key: string, piece: () => Blob) => {
    const known = heard.get(from) ?? new Map<string, string>()
    heard.set(from, known)
    if (!known.has(key)) {
      const blob = piece()
      const f = new FormData()
      f.append('only', 'transcript')
      f.append('context', JSON.stringify(context))
      f.append('audio', blob, blob instanceof File ? blob.name : 'piece.wav')
      known.set(key, String((await callMeetings(f))?.transcript ?? ''))
    }
    return known.get(key)!
  }
  const out: string[] = []
  const here = await canListenHere()
  for (const [n, part] of parts.entries()) {
    onStep?.(n, parts.length)
    // on this computer when it can: more accurate, and the sound stays here. A failure is said, never sent online instead
    if (here) {
      const known = heard.get(part) ?? new Map<string, string>()
      heard.set(part, known)
      if (!known.has('here')) {
        let sound: Float32Array
        try { sound = await toSound(part) } catch { throw new MeetingError('bad-audio', MEETING_ERRORS['bad-audio']) }
        try { known.set('here', await listenHere(sound, (share) => onStep?.(n + share, parts.length))) }
        catch (e) { console.error('listening here failed', e); throw new MeetingError('listen', MEETING_ERRORS.listen) }
      }
      out.push(known.get('here')!)
      continue
    }
    if (part.size <= SEND_AS_IS) {
      try { out.push(await hear(part, 'all', () => part)); continue } catch (e) { if (!(e instanceof MeetingError && e.code === 'bad-audio')) throw e }
    }
    let pieces: (() => Blob)[]
    try { pieces = await toPieces(part) } catch { throw new MeetingError('bad-audio', MEETING_ERRORS['bad-audio']) }
    for (const [i, piece] of pieces.entries()) {
      onStep?.(n + i / pieces.length, parts.length)
      out.push(await hear(part, String(i), piece))
    }
  }
  const text = out.map((x) => x.trim()).filter(Boolean).join('\n')
  if (!text) throw new MeetingError('empty-audio', MEETING_ERRORS['empty-audio'])
  return text
}

/** Text -> minutes + proposed tasks. Throws an Arabic message the page can show. */
export const processMeeting = async (transcript: string, context: unknown): Promise<MeetingDraft> => {
  const d = await callMeetings({ transcript, context }) as MeetingDraft
  useTextGoes.setState({ off: d.off ?? '' })
  return d
}

/** What someone said -> the tasks in it, for review (components/VoiceTasks.tsx). Same function, another question */
export const tasksFromSpeech = async (transcript: string, context: unknown): Promise<SaidTask[]> => {
  const d = await callMeetings({ transcript, context, only: 'tasks' }) as { tasks?: SaidTask[]; off?: string }
  useTextGoes.setState({ off: d?.off ?? '' })
  return Array.isArray(d?.tasks) ? d.tasks : []
}

const MEETING_ERRORS: Record<string, string> = {
  listen: 'الكمبيوتر مقدرش يحوّل الصوت لكلام. اقفل البرامج التقيلة وجرب تاني، أو دوس «شيله» فوق عشان يرجع يتحوّل أونلاين.',
  missing: 'خدمة الاجتماعات لسه مش متركبة على السيرفر.',
  'api-key': 'تلخيص الاجتماعات محتاج مفتاح Cloudflare المجاني على السيرفر.',
  'bad-api-key': 'مفتاح Cloudflare اللي على السيرفر مش شغال. راجع CLOUDFLARE_ACCOUNT_ID و CLOUDFLARE_API_TOKEN في Supabase.',
  quota: 'الحد المجاني بتاع النهارده خلص، وبيرجع بعد نص الليل بساعتين أو تلاتة. الاجتماع محفوظ عندك كمسودة، كمّل عليه بكرة.',
  'too-big': 'الملف كبير أوي (أقصى حاجة 100 ميجا). قسمه أو صغّر جودته.',
  'bad-audio': 'مقدرتش أقرا ملف التسجيل ده. جرب تحوله لـ mp3 أو m4a.',
  'empty-audio': 'مش لاقي كلام واضح في التسجيل.',
  'too-short': 'الكلام قليل أوي عشان يطلع منه محضر.',
  'not-member': 'الإيميل ده مش متضاف في مدار.',
  busy: 'الخدمة عليها ضغط، جرب بعد دقيقة.',
}
