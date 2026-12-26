import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The real function, against a pretend Odoo and a pretend database */
type Rec = Record<string, any>
let odoo: Record<string, Rec[]>
let records: Map<string, { kind: string; id: string; data: Rec; deleted: boolean }>
let conns: Rec[]
let refuse = false
let handler: (r: Request) => Promise<Response>

const match = (r: Rec, d: any[]) => d.every(([f, op, v]) => {
  const x = Array.isArray(r[f]) ? r[f][0] : r[f]
  return op === '=' ? x === v : op === '!=' ? x !== v : op === '>=' ? x >= v : op === 'in' ? v.includes(x) : false
})
vi.stubGlobal('Deno', { env: { get: () => 'x' }, serve: (h: typeof handler) => { handler = h } })
vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
  if (refuse) return new Response('{"name":"odoo.exceptions.AccessDenied"}', { status: 401 })
  const [, , model, method] = new URL(url).pathname.split('/').slice(1)[1] === '2' ? ['', '', ...new URL(url).pathname.split('/').slice(3)] : []
  const p = JSON.parse(String(init.body))
  const all = odoo[model] ?? []
  if (method === 'context_get') return Response.json({})
  if (method === 'fields_get') return Response.json(Object.fromEntries([...new Set(all.flatMap(Object.keys))].map((f) => [f, {}])))
  const rows = all.filter((r) => match(r, p.domain))
  if (method === 'search') return Response.json(rows.map((r) => r.id))
  for (const f of p.fields) if (all.length && !all.some((r) => f in r)) return Response.json({ message: `Invalid field ${f}` }, { status: 500 })
  return Response.json(rows.slice(p.offset ?? 0).map((r) => Object.fromEntries(['id', ...p.fields].map((f) => [f, r[f] ?? false]))))
})
vi.mock('npm:@supabase/supabase-js@2', () => ({
  createClient: () => ({
    rpc: async (n: string) => ({ data: n === 'admin_companies' ? ['c'] : true }),
    from: (table: string) => {
      const f: ((r: Rec) => boolean)[] = []
      let patch: Rec | null = null
      const rows = () => (table === 'records' ? [...records.values()] : table === 'odoo_connections' ? conns : [{ email: 'boss@x.com', role: 'owner' }]).filter((r) => f.every((g) => g(r)))
      const q: Rec = {
        select: () => q, update: (x: Rec) => { patch = x; return q },
        eq: (k: string, v: unknown) => { f.push((r: Rec) => r[k] === v); return q },
        like: (k: string, v: string) => { f.push((r: Rec) => r[k].startsWith(v.replace('%', ''))); return q },
        range: async (a: number, b: number) => ({ data: structuredClone(rows().slice(a, b + 1)) }),
        maybeSingle: async () => ({ data: structuredClone(rows()[0] ?? null) }),
        upsert: async (xs: any[], o: Rec) => { for (const x of xs) if (!o.ignoreDuplicates || !records.has(x.id)) records.set(x.id, structuredClone(x)); return {} },
        then: (ok: (v: unknown) => void) => { if (patch) rows().forEach((r) => Object.assign(r, patch)); ok({ data: structuredClone(rows()) }) },
      }
      return q
    },
  }),
}))
await import('../../supabase/functions/madar-odoo/index.ts')

const call = async (body: Rec) => (await handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }))).json()
const put = (kind: string, data: Rec) => records.set(data.id, { kind, id: data.id, data, deleted: false })
const att = (id: number, emp: number, day: string, from: string, to?: string, more: Rec = {}) => ({ id, employee_id: [emp, ''], check_in: `${day} ${from}:00`, check_out: to ? `${day} ${to}:00` : false, write_date: `${day} 20:00:0${id % 10}`, in_mode: 'kiosk', ...more })
const saved = (user: string) => [...records.values()].filter((r) => r.kind === 'attendance' && !r.deleted && r.data.userId === user).map((r) => r.data)

