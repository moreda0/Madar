// مدار: files on tasks, kept in the company's own Odoo (Supabase Edge Function "madar-files", JWT verification OFF).
//
// The files are Odoo attachments (ir.attachment) that belong to the linked account and hang on no Odoo record, so
// inside Odoo only that account and Odoo's own administrators can open them. In Madar a file is seen by whoever
// sees its task: every request asks public.task_files_of (supabase/files.sql) as the person calling.
//
//   form {task, file}                                       add a file
//   {action: 'get', task, id}                               the file itself
//   {action: 'remove', task, id}                            from Odoo and from the list
//   {action: 'status'}                                      owner: the linked companies (never a key)
//   {action: 'configure', companyId, url, db, login, apiKey}   owner: try it with a small file, then save
//   {action: 'disconnect', companyId}                       owner: forget the key (the files stay in Odoo)
//
// Odoo's API: JSON-2 (19+) first, then the classic /jsonrpc.
import { Buffer } from 'node:buffer'
import { createClient } from 'npm:@supabase/supabase-js@2'

const MAX = 20 * 1024 * 1024 // same as MAX_FILE in src/lib/files.ts. A file is held in memory a few times over on its way
const env = (k: string, d = '') => Deno.env.get(k) ?? d
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
class Fail extends Error { constructor(public code: string, public status = 400, public detail = '') { super(code) } }

// deno-lint-ignore no-explicit-any
type Rec = Record<string, any>
const db = () => createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

/* ---------- Odoo ---------- */

interface Store { company_id: string; url: string; db: string; login: string; api_key: string; key_at: string; last_error: Rec | null }

class Odoo {
  private uid = 0
  private dbName: string
  private mode: 'json2' | 'jsonrpc' | null = null
  private field?: 'datas' | 'raw'
  constructor(private c: Pick<Store, 'url' | 'db' | 'login' | 'api_key'>) { this.dbName = c.db }

  /** Only the classic API needs a database name. The server's own list first: Odoo.sh names look like mycompany-main-123456.
   *  Then the subdomain, which is the name on Odoo Online */
  private async findDb() {
    const list = await this.rpc('db', 'list', []).catch((e) => { if (e.code === 'unreachable' || e.code === 'bad-url') throw e; return [] })
    if (Array.isArray(list) && list.length === 1) return String(list[0])
    const h = new URL(this.c.url).hostname
    return h.endsWith('.odoo.com') ? h.split('.')[0] : ''
  }

