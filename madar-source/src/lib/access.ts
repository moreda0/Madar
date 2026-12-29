import { useMemo } from 'react'
import { useStore, useUI } from './store'
import { reviews } from './review'
import type { Company, ID, Membership, OrgUnit, Role, Task, User } from './types'

/** All unit ids under (and including) the given unit */
export function subtree(units: OrgUnit[], rootId: ID): Set<ID> {
  const out = new Set<ID>([rootId])
  let added = true
  while (added) {
    added = false
    for (const u of units) {
      if (u.parentId && out.has(u.parentId) && !out.has(u.id)) {
        out.add(u.id)
        added = true
      }
    }
  }
  return out
}

export function roleIn(memberships: Membership[], userId: ID, companyId: ID): Role | null {
  return memberships.find((m) => m.userId === userId && m.companyId === companyId)?.role ?? null
}

/** Sees everything in the company. Only an admin may change it too */
export const seesAll = (role?: Role | null) => role === 'admin' || role === 'viewer'

/** Units a user is responsible for in a company (managed units + their own unit for managers) */
export function managedUnits(units: OrgUnit[], memberships: Membership[], userId: ID, companyId: ID): Set<ID> {
  const out = new Set<ID>()
  units.filter((u) => u.companyId === companyId && u.managerId === userId).forEach((u) => subtree(units, u.id).forEach((x) => out.add(x)))
  const m = memberships.find((x) => x.userId === userId && x.companyId === companyId)
  if (m?.role === 'manager' && m.unitId) subtree(units, m.unitId).forEach((x) => out.add(x))
  return out
}

/** People who own a step of this task */
export const stepOwners = (t: Pick<Task, 'subtasks'>): ID[] => [...new Set(t.subtasks.flatMap((x) => (x.assigneeId ? [x.assigneeId] : [])))]

export function canSeeTask(
  s: { units: OrgUnit[]; memberships: Membership[] },
  userId: ID,
  t: Task,
): boolean {
  const role = roleIn(s.memberships, userId, t.companyId)
  if (!role) return false
  if (seesAll(role)) return true
  if (t.assigneeId === userId || t.creatorId === userId || stepOwners(t).includes(userId) || reviews(s, userId, t)) return true
  if (role === 'manager') {
    const mine = managedUnits(s.units, s.memberships, userId, t.companyId)
    if (t.unitId && mine.has(t.unitId)) return true
    const people = [t.assigneeId, ...stepOwners(t)]
    return s.memberships.some((m) => m.companyId === t.companyId && people.includes(m.userId) && !!m.unitId && mine.has(m.unitId))
  }
  return false
}

/** A manager's own reach over a task: its unit or the person doing it. Seeing it only for a step's sake doesn't count */
function canLeadTask(s: { units: OrgUnit[]; memberships: Membership[] }, userId: ID, t: Task): boolean {
  const mine = managedUnits(s.units, s.memberships, userId, t.companyId)
  const unit = s.memberships.find((m) => m.userId === t.assigneeId && m.companyId === t.companyId)?.unitId
  return (!!t.unitId && mine.has(t.unitId)) || (!!unit && mine.has(unit))
}

/** May change a task's title, deadline, person… The rest of its people can move it, tick steps and comment */
export function canEditTask(s: { units: OrgUnit[]; memberships: Membership[] }, userId: ID, t: Task): boolean {
  const role = roleIn(s.memberships, userId, t.companyId)
  if (!role) return false
  if (role === 'admin' || t.creatorId === userId) return true
  return role === 'manager' && t.assigneeId !== userId && canLeadTask(s, userId, t)
}

/** May move a task, tick its steps and comment: whoever may edit it, and the person doing it */
export function canWorkOn(s: { units: OrgUnit[]; memberships: Membership[] }, userId: ID, t: Task): boolean {
  return canEditTask(s, userId, t) || (t.assigneeId === userId && !!roleIn(s.memberships, userId, t.companyId))
}

/** Everyone this person leads in a company, never themselves: all of it for an admin, their units for a manager */
export function teamOf(s: { units: OrgUnit[]; memberships: Membership[] }, userId: ID, companyId: ID): Membership[] {
  const role = roleIn(s.memberships, userId, companyId)
  const others = s.memberships.filter((m) => m.companyId === companyId && m.userId !== userId)
  if (role === 'admin') return others
  if (role !== 'manager') return []
  const mine = managedUnits(s.units, s.memberships, userId, companyId)
  return others.filter((m) => m.unitId && mine.has(m.unitId))
}

/** Everyone whose attendance, leaves and scores this person sees: the people they lead, or all of the company for a viewer */
export function watchedBy(s: { units: OrgUnit[]; memberships: Membership[] }, userId: ID, companyId: ID): Membership[] {
  return roleIn(s.memberships, userId, companyId) === 'viewer' ? s.memberships.filter((m) => m.companyId === companyId && m.userId !== userId) : teamOf(s, userId, companyId)
}

