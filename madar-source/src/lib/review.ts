// Who confirms that work is really finished. The employee hands it in, their reviewer checks it, then Madar's
// owner receives it, and only then is it done. The server decides it all again (private.settle_review in supabase/sync.sql).
import type { ID, Membership, Task } from './types'

type Ctx = { memberships: Membership[] }

/** is Madar's owner the one using this device? sync.ts fills it in; with no server, whoever is here */
export const owner = { isHere: () => true }

/** Work given to someone by whoever leads them. What people note down for themselves, and what a colleague asks for, closes as before */
export const needsReceipt = (t: Pick<Task, 'assigneeId' | 'creatorId' | 'peer'>) => !!t.assigneeId && t.assigneeId !== t.creatorId && !t.peer

/** the fixed reviewer of the person doing it, set in Org > Team. Nobody, or someone who left the company = straight to the owner */
export function reviewerOf(s: Ctx, t: Pick<Task, 'assigneeId' | 'companyId'>): ID | undefined {
  const r = s.memberships.find((m) => m.userId === t.assigneeId && m.companyId === t.companyId)?.reviewerId
  return r && r !== t.assigneeId && s.memberships.some((m) => m.userId === r && m.companyId === t.companyId) ? r : undefined
}

/** what handed-in work waits for: its reviewer, then the owner receiving it */
export function waitsFor(s: Ctx, t: Task): 'review' | 'receive' | null {
  if (t.status !== 'review' || !needsReceipt(t)) return null
  return t.reviewedAt || !reviewerOf(s, t) ? 'receive' : 'review'
}

/** may this person's work be seen by `userId` because they review it */
export const reviews = (s: Ctx, userId: ID, t: Task) => needsReceipt(t) && reviewerOf(s, t) === userId

/** the round button of a task: what a tap does, or null when it only opens the task */
export function tapStatus(s: Ctx, me: ID, isOwner: boolean, t: Task): Task['status'] | null {
  if (!needsReceipt(t)) return t.status === 'done' ? 'todo' : 'done'
  if (t.assigneeId === me && !isOwner) return t.status === 'done' ? null : t.status === 'review' ? 'doing' : 'review'
  if (isOwner && (t.assigneeId === me || waitsFor(s, t) === 'receive')) return t.status === 'done' ? 'todo' : 'done'
  return null
}

/** What the server will store: nobody but the owner finishes given work, and only the reviewer's word counts as a review */
export function settleReview(s: Ctx, actor: ID, isOwner: boolean, before: Task | null, wanted: Task, now: string): Task {
  const { reviewedAt, reviewedBy: _by, receivedBy: _got, ...next } = wanted
  if (!needsReceipt(next)) return next
  const was = !!before && needsReceipt(before)
  const same = was && before.assigneeId === next.assigneeId && before.companyId === next.companyId
  const old = same && before.status === 'review' && before.reviewedAt ? { reviewedAt: before.reviewedAt, reviewedBy: before.reviewedBy } : {}
  if (was && before.status === 'done') {
    const kept = { ...(before.reviewedAt ? { reviewedAt: before.reviewedAt, reviewedBy: before.reviewedBy } : {}), ...(before.receivedBy ? { receivedBy: before.receivedBy } : {}) }
    if (next.status === 'done') return { ...next, ...kept }
    if (before.receivedBy && !isOwner) return { ...next, status: 'done', completedAt: before.completedAt, submittedAt: before.submittedAt, ...kept }
  }
  if (next.status === 'done' && isOwner) return { ...next, ...old, receivedBy: actor }
  const finished = next.status === 'done'
  if (finished) Object.assign(next, { status: 'review', completedAt: undefined, submittedAt: before?.status === 'review' ? before.submittedAt : now })
  if (next.status !== 'review' || before?.status !== 'review' || !same) return next
  if (!old.reviewedAt && (finished || reviewedAt) && (isOwner || reviewerOf(s, next) === actor)) return { ...next, reviewedAt: now, reviewedBy: actor }
  return { ...next, ...old }
}