  private async post(path: string, body: unknown, headers: Record<string, string> = {}) {
    try {
      const r = await fetch(this.c.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) })
      return { status: r.status, ok: r.ok, text: await r.text() }
    } catch (e) {
      throw new Fail('unreachable', 502, String((e as Error).message ?? e))
    }
  }

  private json2(model: string, method: string, body: Rec) {
    return this.post(`/json/2/${model}/${method}`, body, { Authorization: `bearer ${this.c.api_key}`, ...(this.dbName ? { 'X-Odoo-Database': this.dbName } : {}) })
  }

  private async rpc(service: string, method: string, args: unknown[]) {
    const r = await this.post('/jsonrpc', { jsonrpc: '2.0', method: 'call', id: 1, params: { service, method, args } })
    if (r.status === 413) throw new Fail('too-big', 413)
    let j: Rec
    try { j = JSON.parse(r.text) } catch { throw r.status >= 500 ? new Fail('unreachable', 502, `HTTP ${r.status}`) : new Fail('bad-url') }
    if (j?.error) {
      const msg = String(j.error.data?.message ?? j.error.message ?? '')
      if (service === 'common' && /database|KeyError/i.test(msg)) throw new Fail('bad-db', 400, msg)
      if (/^access denied$/i.test(msg.trim()) || /AccessDenied/.test(String(j.error.data?.name))) throw new Fail('bad-login', 502, msg)
      throw new Fail('odoo-error', 502, msg.slice(0, 300))
    }
    return j?.result
  }

  private async connect() {
    const r = await this.json2('res.users', 'context_get', {})
    if (r.ok && r.text.trim().startsWith('{')) { this.mode = 'json2'; return }
    // some servers answer 401 on unknown routes too: only Odoo's own JSON counts
    if ((r.status === 401 || r.status === 403) && r.text.trim().startsWith('{')) throw new Fail('bad-login', 502, r.text.slice(0, 200))
    if (r.status >= 500) throw new Fail('unreachable', 502, `HTTP ${r.status}`)
    if (!this.dbName) this.dbName = await this.findDb()
    if (!this.dbName) throw new Fail('need-db')
    const uid = await this.rpc('common', 'login', [this.dbName, this.c.login, this.c.api_key]).catch((e) => { throw e.code === 'bad-db' && !this.c.db ? new Fail('need-db') : e })
    if (!uid) throw new Fail('bad-login', 502)
    this.uid = uid
    this.mode = 'jsonrpc'
  }

  /** `pos` are the arguments the classic API wants by position; JSON-2 takes the same ones by name */
  private async call(method: string, pos: Rec, named: Rec) {
    if (!this.mode) await this.connect()
    if (this.mode === 'jsonrpc') return this.rpc('object', 'execute_kw', [this.dbName, this.uid, this.c.api_key, 'ir.attachment', method, Object.values(pos), named])
    const r = await this.json2('ir.attachment', method, { ...pos, ...named })
    if (r.ok) return JSON.parse(r.text)
    if (r.status === 401) throw new Fail('bad-login', 502, r.text.slice(0, 200))
    if (r.status === 413) throw new Fail('too-big', 413)
    let msg = `HTTP ${r.status}`
    try { msg = String(JSON.parse(r.text).message ?? msg) } catch { /* not json */ }
    throw r.status >= 502 ? new Fail('unreachable', 502, msg) : new Fail('odoo-error', 502, msg.slice(0, 300))
  }

  /** where the bytes are: `datas` up to Odoo 19. Odoo 20 dropped it: `raw` takes base64 and comes back as {content, size} */
  private async bytesField(): Promise<'datas' | 'raw'> {
    return this.field ??= (await this.call('fields_get', { allfields: ['datas', 'raw'] }, { attributes: ['type'] }))?.datas ? 'datas' : 'raw'
  }

  async add(name: string, mimetype: string, description: string, bytes: Uint8Array): Promise<number> {
    // without image_no_postprocess Odoo shrinks photos to 1920 pixels and saves them again at a lower quality
    const ids = await this.call('create', { vals_list: [{ name, mimetype, description, [await this.bytesField()]: Buffer.from(bytes).toString('base64') }] }, { context: { image_no_postprocess: true } })
    const id = Number(Array.isArray(ids) ? ids[0] : ids)
    if (!id) throw new Fail('odoo-error', 502, 'no id')
    return id
  }
  async find(id: number, fields: string[]): Promise<Rec | null> {
    return (await this.call('search_read', {}, { domain: [['id', '=', id]], fields, limit: 1 }))[0] ?? null
  }
  async read(id: number): Promise<Uint8Array<ArrayBuffer> | null> {
    const field = await this.bytesField(), value = (await this.find(id, [field]))?.[field]
    const text = typeof value === 'string' ? value : value?.content
    return text ? new Uint8Array(Buffer.from(text, 'base64')) : null
  }
  async remove(id: number) {
    if (await this.find(id, ['name'])) await this.call('unlink', { ids: [id] }, {})
  }
}

/* ---------- the list ---------- */

async function getStore(companyId: string): Promise<Store | null> {
  const { data, error } = await db().from('file_stores').select('*').eq('company_id', companyId).maybeSingle()
  if (error) throw new Fail('no-table', 500, error.message)
  return data
}

/** Runs one piece of Odoo work. A failure is kept for the settings page, and a refused key alerts the owner once a day */
async function using<T>(store: Store, work: (o: Odoo) => Promise<T>): Promise<T> {
  try {
    const r = await work(new Odoo(store))
    if (store.last_error) await db().from('file_stores').update({ last_error: null }).eq('company_id', store.company_id)
    return r
  } catch (e) {
    if (e instanceof Fail && e.code !== 'too-big') {
      const at = new Date().toISOString()
      await db().from('file_stores').update({ last_error: { at, error: e.code, detail: e.detail } }).eq('company_id', store.company_id)
      if (e.code === 'bad-login') await tellOwner(store.company_id, at)
    }
    throw e
  }
}