beforeEach(() => {
  refuse = false
  records = new Map()
  conns = [{ company_id: 'c', url: 'https://x.odoo.com', db: '', login: 'a', api_key: 'k', tz: 'Africa/Cairo', cursor: null, since: '2026-12-01', last_sync: null, last_result: null, odoo_company_id: null, links: {} }]
  put('companies', { id: 'c', short: 'C', workStart: '09:00', workEnd: '17:00', graceMinutes: 15 })
  for (const [id, name, email] of [['boss', 'Boss', 'boss@x.com'], ['m1', 'Menna One', 'menna@x.com'], ['m2', 'Menna Two', 'menna.two@x.com'], ['z', 'زيدان', 'zidan@x.com'], ['n', 'Nobody Known', '']]) {
    put('users', { id, name, email }); put('memberships', { id: 'mm' + id, userId: id, companyId: 'c' })
  }
  odoo = {
    'res.company': [{ id: 1, name: 'E', resource_calendar_id: [5, 'Week'] }],
    'res.users': [{ id: 30, login: 'Zidan@x.com' }],
    'hr.employee': [
      { id: 1, name: 'Menna One', work_email: 'menna@x.com', active: true, user_id: false, resource_calendar_id: [5, ''] },
      { id: 2, name: 'Menna  two', work_email: 'Menna@x.com', active: true, user_id: false, resource_calendar_id: [5, ''] },
      { id: 3, name: 'Mohammad Zidan', work_email: 'info@x.com', active: true, user_id: [30, ''], resource_calendar_id: [6, ''] },
      { id: 4, name: 'Stranger', work_email: 'info@x.com', active: true, user_id: false, resource_calendar_id: [5, ''] },
      { id: 5, name: 'Old card', work_email: 'zidan@x.com', active: false, user_id: false, resource_calendar_id: [5, ''] },
    ],
    'hr.attendance': [
      att(1, 1, '2026-12-20', '07:00', '15:00'), // 09:00 to 17:00 in Cairo
      att(2, 2, '2026-12-20', '08:00', '15:00'), // late
      att(3, 3, '2026-12-20', '07:00', '10:00'), att(4, 3, '2026-12-20', '11:00', '14:00'), // a break, then left early
      att(5, 4, '2026-12-20', '07:00', '15:00'),
      att(6, 1, '2026-12-21', '22:00', '22:00', { in_mode: 'technical' }), // Odoo's own entry for an absence
    ],
    'resource.calendar.attendance': [0, 1, 2, 3, 6].flatMap((d) => [{ id: d, calendar_id: [5, ''], dayofweek: String(d), hour_from: 8.5, hour_to: 12, day_period: 'morning' }, { id: 10 + d, calendar_id: [5, ''], dayofweek: String(d), hour_from: 13, hour_to: 16.5, day_period: 'afternoon' }]),
  }
})

describe('attendance from Odoo', () => {
  it('keeps two people who share an email apart, and finds others by their Odoo login', async () => {
    const { lastResult: r } = await call({ action: 'sync', companyId: 'c' })
    expect(saved('m1').map((a) => [a.odooId, a.late])).toEqual([[1, false]]) // not the absence entry
    expect(saved('m2').map((a) => [a.odooId, a.late])).toEqual([[2, true]])
    expect(saved('z').map((a) => [a.odooId, a.late, a.earlyLeave])).toEqual([[3, false, false], [4, false, true]])
    expect([r.employees, r.matched, r.unmatchedEmployees.map((e: Rec) => e.name)]).toEqual([4, 3, ['Stranger']])
  })
  it('leaves people with the same email and the same name for the owner', async () => {
    odoo['hr.employee'][1].name = 'Menna One'
    await call({ action: 'sync', companyId: 'c' })
    expect([...saved('m1'), ...saved('m2')]).toEqual([])
  })
  it('the owner picks, and changes the pick', async () => {
    await call({ action: 'link', companyId: 'c', employeeId: 4, userId: 'n' })
    expect(saved('n').map((a) => a.odooId)).toEqual([5])
    await call({ action: 'link', companyId: 'c', employeeId: 1, userId: 'n' }) // one employee for each person
    expect([saved('n').map((a) => a.odooId), saved('m1')]).toEqual([[1], []])
    const { lastResult: r } = await call({ action: 'link', companyId: 'c', employeeId: 4, userId: '' })
    expect(r.unmatchedEmployees).toEqual([])
  })
  it('keeps the plan picked in Madar, and drops what Odoo deleted', async () => {
    const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10)
    odoo['hr.attendance'] = [att(7, 1, day, '07:00')]
    await call({ action: 'sync', companyId: 'c' })
    records.get('odoo_c_7')!.data.plannedTaskIds = ['t']
    Object.assign(odoo['hr.attendance'][0], { check_out: `${day} 15:00:00`, write_date: `${day} 23:00:00` })
    await call({ action: 'sync', companyId: 'c' })
    expect(saved('m1')[0]).toMatchObject({ plannedTaskIds: ['t'], checkOutAt: `${day}T15:00:00.000Z` })
    odoo['hr.attendance'] = [att(8, 2, day, '07:00')]
    await call({ action: 'sync', companyId: 'c' })
    expect(saved('m1')).toEqual([])
  })
  it('brings the place of the check-in and check-out, and never judges by it', async () => {
    Object.assign(odoo['hr.attendance'][0], { in_latitude: 30.05, in_longitude: 31.23, out_latitude: 0, out_longitude: 0 })
    records.get('c')!.data.geofence = { lat: 29, lng: 30, radius: 100 }
    await call({ action: 'sync', companyId: 'c' })
    const [a] = saved('m1')
    expect([a.location, a.locationOut, a.insideFence]).toEqual([{ lat: 30.05, lng: 31.23 }, undefined, undefined])
    expect(saved('m2')[0].location).toBeUndefined()
  })
  it('offers the week in Odoo without applying it', async () => {
    const { lastResult: r } = await call({ action: 'sync', companyId: 'c' })
    expect(r.schedule).toEqual({ name: 'Week', from: '08:30', to: '16:30', days: [0, 1, 2, 3, 4], mixed: false, others: ['Mohammad Zidan'] })
    expect(records.get('c')!.data.workStart).toBe('09:00')
  })
  it('tells the owner once a day when the key stops working', async () => {
    refuse = true
    await call({ tick: true }); conns[0].last_sync = null; await call({ tick: true })
    expect([...records.values()].filter((r) => r.kind === 'notifications').map((r) => r.data.userId)).toEqual(['boss'])
  })
})
