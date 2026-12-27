// The owner's end-of-day summary, one per company: what was finished, what is late, and who has too much.
// It comes when the company's working day ends, on its working days only. Only the server makes it.
// supabase/functions/madar-push carries the part between the marks word for word (a test checks).
import { clockOf, stepDues } from './nag'
import type { Company, Leave, Membership, Subtask, Task, User } from './types'

type DayTask = Pick<Task, 'id' | 'companyId' | 'title' | 'status' | 'assigneeId' | 'createdAt' | 'dueAt' | 'submittedAt' | 'completedAt' | 'creatorId' | 'peer' | 'reviewedAt'> & { subtasks?: Subtask[] }
type DayCompany = Pick<Company, 'id' | 'name' | 'short' | 'workStart' | 'workEnd' | 'tz' | 'workDays' | 'sample'>
type DayLeave = Pick<Leave, 'userId' | 'companyId' | 'from' | 'to' | 'status'>
type DayMember = Pick<Membership, 'userId' | 'companyId' | 'reviewerId'>
type DayUser = Pick<User, 'id' | 'name'>

// --- daily:start
const DAY_MS = 864e5
/** a server that was down at closing time still sends it, up to this late */
const DAILY_LATE_MS = 2 * 36e5
/** too much on one person: this many open tasks, or this many late ones */
export const BUSY_OPEN = 5, BUSY_LATE = 3

/** the working day that has just ended there, and when the one before it ended. Nothing on days off and holidays */
export function dayEnded(c: DayCompany, leaves: DayLeave[], now: number): { from: number; to: number } | null {
  const k = clockOf(c, now)
  const to = Math.floor(now / 6e4) * 6e4 - ((k.at - k.end + 1440) % 1440) * 6e4
  if (now - to >= DAILY_LATE_MS) return null
  const day = clockOf(c, to).day - (k.night ? 1 : 0) // a night shift belongs to the day it started on
  const worked = (back: number) => {
    const at = to - back * DAY_MS - 6e4 // its last minute
    return k.days.includes((((day - back) % 7) + 7) % 7) &&
      !leaves.some((l) => !l.userId && (!l.companyId || l.companyId === c.id) && (!l.status || l.status === 'approved') && Date.parse(l.from) <= at && at < Date.parse(l.to))
  }
  if (!worked(0)) return null
  let back = 1
  while (back < 14 && !worked(back)) back++
  return { from: to - back * DAY_MS, to }
}

const tasksWord = (n: number) => (n === 1 ? 'مهمة واحدة' : n === 2 ? 'مهمتين' : n <= 10 ? `${n} مهام` : `${n} مهمة`)
const upTo3 = (list: string[]) => list.slice(0, 3).join('، ') + (list.length > 3 ? `، و${list.length - 3} كمان` : '')

/** the summary of one company's day, or nothing when there was no work to speak of */
export function dailyText(d: { tasks: DayTask[]; users: DayUser[]; memberships?: DayMember[] }, c: DayCompany, { from, to }: { from: number; to: number }): { title: string; body: string } | null {
  const tasks = d.tasks.filter((t) => t.companyId === c.id)
  // two words of the name, or more when someone else shares them
  const nameOf = (id?: string) => {
    const words = d.users.find((u) => u.id === id)?.name.trim().split(/\s+/)
    if (!words) return 'من غير مسؤول'
    let n = 2
    while (n < words.length && d.users.some((u) => u.id !== id && u.name.trim().split(/\s+/).slice(0, n).join(' ') === words.slice(0, n).join(' '))) n++
    return words.slice(0, n).join(' ')
  }

  // finished = handed in, however long the review takes, the same as in the score
  const done = tasks.filter((t) => {
    const at = Date.parse((t.status === 'done' || t.status === 'review' ? t.submittedAt ?? t.completedAt : undefined) ?? '')
    return at >= from && at < to
  })
  // everything handed in and not closed yet, from any day: with its reviewer, or waiting for the owner to receive it
  const pending = { review: 0, receive: 0 }
  for (const t of tasks) {
    if (t.status !== 'review' || !t.assigneeId || t.assigneeId === t.creatorId || t.peer) continue
    const people = (d.memberships ?? []).filter((m) => m.companyId === c.id)
    const reviewer = people.find((m) => m.userId === t.assigneeId)?.reviewerId
    pending[!t.reviewedAt && reviewer && reviewer !== t.assigneeId && people.some((m) => m.userId === reviewer) ? 'review' : 'receive']++
  }
  const doneBy = new Map<string, number>()
  for (const t of done) doneBy.set(nameOf(t.assigneeId), (doneBy.get(nameOf(t.assigneeId)) ?? 0) + 1)

  // open work: the tasks, and the steps that are on someone else or have a deadline of their own
  const isLate = (dueAt?: string) => !!dueAt && Date.parse(dueAt) < to
  const late: { title: string; userId?: string; dueAt: string }[] = []
  const load = new Map<string, { open: number; late: number }>()
  for (const t of tasks) {
    if (t.status !== 'todo' && t.status !== 'doing') continue
    const steps = stepDues(t)
    if (isLate(t.dueAt)) late.push({ title: t.title, userId: t.assigneeId, dueAt: t.dueAt! })
    else for (const x of steps) if (isLate(x.dueAt)) late.push({ title: x.title, userId: x.userId, dueAt: x.dueAt! })
    // one task counts once for each person with work in it
    for (const userId of new Set([t.assigneeId, ...steps.map((x) => x.userId)])) {
      if (!userId) continue
      const l = load.get(userId) ?? { open: 0, late: 0 }
      const mine = steps.filter((x) => x.userId === userId)
      l.open++
      if ((userId === t.assigneeId && isLate(t.dueAt)) || mine.some((x) => isLate(x.dueAt))) l.late++
      load.set(userId, l)
    }
  }
  if (!done.length && !load.size && !late.length && !pending.review && !pending.receive) return null
  late.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))
  const busy = [...load].filter(([, l]) => l.open >= BUSY_OPEN || l.late >= BUSY_LATE).sort(([, a], [, b]) => b.open + b.late - a.open - a.late)

  return {
    title: `ملخص النهارده في ${c.short || c.name}`,
    body: [
      done.length
        ? `خلص ${tasksWord(done.length)}: ${upTo3([...doneBy].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} (${n})`))}`
        : 'خلص: مفيش مهام خلصت',
      late.length ? `متأخر ${tasksWord(late.length)}: ${upTo3(late.map((t) => `${t.title} (${nameOf(t.userId)})`))}` : 'متأخر: مفيش',
      busy.length ? `عليه ضغط: ${upTo3(busy.map(([id, l]) => `${nameOf(id)} (${l.open} مفتوحة${l.late ? `، ${l.late} متأخرة` : ''})`))}` : 'عليه ضغط: محدش',
      ...(pending.receive ? [`مستني استلامك: ${tasksWord(pending.receive)}`] : []),
      ...(pending.review ? [`عند المراجعين: ${tasksWord(pending.review)}`] : []),
    ].join('\n'),
  }
}
// --- daily:end
