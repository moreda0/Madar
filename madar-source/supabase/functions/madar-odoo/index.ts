// مدار: attendance from Odoo (Supabase Edge Function "madar-odoo", JWT verification OFF).
//
// Each Madar company can have its own Odoo database. From each one it pulls check-ins/outs
// (hr.attendance), approved time off (hr.leave) and public holidays (resource.calendar.leaves),
// matches each Odoo employee to a Madar person (picked by the owner, then email, phone and name,
// never on a value two people share), decides late / left early from that company's hours, and saves them as normal Madar records, so they
// count in the monthly commitment score.
//
//   {tick: true}                                            Cron, every 10 minutes (supabase/odoo.sql): every connection
//   {action: 'status'}                                      admins: their own companies' connections and last results (never a key)
//   {action: 'sync', companyId}                             that company's admin: pull now
//   {action: 'configure', companyId, url, db, login, apiKey, tz?, since?, odooCompanyId?}   owner: test + save, then pull
//   {action: 'link', companyId, employeeId, userId}         owner: this Odoo employee is that Madar person ('' = nobody, null = forget)
//   {action: 'resync', companyId}                           owner: pull the whole history again
//   {action: 'disconnect', companyId}                       owner: forget the connection (imported days stay)
//
// Works with Odoo Online and self-hosted. Tries Odoo's JSON-2 API (Odoo 19+) first and falls
// back to the classic /jsonrpc API. Odoo Online only opens its API on the Custom plan.
import { createClient } from 'npm:@supabase/supabase-js@2'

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

/* ---------- Odoo client ---------- */

interface Cfg { company_id: string; url: string; db: string; login: string; api_key: string; tz: string; cursor: string | null; since: string | null; links?: Record<string, string> | null; last_sync: string | null; last_result: Rec | null; odoo_company_id: number | null }

class Odoo {
  mode: 'json2' | 'jsonrpc' | null = null
  uid = 0
  constructor(private c: Pick<Cfg, 'url' | 'db' | 'login' | 'api_key'>) {}

  private get base() { return this.c.url.replace(/\/+$/, '') }
  private get dbName() {
    if (this.c.db) return this.c.db
    // Odoo Online: the database is the subdomain (mycompany.odoo.com -> mycompany)
    const h = new URL(this.base).hostname
    return h.endsWith('.odoo.com') ? h.split('.')[0] : ''
  }

