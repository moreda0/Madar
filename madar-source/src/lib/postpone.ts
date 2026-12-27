import { canEditTask, roleIn } from './access'
import type { ID, Membership, OrgUnit, Task } from './types'

/** Putting a task off: the person doing it moves the deadline on their own, with a reason, before it passes.
 *  private.guard_due in supabase/sync.sql holds everyone to the same numbers */
export const POSTPONE_MAX = 2 // times per person in one task
export const POSTPONE_DAYS = 7 // further each time, at most
export const REASON_MIN = 5

type Ctx = { units: OrgUnit[]; memberships: Membership[] }

/** null = nothing to do with this person: not theirs, no deadline, handed over, or they may simply edit it */
export function postponeState(s: Ctx, me: ID, t: Task, now = Date.now()): { left: number; late: boolean } | null {
  if (t.assigneeId !== me || !t.dueAt || t.status === 'review' || t.status === 'done') return null
  if (!roleIn(s.memberships, me, t.companyId) || canEditTask(s, me, t)) return null
  return { left: Math.max(0, POSTPONE_MAX - (t.postpones ?? []).filter((x) => x.by === me).length), late: Date.parse(t.dueAt) <= now }
}

export const latestPostpone = (dueAt: string) => new Date(Date.parse(dueAt) + POSTPONE_DAYS * 864e5).toISOString()

/** a date this task can be put off to */
export const goodPostpone = (dueAt: string, to?: string) => !!to && Date.parse(to) > Date.parse(dueAt) && Date.parse(to) <= Date.parse(latestPostpone(dueAt))

/** May say the reason is good enough for the new date to count: whoever may edit the task, never the person doing it */
export const canAcceptPostpone = (s: Ctx, me: ID, t: Task) => !!t.agreedDue && !t.peer && t.assigneeId !== me && canEditTask(s, me, t)