async function tellOwner(companyId: string, at: string) {
  const { data: o } = await db().from('workspace_members').select('email').eq('role', 'owner').maybeSingle()
  const { data: us } = await db().from('records').select('data').eq('kind', 'users').eq('deleted', false)
  const owner = (us ?? []).find((u) => o?.email && String(u.data.email ?? '').toLowerCase() === o.email)?.data
  if (owner) await alert([{ id: `filekey:${companyId}:${at.slice(0, 10)}`, userId: owner.id, companyId, kind: 'system', title: 'مرفقات المهام وقفت', body: 'أودو رفض مفتاح الربط، غالبًا مدته خلصت. اعمل مفتاح جديد وحطه من الإعدادات.', at, read: false }])
}
async function alert(list: Rec[]) {
  if (!list.length) return
  const { error } = await db().from('records').upsert(list.map((n) => ({ kind: 'notifications', id: n.id, data: n, deleted: false })), { onConflict: 'kind,id', ignoreDuplicates: true })
  if (error) console.error('alert failed', error)
}

const caller = (req: Request) => createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } })

/** the task's files as this person sees them. Refused when they don't see the task */
async function rights(req: Request, task: string): Promise<Rec> {
  const { data, error } = await caller(req).rpc('task_files_of', { p_task: task })
  if (error) throw error.code === '42501' ? new Fail('forbidden', 403) : new Fail('failed', 500, error.message)
  return data
}

// deno-lint-ignore no-control-regex
const cleanName = (s: string) => [...s.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]/g, ' ').replace(/\s+/g, ' ').trim() || 'ملف'].slice(-180).join('')
const cleanMime = (s: string) => /^[\w.+-]+\/[\w.+-]+/.exec(s)?.[0].toLowerCase() ?? 'application/octet-stream'

async function add(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > MAX + 64 * 1024) throw new Fail('too-big', 413)
  let form: FormData
  try { form = await req.formData() } catch { throw new Fail('bad-form') }
  const taskId = String(form.get('task') ?? '')
  const file = form.get('file')
  if (!taskId || !(file instanceof Blob)) throw new Fail('bad-form')
  if (!file.size) throw new Fail('empty')
  if (file.size > MAX) throw new Fail('too-big', 413)
  const r = await rights(req, taskId)
  if (!r.canAdd || !r.me) throw new Fail('forbidden', 403)
  const { data: row } = await db().from('records').select('data').eq('kind', 'tasks').eq('id', taskId).maybeSingle()
  const task = row?.data
  const store = task && await getStore(task.companyId)
  if (!store) throw new Fail('not-configured', 409)
  const { data: who } = await db().from('records').select('data').eq('kind', 'users').eq('id', r.me).maybeSingle()

  const name = cleanName((file as File).name ?? ''), mime = cleanMime(file.type)
  await using(store, async (odoo) => {
    const odooId = await odoo.add(name, mime, `مدار · ${task.title} · ${who?.data.name ?? ''}`, new Uint8Array(await file.arrayBuffer()))
    try {
      // on the list only once Odoo says it holds the whole file
      const saved = await odoo.find(odooId, ['file_size'])
      if (saved?.file_size !== file.size) throw new Fail('odoo-error', 502, `size ${saved?.file_size} of ${file.size}`)
      const { error } = await db().from('task_files').insert({ task_id: taskId, company_id: store.company_id, name, mime, size: file.size, uploaded_by: r.me, odoo_id: odooId })
      if (error) throw new Fail('save-failed', 500, error.message)
    } catch (e) {
      await odoo.remove(odooId).catch((x) => console.error('left in Odoo', odooId, x))
      throw e
    }
  })

  // one alert for a batch of files, not one each
  const now = new Date(), slot = Math.floor(+now / 600e3)
  await alert([...new Set([task.assigneeId, task.creatorId])].filter((u) => u && u !== r.me).map((u) => ({
    id: `file:${taskId}:${r.me}:${slot}:${u}`, userId: u, companyId: task.companyId, kind: 'comment', title: `${who?.data.name ?? ''} ${who?.data.gender === 'f' ? 'رفعت' : 'رفع'} ملف على "${task.title}"`, body: name, taskId, at: now.toISOString(), read: false,
  })))
  return json(await rights(req, taskId))
}