  private async post(path: string, body: unknown, headers: Record<string, string> = {}) {
    let r: Response
    try {
      r = await fetch(this.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(45000) })
    } catch (e) {
      throw new Fail('unreachable', 502, String((e as Error).message ?? e))
    }
    return r
  }

  private async rpc(service: string, method: string, args: unknown[]) {
    const r = await this.post('/jsonrpc', { jsonrpc: '2.0', method: 'call', id: Date.now(), params: { service, method, args } })
    if (r.status === 404) throw new Fail('bad-url', 400)
    const text = await r.text()
    let j: Rec
    try { j = JSON.parse(text) } catch { throw new Fail('bad-url', 400, text.slice(0, 200)) }
    if (j.error) {
      const msg = String(j.error.data?.message ?? j.error.message ?? '')
      if (/access denied|AccessDenied|invalid.*(login|password)/i.test(msg)) throw new Fail('bad-login', 401, msg)
      if (/database.*(not exist|does not)|KeyError/i.test(msg)) throw new Fail('bad-db', 400, msg)
      throw new Fail('odoo-error', 502, msg)
    }
    return j.result
  }

  async connect() {
    // JSON-2 (Odoo 19+): bearer API key, named arguments
    const h: Record<string, string> = { Authorization: `bearer ${this.c.api_key}` }
    if (this.dbName) h['X-Odoo-Database'] = this.dbName
    const r = await this.post('/json/2/res.users/context_get', {}, h)
    if (r.ok) { this.mode = 'json2'; return }
    if (r.status === 401 || r.status === 403) {
      const t = await r.text()
      // some servers answer 401 on unknown routes too; only trust it when it is Odoo's JSON
      if (/"name"|access|denied|unauthorized/i.test(t) && t.trim().startsWith('{')) throw new Fail('bad-login', 401, t.slice(0, 200))
    }
    // classic external API
    if (!this.dbName) throw new Fail('need-db', 400)
    const uid = await this.rpc('common', 'login', [this.dbName, this.c.login, this.c.api_key])
    if (!uid) throw new Fail('bad-login', 401)
    this.uid = uid
    this.mode = 'jsonrpc'
  }

  /** model method with named arguments, e.g. call('hr.attendance', 'search_read', {domain, fields}) */
  async call(model: string, method: string, params: Rec) {
    if (!this.mode) await this.connect()
    if (this.mode === 'json2') {
      const h: Record<string, string> = { Authorization: `bearer ${this.c.api_key}` }
      if (this.dbName) h['X-Odoo-Database'] = this.dbName
      const r = await this.post(`/json/2/${model}/${method}`, params, h)
      const text = await r.text()
      if (!r.ok) {
        let msg = text.slice(0, 300)
        try { const j = JSON.parse(text); msg = String(j.message ?? j.error?.message ?? msg) } catch { /* not json */ }
        if (r.status === 401) throw new Fail('bad-login', 401, msg)
        if (r.status === 404 && /model|not found/i.test(msg)) throw new Fail('no-model', 404, msg)
        throw new Fail('odoo-error', 502, msg)
      }
      return JSON.parse(text)
    }
    try {
      return await this.rpc('object', 'execute_kw', [this.dbName, this.uid, this.c.api_key, model, method, [], params])
    } catch (e) {
      if (e instanceof Fail && /doesn't exist|does not exist|Object .* doesn't/i.test(e.detail)) throw new Fail('no-model', 404, e.detail)
      throw e
    }
  }

  /** the fields of `wanted` this Odoo version has: they differ between versions, and asking for a missing one fails the whole call */
  async fields(model: string, wanted: string[]) {
    const have: Rec = await this.call(model, 'fields_get', { attributes: ['type'] })
    return wanted.filter((f) => f in have)
  }

  async searchReadAll(model: string, domain: unknown[], fields: string[], context: Rec, order = 'id asc', cap = 20000) {
    const out: Rec[] = []
    for (let offset = 0; offset < cap; offset += 500) {
      const page: Rec[] = await this.call(model, 'search_read', { domain, fields, offset, limit: 500, order, context })
      out.push(...page)
      if (page.length < 500) break
    }
    return out
  }
}

/* ---------- helpers ---------- */

/** Odoo keeps datetimes in UTC as "YYYY-MM-DD HH:MM:SS" */
const fromOdoo = (s: string | false | null) => (s ? new Date(s.replace(' ', 'T') + 'Z').toISOString() : undefined)
const toOdoo = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ')

/** same content, whatever order the keys come in (the database reorders them) */
const canon = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))

