import { roleIn, stepOwners, teamOf } from './access'
import type { ID, Membership, OrgUnit, Subtask, Task } from './types'

type Ctx = { units: OrgUnit[]; memberships: Membership[] }
const leads = (s: Ctx, actor: ID, person: ID, companyId: ID) => teamOf(s, actor, companyId).some((m) => m.userId === person)

/** May rename, hand over, re-date or remove a step. `full` = may edit the whole task (canEditTask).
 *  A step someone's own manager gave them can't be touched by a colleague: it feeds a score */
export function canChangeStep(s: Ctx, actor: ID, t: Task, x: Subtask, full: boolean): boolean {
  if (full && (!x.assigneeId || !!x.peer || leads(s, actor, x.assigneeId, t.companyId))) return true
  return t.assigneeId === actor && !!x.own && !x.assigneeId
}

/** May tick a step: its owner, the person doing the task when it has no owner of its own, and whoever may change it */
export function canTickStep(s: Ctx, actor: ID, t: Task, x: Subtask, full: boolean): boolean {
  if (!roleIn(s.memberships, actor, t.companyId)) return false
  return x.assigneeId === actor || (t.assigneeId === actor && !x.assigneeId) || canChangeStep(s, actor, t, x, full)
}

/** What the server will store for the steps (private.guard_steps in supabase/sync.sql): when each was done, who added it, who gave it */
export function settleSteps(s: Ctx, actor: ID, before: Task | null, next: Omit<Task, 'id' | 'createdAt' | 'comments'>, now: string): Subtask[] {
  return next.subtasks.map((n) => {
    const o = before?.subtasks.find((x) => x.id === n.id)
    const { doneAt: _at, own: _own, peer: _peer, ...rest } = n
    const moved = n.assigneeId !== o?.assigneeId || before?.companyId !== next.companyId
    const peer = !!n.assigneeId && (moved ? !leads(s, actor, n.assigneeId, next.companyId) : !!o?.peer)
    const own = o ? !!o.own : !!before && next.assigneeId === actor && next.creatorId !== actor
    const doneAt = !n.done ? undefined : o?.done ? o.doneAt : now
    return { ...rest, ...(doneAt ? { doneAt } : {}), ...(own ? { own } : {}), ...(peer ? { peer } : {}) }
  })
}

/** I have a step here that isn't finished, in someone else's task */
export const myOpenSteps = (t: Task, me: ID) => (t.assigneeId === me || t.status === 'done' ? [] : t.subtasks.filter((x) => x.assigneeId === me && !x.done))
export const isMine = (t: Task, me: ID) => t.assigneeId === me || stepOwners(t).includes(me)
