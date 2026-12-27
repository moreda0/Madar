import { roleIn, seesAll, stepOwners, teamOf } from './access'
import type { ID, Membership, OrgUnit, Post, Receipt, Task } from './types'

/**
 * "اتشافت" on tasks and "قريت" on announcements. Both are receipts: written by the person alone, once,
 * and kept that way by the server (kind = 'receipts' in supabase/sync.sql).
 */

/** Tasks made before this were never watched, so nothing is said about who hasn't opened them */
export const SEEN_SINCE = '2026-12-27T14:54:00Z'

const indexes = new WeakMap<Receipt[], Map<ID, Receipt>>()
/** the receipt of one person for one task or announcement */
export function receiptOf(receipts: Receipt[], target: ID, userId: ID): Receipt | undefined {
  let index = indexes.get(receipts)
  if (!index) indexes.set(receipts, (index = new Map(receipts.map((r) => [r.id, r]))))
  return index.get(`${target}:${userId}`)
}

/** Everyone with work in this task: the person doing it, and whoever owns a step */
export const workersOf = (t: Pick<Task, 'assigneeId' | 'subtasks'>): ID[] => [...new Set([...(t.assigneeId ? [t.assigneeId] : []), ...stepOwners(t)])]

/** Who opened this task and who hasn't, as far as this person may know: whoever asked for it, whoever leads
 *  the person, and whoever sees the whole company. Never about themselves, or about work someone gave themselves */
export function seenList(s: { units: OrgUnit[]; memberships: Membership[]; receipts: Receipt[] }, me: ID, t: Task): { userId: ID; at?: string }[] {
  const all = t.creatorId === me || seesAll(roleIn(s.memberships, me, t.companyId))
  const team = all ? [] : teamOf(s, me, t.companyId).map((m) => m.userId)
  return workersOf(t)
    .filter((u) => u !== me && u !== t.creatorId && (all || team.includes(u)))
    .map((userId) => ({ userId, at: receiptOf(s.receipts, t.id, userId)?.at }))
    .filter((x) => x.at || t.createdAt >= SEEN_SINCE)
}

/** Announcements this person hasn't confirmed yet, the oldest first */
export const pendingPosts = (s: { memberships: Membership[]; posts: Post[]; receipts: Receipt[] }, me: ID): Post[] =>
  s.posts
    .filter((p) => p.toIds.includes(me) && !!roleIn(s.memberships, me, p.companyId) && !receiptOf(s.receipts, p.id, me))
    .sort((a, b) => a.at.localeCompare(b.at))

/** Who confirmed and who is still to. Whoever left the company is out of the count */
export function postStatus(s: { memberships: Membership[]; receipts: Receipt[] }, p: Post): { read: { userId: ID; at: string }[]; waiting: ID[] } {
  const to = p.toIds.filter((u) => roleIn(s.memberships, u, p.companyId))
  const read = to.flatMap((userId) => { const r = receiptOf(s.receipts, p.id, userId); return r ? [{ userId, at: r.at }] : [] })
  return { read: read.sort((a, b) => a.at.localeCompare(b.at)), waiting: to.filter((u) => !read.some((r) => r.userId === u)) }
}