/** local wall-clock of an instant in a timezone */
function local(iso: string, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) }
}
/** The shift a check-in belongs to: its day, and minutes from midnight of that day. A shift that ends before it starts finishes the next day */
function shiftOf(company: Rec, checkIn: string, tz: string) {
  const start = hm(company.workStart, 540), end = hm(company.workEnd, 1020)
  const l = local(checkIn, tz)
  const night = end <= start
  const fromYesterday = night && l.min < end
  const day = fromYesterday ? new Date(Date.parse(l.date) - 864e5).toISOString().slice(0, 10) : l.date
  const mins = (iso: string) => { const x = local(iso, tz); return (Date.parse(x.date) - Date.parse(day)) / 60e3 + x.min }
  return { day, start, end: night ? end + 1440 : end, mins }
}
const hm = (s: string | undefined, d: number) => { const m = /^(\d{1,2}):(\d{2})/.exec(s ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : d }

function normPhone(p?: string | false) {
  let s = String(p || '').replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/\D/g, '')
  if (s.startsWith('00')) s = s.slice(2)
  if (s.length === 11 && s.startsWith('01')) s = '2' + s
  return s
}
const normName = (s?: string | false) =>
  String(s || '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim()
const m2o = (v: unknown): [number, string] | null => (Array.isArray(v) && v.length ? [Number(v[0]), String(v[1] ?? '')] : null)

/** Odoo keeps 0 for "no place" */
const place = (lat: unknown, lng: unknown) => (Number(lat) || Number(lng) ? { lat: Number(lat), lng: Number(lng) } : undefined)

/** 8.5 -> "08:30" */
const clock = (h: number) => { const m = Math.min(Math.round(h * 60), 1439); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }

/**
 * Odoo employee id -> Madar person. What the owner picked wins; then email (work email or Odoo login), phone and name.
 * A value counts only when one person on each side has it, and nobody in Madar gets two employees:
 * a wrong match would put someone's attendance on a colleague, so in doubt it stays unmatched for the owner to pick.
 */
function matchPeople(employees: Rec[], team: Rec[], links: Record<string, string>) {
  const out = new Map<number, Rec>()
  const taken = new Set<string>()
  const byId = new Map(team.map((u) => [u.id, u]))
  for (const e of employees) {
    const u = byId.get(links[e.id])
    if (u) { out.set(e.id, u); taken.add(u.id) }
  }
  const email = (s: unknown) => String(s || '').toLowerCase().trim()
  const phone = (s: string | false | undefined) => { const p = normPhone(s); return p.length >= 9 ? p.slice(-9) : '' }
  const keys: [(e: Rec) => string[], (u: Rec) => string][] = [
    [(e) => [email(e.work_email), email(e.login)], (u) => email(u.email)],
    [(e) => [phone(e.mobile_phone), phone(e.work_phone)], (u) => phone(u.phone)],
    [(e) => [normName(e.name)], (u) => normName(u.name)],
  ]
  // people who left Odoo come after the ones still there, so an old duplicate card doesn't block the current one
  for (const active of [true, false]) {
    const list = employees.filter((e) => (e.active !== false) === active)
    for (const [ofEmp, ofUser] of keys) {
      const emps = new Map<string, Rec[]>(), users = new Map<string, Rec[]>()
      for (const e of list) for (const k of new Set(ofEmp(e))) if (k) emps.set(k, [...(emps.get(k) ?? []), e])
      for (const u of team) { const k = ofUser(u); if (k) users.set(k, [...(users.get(k) ?? []), u]) }
      const found = new Map<string, Rec[]>()
      for (const [k, es] of emps) {
        const us = users.get(k)
        if (es.length !== 1 || us?.length !== 1 || out.has(es[0].id) || es[0].id in links || taken.has(us[0].id)) continue
        found.set(us[0].id, [...new Set([...(found.get(us[0].id) ?? []), es[0]])])
      }
      for (const [id, es] of found) if (es.length === 1) { out.set(es[0].id, byId.get(id)!); taken.add(id) }
    }
  }
  return out
}

/** the company's usual week in Odoo, offered to the owner to copy into Madar. Never applied on its own: many leave Odoo's default there */
async function readSchedule(odoo: Odoo, companyId: number, employees: Rec[], context: Rec) {
  const [co]: Rec[] = await odoo.call('res.company', 'search_read', { domain: [['id', '=', companyId]], fields: ['resource_calendar_id'], context })
  const cal = m2o(co?.resource_calendar_id)
  if (!cal) return null
  const fields = await odoo.fields('resource.calendar.attendance', ['dayofweek', 'hour_from', 'hour_to', 'day_period', 'display_type'])
  const lines = (await odoo.searchReadAll('resource.calendar.attendance', [['calendar_id', '=', cal[0]]], fields, context)).filter((l) => l.day_period !== 'lunch' && !l.display_type && l.hour_to > l.hour_from)
  const days = new Map<number, [number, number]>()
  for (const l of lines) {
    const d = (Number(l.dayofweek) + 1) % 7 // Odoo's 0 is Monday, Madar's is Sunday
    if (!Number.isInteger(d)) return null
    const x = days.get(d)
    days.set(d, [Math.min(x?.[0] ?? 24, l.hour_from), Math.max(x?.[1] ?? 0, l.hour_to)])
  }
  if (!days.size) return null
  const usual = (xs: number[]) => xs.reduce((a, b) => (xs.filter((x) => x === b).length > xs.filter((x) => x === a).length ? b : a))
  const spans = [...days.values()]
  return {
    name: cal[1], from: clock(usual(spans.map((x) => x[0]))), to: clock(usual(spans.map((x) => x[1]))), days: [...days.keys()].sort(),
    /** the days don't all have the same hours */
    mixed: spans.some((x) => x[0] !== spans[0][0] || x[1] !== spans[0][1]),
    /** people Odoo puts on another schedule: Madar judges everyone by the company's one */
    others: employees.filter((e) => e.active !== false && m2o(e.resource_calendar_id) && m2o(e.resource_calendar_id)![0] !== cal[0]).map((e) => e.name).slice(0, 50),
  }
}

async function load(kind: string, idLike?: string): Promise<Rec[]> {
  const out: Rec[] = []
  for (let from = 0; ; from += 1000) {
    let q = db().from('records').select('data').eq('kind', kind).eq('deleted', false)
    if (idLike) q = q.like('id', idLike)
    const { data, error } = await q.range(from, from + 999)
    if (error) throw error
    out.push(...data.map((r) => r.data))
    if (data.length < 1000) return out
  }
}

async function getCfg(companyId: string): Promise<Cfg | null> {
  const { data, error } = await db().from('odoo_connections').select('*').eq('company_id', companyId).maybeSingle()
  if (error) throw new Fail('no-table', 500, error.message)
  return data as Cfg | null
}
async function allCfgs(): Promise<Cfg[]> {
  const { data, error } = await db().from('odoo_connections').select('*')
  if (error) throw new Fail('no-table', 500, error.message)
  return (data ?? []) as Cfg[]
}

/* ---------- the pull: one Odoo database -> one Madar company ---------- */

async function sync(cfg: Cfg, full = false) {
  const odoo = new Odoo(cfg)
  await odoo.connect()
  const tz = cfg.tz || 'Africa/Cairo'
  const since = cfg.since ? new Date(cfg.since + 'T00:00:00Z') : (() => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 2, 1); d.setUTCHours(0, 0, 0, 0); return d })()
  const sinceStr = toOdoo(since)
  const cid = cfg.company_id
  const pre = `odoo_${cid}_`

  const oCompanies: Rec[] = await odoo.call('res.company', 'search_read', { domain: [], fields: ['name'], context: {} })
  const context = { allowed_company_ids: oCompanies.map((c) => c.id), tz, active_test: false }
  // one Odoo database can hold several companies: only the chosen one feeds this Madar company
  const only = cfg.odoo_company_id
  const empFields = await odoo.fields('hr.employee', ['name', 'active', 'work_email', 'mobile_phone', 'work_phone', 'company_id', 'user_id', 'resource_calendar_id'])
  const employees = await odoo.searchReadAll('hr.employee', only ? [['company_id', '=', only]] : [], empFields, context)
  const notes: string[] = []
  try {
    const ids = employees.map((e) => m2o(e.user_id)?.[0]).filter(Boolean)
    const logins = new Map((await odoo.searchReadAll('res.users', [['id', 'in', ids]], ['login'], context)).map((u) => [u.id, u.login]))
    for (const e of employees) e.login = logins.get(m2o(e.user_id)?.[0] ?? 0)
  } catch (e) { notes.push('logins: ' + (e as Error).message) }

  const [users, memberships, companies, units, existing, existingLeaves] = await Promise.all([
    load('users'), load('memberships'), load('companies'), load('units'), load('attendance', `${pre}%`), load('leaves', `${pre}%`),
  ])
  const company = companies.find((c) => c.id === cid)
  if (!company) throw new Fail('no-company', 404)

  const inCo = new Set(memberships.filter((m) => m.companyId === cid).map((m) => m.userId))
  const empUser = matchPeople(employees, users.filter((u) => inCo.has(u.id)), cfg.links ?? {})

  // ---- check-ins / outs
  const domain = !full && cfg.cursor ? [['write_date', '>=', cfg.cursor]] : [['check_in', '>=', sinceStr]]
  const attFields = await odoo.fields('hr.attendance', ['employee_id', 'check_in', 'check_out', 'write_date', 'in_mode', 'state', 'in_latitude', 'in_longitude', 'out_latitude', 'out_longitude'])
  // the times people really came: not the one-second entries Odoo adds for an absent day (Absence Management), nor refused ones
  const real: unknown[] = [...(attFields.includes('in_mode') ? [['in_mode', '!=', 'technical']] : []), ...(attFields.includes('state') ? [['state', '!=', 'refused']] : [])]
  const atts = await odoo.searchReadAll('hr.attendance', [...domain, ...real], attFields, context, 'write_date asc, id asc')

  const old = new Map(existing.map((a) => [a.id, a]))
  const current = new Map(old)
  const touched = new Set<string>() // only days that changed are judged again, so new working hours don't rewrite old months
  const rows: { kind: string; id: string; data: Rec; deleted: boolean }[] = []
  let cursor = cfg.cursor ?? ''
  let added = 0, changed = 0
  const grace = Number(company.graceMinutes ?? 0)
  for (const a of atts) {
    if (a.write_date && a.write_date > cursor) cursor = a.write_date
    const ref = m2o(a.employee_id)
    const user = ref && empUser.get(ref[0])
    const was = old.get(`${pre}${a.id}`)
    if (was && was.userId !== user?.id) {
      // it was on someone else (or on nobody we know now): that person's day is judged again without it
      touched.add(`${was.userId} ${shiftOf(company, was.checkInAt, tz).day}`)
      if (!user) { rows.push({ kind: 'attendance', id: was.id, data: was, deleted: true }); current.delete(was.id) }
    }
    if (!user) continue
    const checkInAt = fromOdoo(a.check_in)!
    const checkOutAt = fromOdoo(a.check_out)
    const id = `${pre}${a.id}`
    const prev = was && was.userId === user.id ? was : undefined
    if (was) touched.add(`${was.userId} ${shiftOf(company, was.checkInAt, tz).day}`)
    const data: Rec = { ...(prev ?? {}), id, userId: user.id, companyId: cid, checkInAt, method: 'odoo', late: prev?.late ?? false, earlyLeave: prev?.earlyLeave ?? false, plannedTaskIds: prev?.plannedTaskIds ?? [], odooId: a.id }
    if (checkOutAt) data.checkOutAt = checkOutAt; else delete data.checkOutAt
    // Odoo falls back to the network's rough place when GPS is refused, and doesn't say which one it kept.
    // So the place is only shown: nobody is called outside the workplace because of it
    const at = place(a.in_latitude, a.in_longitude), out = checkOutAt && place(a.out_latitude, a.out_longitude)
    if (at) data.location = at; else delete data.location
    if (out) data.locationOut = out; else delete data.locationOut
    current.set(id, data)
    touched.add(`${user.id} ${shiftOf(company, checkInAt, tz).day}`)
  }

  // ---- days deleted in Odoo during the last 40 days
  const win = new Date(Date.now() - 40 * 864e5)
  const liveIds = new Set<number>(await odoo.call('hr.attendance', 'search', { domain: [['check_in', '>=', toOdoo(win)], ...real], context }))
  let removed = 0
  for (const a of existing) {
    if (current.has(a.id) && Date.parse(a.checkInAt) >= +win && !liveIds.has(Number(a.odooId))) {
      rows.push({ kind: 'attendance', id: a.id, data: a, deleted: true })
      current.delete(a.id)
      touched.add(`${a.userId} ${shiftOf(company, a.checkInAt, tz).day}`)
      removed++
    }
  }

  // ---- late and early leave are per day: a break in the middle is neither
  const days = new Map<string, Rec[]>()
  for (const a of current.values()) { const k = `${a.userId} ${shiftOf(company, a.checkInAt, tz).day}`; days.set(k, [...(days.get(k) ?? []), a]) }
  const lateNow: Rec[] = []
  for (const [day, list] of days) {
    if (!touched.has(day)) continue
    list.sort((a, b) => a.checkInAt.localeCompare(b.checkInAt))
    list.forEach((a, i) => {
      const s = shiftOf(company, a.checkInAt, tz)
      const data = { ...a, late: i === 0 && s.mins(a.checkInAt) > s.start + grace, earlyLeave: i === list.length - 1 && !!a.checkOutAt && s.mins(a.checkOutAt) < s.end - grace }
      const prev = old.get(a.id)
      if (prev && canon(prev) === canon(data)) return
      rows.push({ kind: 'attendance', id: a.id, data, deleted: false })
      if (prev) changed++
      else { added++; if (data.late && Date.now() - Date.parse(a.checkInAt) < 3 * 3600e3) lateNow.push(data) }
    })
  }

  // ---- approved time off + public holidays (so those days aren't counted as absence)
  const leaveRows: Rec[] = []
  try {
    const leaves = await odoo.searchReadAll('hr.leave', [['state', '=', 'validate'], ['date_to', '>=', sinceStr]], ['employee_id', 'date_from', 'date_to', 'holiday_status_id'], context)
    for (const l of leaves) {
      const ref = m2o(l.employee_id)
      const user = ref && empUser.get(ref[0])
      if (user) leaveRows.push({ id: `${pre}leave_${l.id}`, userId: user.id, companyId: cid, from: fromOdoo(l.date_from), to: fromOdoo(l.date_to), type: m2o(l.holiday_status_id)?.[1] ?? 'إجازة', source: 'odoo' })
    }
  } catch (e) { notes.push(e instanceof Fail && e.code === 'no-model' ? 'no-time-off-app' : 'leaves: ' + (e as Error).message) }
  try {
    const hol = await odoo.searchReadAll('resource.calendar.leaves', [['resource_id', '=', false], ['date_to', '>=', sinceStr], ...(only ? [['company_id', 'in', [false, only]]] : [])], ['name', 'date_from', 'date_to'], context)
    for (const h of hol) leaveRows.push({ id: `${pre}hol_${h.id}`, companyId: cid, from: fromOdoo(h.date_from), to: fromOdoo(h.date_to), type: h.name || 'إجازة رسمية', holiday: true, source: 'odoo' })
  } catch (e) { notes.push('holidays: ' + (e as Error).message) }
  const oldLeaves = new Map(existingLeaves.map((l) => [l.id, l]))
  for (const l of leaveRows) {
    if (!l.from || !l.to) continue
    if (canon(oldLeaves.get(l.id)) !== canon(l)) rows.push({ kind: 'leaves', id: l.id, data: l, deleted: false })
    oldLeaves.delete(l.id)
  }
  for (const l of oldLeaves.values()) if (Date.parse(l.to) >= +since) rows.push({ kind: 'leaves', id: l.id, data: l, deleted: true })

  // ---- tell whoever is responsible about late arrivals that just happened: the person's managers up the tree, or the admins when there are none
  const leadsOf = (userId: string) => {
    const mine = memberships.filter((m) => m.companyId === cid)
    const role = (id: string) => mine.find((m) => m.userId === id)?.role
    const out = new Set<string>()
    const seen = new Set<string>()
    for (let u = units.find((x) => x.id === mine.find((m) => m.userId === userId)?.unitId); u && !seen.has(u.id); u = units.find((x) => x.id === u!.parentId)) {
      seen.add(u.id)
      if (u.managerId && role(u.managerId) && role(u.managerId) !== 'employee') out.add(u.managerId)
      for (const m of mine) if (m.role === 'manager' && m.unitId === u.id) out.add(m.userId)
      out.delete(userId)
      if (out.size) return out
    }
    for (const m of mine) if (m.role === 'admin' && m.userId !== userId) out.add(m.userId)
    return out
  }
  const nameOf = (id: string) => users.find((u) => u.id === id)?.name ?? ''
  for (const a of lateNow) {
    for (const lead of leadsOf(a.userId)) {
      const n = { id: `lateodoo:${a.id}:${lead}`, userId: lead, companyId: cid, kind: 'attendance', title: `${nameOf(a.userId)} ${users.find((u) => u.id === a.userId)?.gender === 'f' ? 'سجّلت' : 'سجّل'} حضور متأخر (أودو)`, body: `${company.short ?? ''} · الساعة ${new Date(a.checkInAt).toLocaleTimeString('ar-EG', { timeZone: tz, hour: 'numeric', minute: '2-digit' })}`, at: new Date().toISOString(), read: false }
      rows.push({ kind: 'notifications', id: n.id, data: n, deleted: false })
    }
  }

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db().from('records').upsert(rows.slice(i, i + 500), { onConflict: 'kind,id' })
    if (error) throw new Fail('save-failed', 500, error.message)
  }

  let schedule: Rec | null = null
  try { schedule = await readSchedule(odoo, only ?? oCompanies[0]?.id, employees, context) } catch (e) { notes.push('schedule: ' + (e as Error).message) }

  const card = (e: Rec) => ({ id: e.id, name: e.name, email: e.work_email || e.login || null })
  const links = cfg.links ?? {}
  const result = {
    at: new Date().toISOString(), mode: odoo.mode, full,
    odooCompanies: oCompanies.map((c) => c.name),
    odooCompanyList: oCompanies.map((c) => ({ id: c.id, name: c.name })),
    employees: employees.filter((e) => e.active !== false).length, matched: employees.filter((e) => e.active !== false && empUser.has(e.id)).length,
    unmatchedEmployees: employees.filter((e) => e.active !== false && !empUser.has(e.id) && !(e.id in links)).map(card).slice(0, 200),
    people: employees.filter((e) => e.active !== false && (empUser.has(e.id) || e.id in links)).map((e) => ({ ...card(e), userId: empUser.get(e.id)?.id ?? null, picked: e.id in links })).slice(0, 200),
    schedule,
    pulled: atts.length, added, changed, removed, leaves: leaveRows.length, notes,
  }
  await db().from('odoo_connections').update({ cursor: cursor || null, last_sync: result.at, last_result: result, since: cfg.since ?? since.toISOString().slice(0, 10) }).eq('company_id', cid)
  return result
}

