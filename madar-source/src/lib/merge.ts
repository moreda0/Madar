/**
 * Three-way merge: apply what changed between `base` and `mine` on top of `cur`.
 * Objects merge key by key, and lists of {id} (comments, subtasks) item by item, so two people
 * editing one task at once both keep their edits. Same rules as private.merge3 in supabase/sync.sql.
 */
export function merge3(cur: unknown, base: unknown, mine: unknown): unknown {
  if (base === undefined || base === null || cur === undefined || cur === null || same(cur, base)) return mine
  if (same(mine, base) || same(mine, cur)) return cur
  if (isObj(cur) && isObj(base) && isObj(mine)) {
    const out: Obj = { ...cur }
    for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
      if (same(base[k], mine[k])) continue
      if (mine[k] === undefined) delete out[k]
      else out[k] = merge3(cur[k], base[k], mine[k])
    }
    return out
  }
  if (isList(cur) && isList(base) && isList(mine)) {
    const find = (l: Obj[], id: unknown) => l.find((x) => x.id === id)
    const out: unknown[] = []
    for (const x of cur) {
      const b = find(base, x.id), m = find(mine, x.id)
      if (!m && b) continue // I removed it
      out.push(m ? merge3(x, b, m) : x)
    }
    for (const x of mine) if (!find(cur, x.id) && !find(base, x.id)) out.push(x)
    return out
  }
  return mine
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isList = (v: unknown): v is Obj[] => Array.isArray(v) && v.every((x) => isObj(x) && 'id' in x)

/** Same content, whatever order the keys come in (the database reorders them). undefined = missing */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[k], b[k])) return false
    return true
  }
  return false
}
