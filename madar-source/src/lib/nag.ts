// The repeating reminder: whoever has work still open hears about it every 10 minutes, from the
// moment the task is made until it is finished or handed in for review. One reminder for all of a
// person's open tasks together, in the company's working hours only.
// supabase/functions/madar-push carries the part between the marks word for word (a test checks).
import type { Company, Leave, Task } from './types'

type NagTask = Pick<Task, 'id' | 'companyId' | 'title' | 'status' | 'assigneeId' | 'createdAt' | 'dueAt'>
type NagCompany = Pick<Company, 'id' | 'workStart' | 'workEnd' | 'tz' | 'workDays'>
type NagLeave = Pick<Leave, 'userId' | 'companyId' | 'from' | 'to' | 'status'>

// --- nag:start
export const NAG_MS = 10 * 60e3

/** is it a working hour of a working day there, on the company's own clock */
export function atWork(c: NagCompany, now: number): boolean {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: c.tz || 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(now)).map((x) => [x.type, x.value]),
  )
  const mins = (s: string | undefined, d: number) => { const m = /^(\d{1,2}):(\d{2})/.exec(s ?? ''); return m ? +m[1] * 60 + +m[2] : d }
  const start = mins(c.workStart, 540), end = mins(c.workEnd, 1020), at = +p.hour * 60 + +p.minute
  const night = end <= start
  let day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  if (night && at < end) day = (day + 6) % 7 // after midnight it is still yesterday's shift
  const days = c.workDays?.length ? c.workDays : [0, 1, 2, 3, 4]
  return days.includes(day) && (night ? at >= start || at < end : at >= start && at < end)
}

/** who to remind right now, and of which tasks: the nearest due date first */
export function nagList(d: { tasks: NagTask[]; companies: NagCompany[]; leaves: NagLeave[] }, now: number): Map<string, NagTask[]> {
  const open = new Map(d.companies.map((c) => [c.id, atWork(c, now)]))
  const off = d.leaves.filter((l) => (!l.status || l.status === 'approved') && Date.parse(l.from) <= now && now < Date.parse(l.to))
  const out = new Map<string, NagTask[]>()
  for (const t of d.tasks) {
    if (!t.assigneeId || (t.status !== 'todo' && t.status !== 'doing')) continue
    if (!open.get(t.companyId) || now - Date.parse(t.createdAt) < NAG_MS) continue
    if (off.some((l) => (!l.companyId || l.companyId === t.companyId) && (!l.userId || l.userId === t.assigneeId))) continue
    out.set(t.assigneeId, [...(out.get(t.assigneeId) ?? []), t])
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