/* ---------- requests ---------- */

/** the caller: the owner, or the companies they are an admin of */
async function who(req: Request): Promise<{ owner: boolean; companies: string[] }> {
  const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const [{ data: member }, { data: owner }, { data: companies }] = await Promise.all([sb.rpc('is_member'), sb.rpc('is_owner'), sb.rpc('admin_companies')])
  if (member !== true) throw new Fail('not-member', 403)
  return { owner: owner === true, companies: companies ?? [] }
}

const publicCfg = (c: Cfg, owner: boolean) => ({ companyId: c.company_id, url: c.url, ...(owner ? { db: c.db, login: c.login } : {}), odooCompanyId: c.odoo_company_id, tz: c.tz, since: c.since, lastSync: c.last_sync, lastResult: c.last_result })

async function syncSafe(cfg: Cfg, full = false) {
  try { return await sync(cfg, full) } catch (e) {
    const err = { at: new Date().toISOString(), error: e instanceof Fail ? e.code : 'failed', detail: e instanceof Fail ? e.detail : String(e) }
    await db().from('odoo_connections').update({ last_sync: err.at, last_result: { ...(cfg.last_result ?? {}), lastError: err } }).eq('company_id', cfg.company_id)
    throw e
  }
}

/** Odoo's keys expire (after three months at most), and attendance would just stop coming. Once a day, until it's fixed */
async function tellOwner(cfg: Cfg) {
  const { data } = await db().from('workspace_members').select('email').eq('role', 'owner')
  const emails = (data ?? []).map((m) => String(m.email).toLowerCase())
  const day = local(new Date().toISOString(), cfg.tz || 'Africa/Cairo').date
  const rows = (await load('users')).filter((u) => emails.includes(String(u.email ?? '').toLowerCase())).map((u) => {
    const n = { id: `odookey:${cfg.company_id}:${day}:${u.id}`, userId: u.id, companyId: cfg.company_id, kind: 'attendance', title: 'الحضور واقف: أودو رفض الدخول', body: 'غالبًا مفتاح أودو انتهى. اعمل مفتاح جديد وحطه من الإعدادات.', at: new Date().toISOString(), read: false }
    return { kind: 'notifications', id: n.id, data: n, deleted: false }
  })
  if (rows.length) await db().from('records').upsert(rows, { onConflict: 'kind,id', ignoreDuplicates: true })
}

