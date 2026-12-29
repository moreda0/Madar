import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The real function, against a pretend Odoo and a pretend database */
type Rec = Record<string, any>
let handler: (r: Request) => Promise<Response>
let kept: Map<number, Rec>, lastContext: Rec, refuse: boolean, cut: boolean
let field: 'datas' | 'raw' // Odoo 20 has no `datas`: `raw` takes base64 and comes back as {content, size}
let rights: Rec, failInsert: boolean, tables: Record<string, Rec[]>

vi.stubGlobal('Deno', { env: { get: () => 'x' }, serve: (h: typeof handler) => { handler = h } })
vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
  const [model, method] = new URL(url).pathname.split('/').slice(3)
  if (refuse) return Response.json({ name: 'werkzeug.exceptions.Unauthorized', message: 'Invalid apikey' }, { status: 401 })
  if (model === 'res.users') return Response.json({})
  const p = JSON.parse(String(init.body))
  if (method === 'fields_get') return Response.json(field === 'raw' ? { raw: { type: 'binary' } } : { datas: { type: 'binary' }, raw: { type: 'binary' } })
  if ([...Object.keys(p.vals_list?.[0] ?? {}), ...(p.fields ?? [])].includes(field === 'raw' ? 'datas' : 'raw')) return Response.json({ message: "Invalid field in 'ir.attachment'" }, { status: 500 })
  if (method === 'create') {
    const id = kept.size + 1, v = p.vals_list[0]
    kept.set(id, { ...v, id, file_size: Buffer.from(v[field], 'base64').length - (cut ? 1 : 0) }); lastContext = p.context
    return Response.json([id])
  }
  if (method === 'unlink') { p.ids.forEach((i: number) => kept.delete(i)); return Response.json(true) }
  const row = kept.get(p.domain[0][2])
  return Response.json(row ? [field === 'raw' ? { ...row, raw: { content: row.raw, size: row.file_size } } : row] : [])
})
vi.mock('npm:@supabase/supabase-js@2', () => ({
  createClient: () => ({
    rpc: async (n: string) => (n === 'is_owner' ? { data: true } : rights ? { data: rights } : { error: { code: '42501' } }),
    from: (table: string) => {
      const f: ((r: Rec) => boolean)[] = []
      let act: ((r: Rec[]) => void) | null = null
      const rows = () => tables[table].filter((r) => f.every((g) => g(r)))
      const q: Rec = {
        select: () => q, order: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { f.push((r) => r[k] === v); return q },
        maybeSingle: async () => ({ data: rows()[0] ?? null }),
        insert: async (r: Rec) => { if (failInsert) return { error: { message: 'no' } }; tables[table].push({ id: 'f1', ...r }); return {} },
        upsert: async (r: Rec | Rec[]) => { tables[table].push(...[r].flat()); return {} },
        update: (x: Rec) => { act = (rs) => rs.forEach((r) => Object.assign(r, x)); return q },
        delete: () => { act = (rs) => { tables[table] = tables[table].filter((r) => !rs.includes(r)) }; return q },
        then: (ok: (v: unknown) => void) => { act?.(rows()); ok({ data: rows() }) },
      }
      return q
    },
  }),
}))
await import('../../supabase/functions/madar-files/index.ts')

const post = (body: BodyInit) => handler(new Request('http://x', { method: 'POST', body }))
const upload = (bytes: BlobPart, name = 'a.jpg', type = 'image/jpeg') => { const f = new FormData(); f.set('task', 't'); f.set('file', new File([bytes], name, { type })); return post(f) }
const notes = () => tables.records.filter((r) => r.kind === 'notifications').map((r) => r.data)

beforeEach(() => {
  kept = new Map(); refuse = cut = failInsert = false
  rights = { on: true, canAdd: true, me: 'e', files: [{ id: 'f1', canDelete: false }] }
  tables = {
    file_stores: [{ company_id: 'c', url: 'https://o.example', db: '', login: 'a', api_key: 'k', key_at: 'then', last_error: null }],
    task_files: [], workspace_members: [{ email: 'boss@x.com', role: 'owner' }],
    records: [
      { kind: 'tasks', id: 't', deleted: false, data: { id: 't', companyId: 'c', title: 'T', assigneeId: 'e', creatorId: 'b' } },
      { kind: 'users', id: 'e', deleted: false, data: { id: 'e', name: 'E' } }, { kind: 'users', id: 'b', deleted: false, data: { id: 'b', name: 'B', email: 'Boss@x.com' } },
    ],
  }
})

describe.each([['19', 'datas'], ['20', 'raw']] as const)('task files in Odoo %s', (_, has) => {
  beforeEach(() => { field = has })
  it('keeps the exact bytes, tells Odoo not to shrink photos, and alerts the other side', async () => {
    const bytes = new Uint8Array([0, 255, 13, 10, 200])
    expect((await upload(bytes, '../x\u202egpj.jpg')).status).toBe(200)
    expect(lastContext.image_no_postprocess).toBe(true)
    expect(tables.task_files[0]).toMatchObject({ name: '.. x gpj.jpg', size: 5, uploaded_by: 'e', company_id: 'c' })
    expect(notes().map((n) => n.userId)).toEqual(['b'])
    const back = await post(JSON.stringify({ action: 'get', task: 't', id: 'f1' }))
    expect([back.headers.get('content-type'), new Uint8Array(await back.arrayBuffer())]).toEqual(['application/octet-stream', bytes])
  })
  it('leaves nothing in Odoo when the file is cut short or the list refuses it', async () => {
    cut = true
    expect((await upload('abc')).status).toBe(502)
    cut = false; failInsert = true
    expect((await upload('abc')).status).toBe(500)
    expect([kept.size, tables.task_files.length]).toEqual([0, 0])
  })
  it('refuses who does not see the task, who may not add, and who may not remove', async () => {
    await upload('abc')
    expect((await post(JSON.stringify({ action: 'remove', task: 't', id: 'f1' }))).status).toBe(403)
    rights.canAdd = false
    expect((await upload('abc')).status).toBe(403)
    rights = null as any
    expect((await post(JSON.stringify({ action: 'get', task: 't', id: 'f1' }))).status).toBe(403)
    expect(kept.size).toBe(1)
  })
  it('tells the owner when the key stops working', async () => {
    refuse = true
    expect(await (await upload('abc')).json()).toEqual({ error: 'bad-login' })
    expect(notes()).toMatchObject([{ userId: 'b', kind: 'system' }])
    expect(tables.file_stores[0].last_error.error).toBe('bad-login')
  })
  it('never sends a saved key to a new address, and never shows it', async () => {
    const conf = { action: 'configure', companyId: 'c', login: 'a', url: 'https://other.example' }
    expect(await (await post(JSON.stringify(conf))).json()).toEqual({ error: 'missing' })
    const ok = await (await post(JSON.stringify({ ...conf, url: 'o.example' }))).text()
    expect(ok).toContain('o.example'); expect(ok).not.toContain('api_key')
    expect(kept.size).toBe(0) // the test file is gone
  })
})