/** Who answers for a person: the nearest managers up the tree, or the company's admins when there are none */
export function leadsOf(s: { units: OrgUnit[]; memberships: Membership[] }, userId: ID, companyId: ID): ID[] {
  const people = s.memberships.filter((m) => m.companyId === companyId)
  const roleOf = (id: ID) => people.find((m) => m.userId === id)?.role
  const seen = new Set<ID>()
  let u = s.units.find((x) => x.id === people.find((m) => m.userId === userId)?.unitId)
  while (u && !seen.has(u.id)) {
    seen.add(u.id)
    const at = u
    const out = new Set<ID>(people.filter((m) => m.role === 'manager' && m.unitId === at.id).map((m) => m.userId))
    if (at.managerId && ['admin', 'manager'].includes(roleOf(at.managerId) ?? '')) out.add(at.managerId)
    out.delete(userId)
    if (out.size) return [...out]
    u = s.units.find((x) => x.id === at.parentId)
  }
  return people.filter((m) => m.role === 'admin' && m.userId !== userId).map((m) => m.userId)
}

/** Colleagues this person may ask for work without leading them: everyone else in the company, whatever their role. A viewer can be asked but asks nobody */
export function peersOf(s: { memberships: Membership[] }, userId: ID, companyId: ID): Membership[] {
  const role = roleIn(s.memberships, userId, companyId)
  if (role !== 'employee' && role !== 'manager') return []
  return s.memberships.filter((m) => m.companyId === companyId && m.userId !== userId)
}

/** Is this work asked for by someone who doesn't lead the person doing it? The server works it out the same way */
export function isPeerWork(s: { units: OrgUnit[]; memberships: Membership[] }, actorId: ID, t: Pick<Task, 'companyId' | 'creatorId' | 'assigneeId'>): boolean {
  return !!t.assigneeId && t.assigneeId !== t.creatorId && !teamOf(s, actorId, t.companyId).some((m) => m.userId === t.assigneeId)
}

/** People this user can give work to in a company: themselves, whoever they lead, and their colleagues */
export function assignableUsers(
  s: { units: OrgUnit[]; memberships: Membership[]; users: User[] },
  userId: ID,
  companyId: ID,
): User[] {
  const role = roleIn(s.memberships, userId, companyId)
  const ids = role ? [userId, ...[...teamOf(s, userId, companyId), ...peersOf(s, userId, companyId)].map((m) => m.userId)] : []
  return s.users.filter((u) => ids.includes(u.id))
}

/** Ready-made picks for giving one task to several people: every employee and manager, then each unit with everyone under it. Never the person picking */
export function taskGroups(
  s: { units: OrgUnit[]; memberships: Membership[]; users: User[] },
  userId: ID,
  companyId: ID,
): { id: ID; name: string; ids: ID[] }[] {
  const allowed = new Set(assignableUsers(s, userId, companyId).map((u) => u.id))
  const people = s.memberships.filter((m) => m.companyId === companyId && m.userId !== userId && allowed.has(m.userId))
  const staff = people.filter((m) => m.role === 'employee' || m.role === 'manager').map((m) => m.userId)
  const byUnit = s.units.filter((u) => u.companyId === companyId).map((u) => {
    const under = subtree(s.units, u.id)
    return { id: u.id, name: u.name, ids: people.filter((m) => m.unitId && under.has(m.unitId)).map((m) => m.userId) }
  })
  return [{ id: 'all', name: 'كل الموظفين', ids: staff }, ...byUnit].filter((g) => g.ids.length)
}

/* ---------- hooks ---------- */

export function useMe(): User | undefined {
  const id = useStore((s) => s.currentUserId)
  const users = useStore((s) => s.users)
  return users.find((u) => u.id === id)
}

export function useMyCompanies(): Company[] {
  const id = useStore((s) => s.currentUserId)
  const companies = useStore((s) => s.companies)
  const memberships = useStore((s) => s.memberships)
  return useMemo(
    () => companies.filter((c) => memberships.some((m) => m.userId === id && m.companyId === c.id)),
    [companies, memberships, id],
  )
}

export function useCompanyMap(): Record<ID, Company> {
  const companies = useStore((s) => s.companies)
  return useMemo(() => Object.fromEntries(companies.map((c) => [c.id, c])), [companies])
}

export function useUserMap(): Record<ID, User> {
  const users = useStore((s) => s.users)
  return useMemo(() => Object.fromEntries(users.map((u) => [u.id, u])), [users])
}

/** Tasks visible to the current user, narrowed by the global company filter */
export function useVisibleTasks(opts: { ignoreFilter?: boolean } = {}): Task[] {
  const me = useStore((s) => s.currentUserId)
  const tasks = useStore((s) => s.tasks)
  const units = useStore((s) => s.units)
  const memberships = useStore((s) => s.memberships)
  const filter = useUI((s) => s.companyFilter)
  return useMemo(() => {
    if (!me) return []
    return tasks.filter(
      (t) => (opts.ignoreFilter || filter === 'all' || t.companyId === filter) && canSeeTask({ units, memberships }, me, t),
    )
  }, [tasks, units, memberships, me, filter, opts.ignoreFilter])
}

export function useRoleIn(companyId?: ID): Role | null {
  const me = useStore((s) => s.currentUserId)
  const memberships = useStore((s) => s.memberships)
  if (!me || !companyId) return null
  return roleIn(memberships, me, companyId)
}

export function useIsAdminAnywhere(): boolean {
  const me = useStore((s) => s.currentUserId)
  const memberships = useStore((s) => s.memberships)
  return memberships.some((m) => m.userId === me && m.role === 'admin')
}