async function handle(req: Request) {
  let body: Rec
  try { body = await req.json() } catch { throw new Fail('bad-json') }

  if (body.tick) {
    const out: Rec = {}
    for (const cfg of await allCfgs()) {
      if (cfg.last_sync && Date.now() - Date.parse(cfg.last_sync) < 4 * 60e3) { out[cfg.company_id] = 'recent'; continue }
      try { const r = await syncSafe(cfg); out[cfg.company_id] = { added: r.added, changed: r.changed } } catch (e) {
        out[cfg.company_id] = { error: (e as Error).message }
        if (e instanceof Fail && e.code === 'bad-login') await tellOwner(cfg)
      }
    }
    return out
  }

  const me = await who(req)
  const action = String(body.action ?? 'status')
  if (action === 'status') return { connections: (await allCfgs()).filter((c) => me.owner || me.companies.includes(c.company_id)).map((c) => publicCfg(c, me.owner)) }

  const companyId = String(body.companyId ?? '')
  if (!companyId) throw new Fail('missing-company')
  if (!me.owner && !me.companies.includes(companyId)) throw new Fail('forbidden', 403)
  const need = async () => { const c = await getCfg(companyId); if (!c) throw new Fail('not-configured', 409); return c }
  const done = async (r: Rec) => ({ ...publicCfg((await getCfg(companyId))!, me.owner), lastResult: r })

  if (action === 'sync') return done(await syncSafe(await need()))
  if (!me.owner) throw new Fail('owner-only', 403)

  if (action === 'configure') {
    const old = await getCfg(companyId)
    let url = String(body.url ?? '').trim()
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url
    try { url = new URL(url).origin } catch { throw new Fail('bad-url') }
    const next = {
      company_id: companyId,
      url,
      db: String(body.db ?? '').trim(),
      login: String(body.login ?? '').trim(),
      api_key: String(body.apiKey ?? '').trim() || old?.api_key || '',
      tz: String(body.tz ?? old?.tz ?? 'Africa/Cairo'),
      since: /^\d{4}-\d{2}-\d{2}$/.test(String(body.since ?? '')) ? String(body.since) : old?.since ?? null,
      odoo_company_id: 'odooCompanyId' in body ? Number(body.odooCompanyId) || null : old?.odoo_company_id ?? null,
    }
    if (!next.login || !next.api_key) throw new Fail('missing')
    await new Odoo(next).connect() // throws bad-login / bad-url / need-db
    const samePlace = !!old && old.url === next.url && old.db === next.db
    const same = samePlace && old!.odoo_company_id === next.odoo_company_id && old!.since === next.since
    const { error } = await db().from('odoo_connections').upsert({ ...next, cursor: same ? old!.cursor : null, links: samePlace ? old!.links ?? {} : {}, updated_at: new Date().toISOString() }, { onConflict: 'company_id' })
    if (error) throw new Fail('save-failed', 500, error.message)
    return done(await syncSafe((await getCfg(companyId))!, !same))
  }
  if (action === 'link') {
    const cfg = await need()
    const id = Number(body.employeeId)
    if (!Number.isInteger(id)) throw new Fail('missing')
    const links = { ...(cfg.links ?? {}) }
    if (body.userId === null) delete links[id]
    else {
      const user = String(body.userId ?? '')
      if (user) for (const k of Object.keys(links)) if (links[k] === user) delete links[k] // one employee for each person
      links[id] = user
    }
    const { error } = await db().from('odoo_connections').update({ links }).eq('company_id', companyId)
    if (error) throw new Fail('save-failed', 500, error.message)
    return done(await syncSafe({ ...cfg, links }, true))
  }
  if (action === 'resync') return done(await syncSafe(await need(), true))
  if (action === 'disconnect') {
    await db().from('odoo_connections').delete().eq('company_id', companyId)
    return { companyId, disconnected: true }
  }
  throw new Fail('bad-action')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  try {
    return json(await handle(req))
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.code, detail: e.detail }, e.status)
    console.error(e)
    return json({ error: 'failed', detail: String((e as Error).message ?? e) }, 500)
  }
})
