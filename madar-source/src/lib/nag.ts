// The repeating reminder: whoever has work still open hears about it every 10 minutes, from the
// moment the task is made until it is finished or handed in for review. One reminder for all of a
// person's open tasks together, in the company's working hours only.
// supabase/functions/madar-push carries the part between the marks word for word (a test checks).
import type { Company, Leave, Subtask, Task } from './types'

type NagTask = Pick<Task, 'id' | 'companyId' | 'title' | 'status' | 'assigneeId' | 'createdAt' | 'dueAt'> & { subtasks?: Subtask[] }
type NagStep = Subtask
type NagCompany = Pick<Company, 'id' | 'workStart' | 'workEnd' | 'tz' | 'workDays'>
type NagLeave = Pick<Leave, 'userId' | 'companyId' | 'from' | 'to' | 'status'>

// --- nag:start
export const NAG_MS = 10 * 60e3

/** the company's own clock: minutes since midnight, its working hours and days, and today (0 = Sunday) */
export function clockOf(c: NagCompany, now: number) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: c.tz || 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(now)).map((x) => [x.type, x.value]),
  )
  const mins = (s: string | undefined, d: number) => { const m = /^(\d{1,2}):(\d{2})/.exec(s ?? ''); return m ? +m[1] * 60 + +m[2] : d }
  const start = mins(c.workStart, 540), end = mins(c.workEnd, 1020), at = +p.hour * 60 + +p.minute
  const night = end <= start
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  return { start, end, at, night, day, days: c.workDays?.length ? c.workDays : [0, 1, 2, 3, 4] }
}

/** is it a working hour of a working day there, on the company's own clock */
export function atWork(c: NagCompany, now: number): boolean {
  const { start, end, at, night, day, days } = clockOf(c, now)
  const shift = night && at < end ? (day + 6) % 7 : day // after midnight it is still yesterday's shift
  return days.includes(shift) && (night ? at >= start || at < end : at >= start && at < end)
}

/** steps with a deadline or an owner of their own, still open: whose they are, and when they are due */
export function stepDues(t: NagTask): { id: string; title: string; userId?: string; dueAt?: string }[] {
  return (t.subtasks ?? [])
    .filter((x: NagStep) => !x.done && (x.dueAt || (x.assigneeId && x.assigneeId !== t.assigneeId)))
    .map((x: NagStep) => ({ id: x.id, title: `${x.title} (${t.title})`, userId: x.assigneeId ?? t.assigneeId, dueAt: x.dueAt ?? t.dueAt }))
}

/** who to remind right now, and of which tasks: the nearest due date first */
export function nagList(d: { tasks: NagTask[]; companies: NagCompany[]; leaves: NagLeave[] }, now: number): Map<string, NagTask[]> {
  const open = new Map(d.companies.map((c) => [c.id, atWork(c, now)]))
  const off = d.leaves.filter((l) => (!l.status || l.status === 'approved') && Date.parse(l.from) <= now && now < Date.parse(l.to))
  const out = new Map<string, NagTask[]>()
  for (const t of d.tasks) {
    if (t.status !== 'todo' && t.status !== 'doing') continue
    if (!open.get(t.companyId) || now - Date.parse(t.createdAt) < NAG_MS) continue
    // the person doing it, and whoever owns an open step in it
    const work = [{ userId: t.assigneeId, task: t }, ...stepDues(t).filter((x) => x.userId !== t.assigneeId).map((x) => ({ userId: x.userId, task: { ...t, title: x.title, dueAt: x.dueAt } }))]
    for (const { userId, task } of work) {
      if (!userId || off.some((l) => (!l.companyId || l.companyId === t.companyId) && (!l.userId || l.userId === userId))) continue
      out.set(userId, [...(out.get(userId) ?? []), task])
    }
  }
  for (const list of out.values()) list.sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity) || Date.parse(a.createdAt) - Date.parse(b.createdAt))
  return out
}

export function nagText(tasks: NagTask[]): { title: string; body: string } {
  const n = tasks.length
  if (n === 1) return { title: 'مهمة لسه ما خلصتش', body: tasks[0].title }
  const count = n === 2 ? 'مهمتين' : n <= 10 ? `${n} مهام` : `${n} مهمة`
  return { title: `عندك ${count} لسه ما خلصوش`, body: tasks.slice(0, 3).map((t) => t.title).join(' · ') + (n > 3 ? ` · و${n - 3} كمان` : '') }
}
// --- nag:end