async function one(req: Request, body: Rec) {
  const task = String(body.task ?? ''), id = String(body.id ?? '')
  const seen = (await rights(req, task)).files.find((f: Rec) => f.id === id)
  if (!seen) throw new Fail('gone', 404)
  const { data: file } = await db().from('task_files').select('*').eq('id', id).maybeSingle()
  const store = file && await getStore(file.company_id)
  if (!store) throw new Fail('not-configured', 409)
  return { seen, file, store }
}

async function handle(req: Request): Promise<Response> {
  if (req.headers.get('content-type')?.startsWith('multipart/form-data')) return add(req)
  let body: Rec
  try { body = await req.json() } catch { throw new Fail('bad-json') }
  const action = String(body.action ?? '')

  if (action === 'get') {
    const { file, store } = await one(req, body)
    const bytes = await using(store, (o) => o.read(file.odoo_id))
    if (!bytes) throw new Fail('gone', 404)
    // always as plain bytes: the app decides what is safe to show
    return new Response(bytes, { headers: { ...cors, 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } })
  }
  if (action === 'remove') {
    const { seen, file, store } = await one(req, body)
    if (!seen.canDelete) throw new Fail('forbidden', 403)
    await using(store, (o) => o.remove(file.odoo_id))
    const { error } = await db().from('task_files').delete().eq('id', file.id)
    if (error) throw new Fail('save-failed', 500, error.message)
    return json(await rights(req, String(body.task)))
  }

  const { data: owner } = await caller(req).rpc('is_owner')
  if (owner !== true) throw new Fail('owner-only', 403)
  const shown = async () => {
    const { data, error } = await db().from('file_stores').select('*')
    if (error) throw new Fail('no-table', 500, error.message)
    return json({ stores: (data as Store[]).map((s) => ({ companyId: s.company_id, url: s.url, db: s.db, login: s.login, keyAt: s.key_at, lastError: s.last_error })) })
  }
  if (action === 'status') return shown()

  const companyId = String(body.companyId ?? '')
  if (!companyId) throw new Fail('missing')
  if (action === 'disconnect') {
    await db().from('file_stores').delete().eq('company_id', companyId)
    return shown()
  }
  if (action === 'configure') {
    const old = await getStore(companyId)
    let url = String(body.url ?? '').trim()
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url
    // the key and the files travel over it
    try { url = new URL(url.replace(/^http:/i, 'https:')).origin } catch { throw new Fail('bad-url') }
    const typed = String(body.apiKey ?? '').trim()
    const next = { company_id: companyId, url, db: String(body.db ?? '').trim(), login: String(body.login ?? '').trim(), api_key: typed || old?.api_key || '' }
    if (!next.login || !next.api_key) throw new Fail('missing')
    // a saved key only ever goes to the address it was typed for
    if (!typed && old!.url !== url) throw new Fail('missing')
    const odoo = new Odoo(next)
    const probe = new TextEncoder().encode(`madar ${crypto.randomUUID()}`)
    const id = await odoo.add('madar-test.txt', 'text/plain', 'مدار: تجربة الربط', probe)
    const back = await odoo.read(id)
    await odoo.remove(id)
    if (!back || Buffer.compare(back, probe)) throw new Fail('odoo-error', 502, 'the test file came back different')
    // files already on tasks must still open: same Odoo, and an account that can read them
    const { data: last } = await db().from('task_files').select('odoo_id,name,size').eq('company_id', companyId).order('at', { ascending: false }).limit(1).maybeSingle()
    if (last) {
      const f = await odoo.find(last.odoo_id, ['name', 'file_size'])
      if (f?.name !== last.name || f?.file_size !== last.size) throw new Fail('other-odoo', 409)
    }
    const now = new Date().toISOString()
    const { error } = await db().from('file_stores').upsert({ ...next, key_at: typed ? now : old!.key_at, last_error: null, updated_at: now }, { onConflict: 'company_id' })
    if (error) throw new Fail('save-failed', 500, error.message)
    return shown()
  }
  throw new Fail('bad-action')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    return await handle(req)
  } catch (e) {
    if (e instanceof Fail) {
      if (e.detail) console.error(e.code, e.detail)
      return json({ error: e.code }, e.status)
    }
    console.error(e)
    return json({ error: 'failed' }, 500)
  }
})
