import { DEFAULT_TZ, shiftOf } from './shift'
import type { AttendanceRecord, Company, ID, Kpi, KpiPeriod, Leave, MonthlyRating, RatingCriterion, ReviewGrade, ReviewRecommendation, Task } from './types'

/* ---------- months ---------- */

export const monthKey = (d: Date | string = new Date()) => {
  const x = new Date(d)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`
}
export const monthStart = (key: string) => {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1)
}
export const shiftMonth = (key: string, n: number) => {
  const d = monthStart(key)
  d.setMonth(d.getMonth() + n)
  return monthKey(d)
}
export const inMonth = (iso: string | undefined, key: string) => !!iso && monthKey(iso) === key
export const monthLabel = (key: string, short = false) =>
  new Intl.DateTimeFormat('ar-EG-u-nu-latn', short ? { month: 'short' } : { month: 'long', year: 'numeric' }).format(monthStart(key))
export const lastMonths = (n: number, from = monthKey()) => Array.from({ length: n }, (_, i) => shiftMonth(from, i - n + 1))

/* ---------- monthly commitment score (out of 100) ---------- */

export type PartKey = 'delivery' | 'punctuality' | 'plan' | 'rating' | 'quality'

export const PARTS: { key: PartKey; label: string; weight: number; hint: string }[] = [
  { key: 'delivery', label: 'تسليم في الميعاد', weight: 35, hint: 'المهام اللي اتسلمت قبل ميعادها من كل مهام الشهر. المهمة اللي ما اتسلمتش في ميعادها بتاخد نسبة الخطوات اللي خلصت في ميعادها، والخطوة اللي ليها مسؤول لوحدها بتتحسب عليه هو. المهمة المتأجلة بتتحسب على ميعادها الأصلي لحد ما المدير يقبل السبب. وقت المراجعة مش محسوب على صاحب المهمة، والمهام اللي الواحد بيعملها لنفسه أو زميله بيطلبها منه مش داخلة' },
  { key: 'punctuality', label: 'الالتزام بالمواعيد', weight: 20, hint: 'أيام الحضور في الميعاد والانصراف في الميعاد، من كل أيام الشغل (الغياب من غير إجازة بيتحسب لو الشركة مفعّلاه)' },
  { key: 'plan', label: 'تنفيذ خطة اليوم', weight: 15, hint: 'المهام اللي اتسلمت في نفس اليوم من اللي اتختارت مع الحضور' },
  { key: 'rating', label: 'تقييم المدير', weight: 20, hint: 'متوسط تقييم المدير الشهري' },
  { key: 'quality', label: 'جودة الشغل', weight: 10, hint: 'متوسط تقييم المهام بعد ما تخلص' },
]

export interface ScorePart {
  key: PartKey
  label: string
  weight: number
  hint: string
  value: number | null // 0..1, null = no data this month
  detail: string
}

export interface MonthScore {
  score: number | null
  parts: ScorePart[]
}

interface ScoreInput {
  tasks: Task[]
  attendance: AttendanceRecord[]
  ratings: MonthlyRating[]
  companies?: Company[]
  leaves?: Leave[]
}

/* ---------- attendance days (Madar check-ins and Odoo) ---------- */

const dayIn = (d: string, tz = DEFAULT_TZ) => new Date(d).toLocaleDateString('en-CA', { timeZone: tz })
const dayOf = (d: Date | string) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
export const DEFAULT_WORKDAYS = [0, 1, 2, 3, 4] // Sunday .. Thursday

export interface AttendanceMonth {
  present: number
  onTime: number // came on time and didn't leave early
  late: number
  early: number
  absent: number
  absentDays: string[]
}

/**
 * One person's attendance in one company for a month, counted by day: a day with several
 * check-ins (a break, Odoo + Madar) counts once, judged by its first check-in and last check-out.
 */
/** when the work was handed over: sent for review, or finished when there was no review */
export const deliveredAt = (t: Task) => (t.status === 'done' || t.status === 'review' ? t.submittedAt ?? t.completedAt : undefined)

export function attendanceMonth(data: ScoreInput, userId: ID, companyId: ID, key: string, now = new Date()): AttendanceMonth {
  const all = data.attendance.filter((a) => a.userId === userId && a.companyId === companyId)
  const company = data.companies?.find((c) => c.id === companyId)
  // the working day a check-in belongs to: after midnight on a night shift is still yesterday
  const shiftDay = (a: AttendanceRecord) => (company ? shiftOf(company, a.checkInAt).day : dayOf(a.checkInAt))
  const days = new Map<string, AttendanceRecord[]>()
  for (const a of all) { const k = shiftDay(a); if (k.startsWith(key)) days.set(k, [...(days.get(k) ?? []), a]) }
  let onTime = 0, late = 0, early = 0
  for (const recs of days.values()) {
    const first = recs.reduce((x, y) => (x.checkInAt <= y.checkInAt ? x : y))
    const outs = recs.filter((r) => r.checkOutAt)
    const last = outs.length ? outs.reduce((x, y) => (x.checkOutAt! >= y.checkOutAt! ? x : y)) : null
    const isLate = first.late
    const isEarly = !!last?.earlyLeave
    if (isLate) late++
    if (isEarly) early++
    if (!isLate && !isEarly) onTime++
  }

  const absentDays: string[] = []
  if (company?.countAbsence && all.length) {
    // only from the first day this person has any attendance here, so nobody is marked absent before they started
    const first = new Date(all.reduce((m, a) => (a.checkInAt < m ? a.checkInAt : m), all[0].checkInAt))
    first.setHours(0, 0, 0, 0)
    const start = new Date(Math.max(+monthStart(key), +first))
    const end = new Date(Math.min(+monthStart(shiftMonth(key, 1)), +new Date(now.getFullYear(), now.getMonth(), now.getDate()))) // up to yesterday
    const work = company.workDays?.length ? company.workDays : DEFAULT_WORKDAYS
    const off = (data.leaves ?? []).filter((l) => (!l.status || l.status === 'approved') && (!l.companyId || l.companyId === companyId)).filter((l) => (l.userId ? l.userId === userId : !l.companyId || l.companyId === companyId))
    for (const d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
      if (!work.includes(d.getDay())) continue
      const k = dayOf(d)
      if (days.has(k)) continue
      const ds = +d, de = ds + 864e5
      if (off.some((l) => Date.parse(l.from) < de && Date.parse(l.to) > ds)) continue
      absentDays.push(k)
    }
  }
  return { present: days.size, onTime, late, early, absent: absentDays.length, absentDays }
}

export const CRITERIA: { key: RatingCriterion; label: string }[] = [
  { key: 'quality', label: 'جودة الشغل' },
  { key: 'speed', label: 'السرعة' },
  { key: 'teamwork', label: 'روح الفريق' },
  { key: 'initiative', label: 'المبادرة' },
  { key: 'discipline', label: 'الانضباط' },
]

export const ratingAvg = (r: MonthlyRating) => CRITERIA.reduce((s, c) => s + (r.scores[c.key] ?? 0), 0) / CRITERIA.length

const by = (at: string | undefined, due: string) => !!at && Date.parse(at) <= Date.parse(due)

/** The deadline the score goes by. A postponed task keeps the one it was given until whoever leads the work accepts the
 *  reason (or sets a new date themselves), so putting it off is never a way out of being late */
export const scoreDue = (t: Pick<Task, 'dueAt' | 'agreedDue'>) => t.agreedDue ?? t.dueAt

/** 0..1 for a task whose time is up: all of it when handed over on time, or else the part of its steps finished on
 *  time. Steps the person added alone, or that belong to someone else, don't count. A step ticked before the server
 *  kept times (0.14.15) has none, so months already scored don't move */
export function taskShare(t: Task): number {
  const due = scoreDue(t)!
  if (by(deliveredAt(t), due)) return 1
  const steps = t.subtasks.filter((x) => !x.own && (!x.assigneeId || x.assigneeId === t.assigneeId))
  return steps.length ? steps.filter((x) => x.done && by(x.doneAt, x.dueAt ?? due)).length / steps.length : 0
}

/** 0..1 for one person's steps in someone else's task (when it was put off, the new date is theirs too: it wasn't their call), those due this month and already decidable. null = none.
 *  A task handed over takes its unticked steps with it */
export function stepsShare(t: Task, userId: ID, key: string, now: Date): number | null {
  const all = t.subtasks.filter((x) => x.assigneeId === userId && !x.peer).map((x) => ({ at: x.done ? x.doneAt : deliveredAt(t), due: x.dueAt ?? t.dueAt }))
    .filter((x) => x.due && inMonth(x.due, key) && (x.at || new Date(x.due) < now))
  return all.length ? all.filter((x) => by(x.at, x.due!)).length / all.length : null
}

/** Is this person's own task part of that month's delivery score? Due that month and already decidable (handed over, or
 *  past due), and given by someone who leads them: work people set for themselves or ask of each other doesn't move a score */
export const countsIn = (t: Task, userId: ID, key: string, now: Date) =>
  t.assigneeId === userId && t.creatorId !== userId && !t.peer && inMonth(scoreDue(t), key) && (!!deliveredAt(t) || new Date(scoreDue(t)!) < now)

export function monthScore(data: ScoreInput, userId: ID, companyId: ID, key: string, now = new Date()): MonthScore {
  const mine = data.tasks.filter((t) => t.companyId === companyId && t.assigneeId === userId)

  const due = mine.filter((t) => countsIn(t, userId, key, now))
  // …and the steps their leads gave them in other people's tasks: one share per task
  const steps = data.tasks.filter((t) => t.companyId === companyId && t.assigneeId !== userId).map((t) => stepsShare(t, userId, key, now)).filter((x): x is number => x !== null)
  const items = due.length + steps.length
  const earned = due.reduce((s, t) => s + taskShare(t), 0) + steps.reduce((s, x) => s + x, 0)
  const earnedText = Number.isInteger(earned) ? String(earned) : (Math.floor(earned * 10) / 10).toFixed(1)

  const att = data.attendance.filter((a) => a.userId === userId && a.companyId === companyId && inMonth(a.checkInAt, key))
  const am = attendanceMonth(data, userId, companyId, key, now)
  const workDays = am.present + am.absent
  const extra = [am.late && `تأخير ${am.late}`, am.early && `خروج بدري ${am.early}`, am.absent && `غياب ${am.absent}`].filter(Boolean).join(' · ')

  const company = data.companies?.find((c) => c.id === companyId)
  const planned = att.flatMap((a) => a.plannedTaskIds.map((id) => ({ id, a })))
  const plannedDone = planned.filter(({ id, a }) => {
    const t = data.tasks.find((x) => x.id === id)
    const d = t && deliveredAt(t)
    if (!d) return false
    // done that day, or before the check-out when the day ran late
    return dayIn(d, company?.tz) <= dayIn(a.checkInAt, company?.tz) || (!!a.checkOutAt && d <= a.checkOutAt)
  })

  const rating = data.ratings.find((r) => r.userId === userId && r.companyId === companyId && r.month === key)

  const rated = mine.filter((t) => t.rating && inMonth(t.completedAt, key))
  const quality = rated.length ? rated.reduce((s, t) => s + (t.rating ?? 0), 0) / rated.length : null

  const values: Record<PartKey, { v: number | null; d: string }> = {
    delivery: { v: items ? earned / items : null, d: items ? `${earnedText} من ${items} مهمة` : 'مفيش مهام مستحقة' },
    punctuality: { v: workDays ? am.onTime / workDays : null, d: workDays ? `${am.onTime} من ${workDays} يوم في الميعاد${extra ? ` (${extra})` : ''}` : 'مفيش حضور مسجل' },
    plan: { v: planned.length ? plannedDone.length / planned.length : null, d: planned.length ? `${plannedDone.length} من ${planned.length} مهمة` : 'مفيش خطط يومية' },
    rating: { v: rating ? (ratingAvg(rating) - 1) / 4 : null, d: rating ? `${ratingAvg(rating).toFixed(1)} من 5` : 'لسه ما اتقيمش' },
    quality: { v: quality !== null ? (quality - 1) / 4 : null, d: quality !== null ? `${quality.toFixed(1)} من 5 (${rated.length} مهمة)` : 'مفيش مهام متقيمة' },
  }

  const parts: ScorePart[] = PARTS.map((p) => ({ ...p, value: values[p.key].v, detail: values[p.key].d }))
  const known = parts.filter((p) => p.value !== null)
  if (!known.length) return { score: null, parts }
  // parts with no data don't count against the person: their weight is spread over the rest
  const totalW = known.reduce((s, p) => s + p.weight, 0)
  const score = Math.round((known.reduce((s, p) => s + p.weight * (p.value as number), 0) / totalW) * 100)
  return { score, parts }
}

export const scoreTone = (s: number | null) =>
  s === null ? 'var(--muted)' : s >= 85 ? 'var(--green)' : s >= 70 ? 'var(--cyan-2)' : s >= 55 ? 'var(--amber)' : 'var(--rose)'

/* ---------- KPIs ---------- */

/** "2026-12", "2026-Q4" or "2026" */
export function kpiPeriodKey(p: KpiPeriod, d = new Date()) {
  return p === 'year' ? String(d.getFullYear()) : p === 'quarter' ? `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}` : monthKey(d)
}
/** "ديسمبر 2026", "الربع 4 من 2026", "سنة 2026" */
export function periodLabel(key: string) {
  const q = /^(\d{4})-Q(\d)$/.exec(key)
  return q ? `الربع ${q[2]} من ${q[1]}` : key.length === 4 ? `سنة ${key}` : monthLabel(key)
}
/** its period ended and the number hasn't been started over */
export const kpiEnded = (k: Kpi, now = new Date()) => !!k.periodKey && k.periodKey !== kpiPeriodKey(k.period, now)

/** 0..120 (capped), 100 = target met */
export function kpiAchievement(k: Pick<Kpi, 'target' | 'current' | 'higherIsBetter' | 'periodKey' | 'valueAt'>): number {
  if (k.higherIsBetter) return k.target ? Math.min(120, Math.round((k.current / k.target) * 100)) : 0
  if (k.current <= 0) return k.periodKey && !k.valueAt ? 0 : 120 // nothing entered yet isn't a perfect zero
  return Math.min(120, Math.round((k.target / k.current) * 100))
}

/** A KPI with children takes the weighted average of its children */
export function kpiRollup(k: Kpi, all: Kpi[]): number {
  const kids = all.filter((x) => x.parentId === k.id)
  if (!kids.length) return kpiAchievement(k)
  const w = kids.reduce((s, x) => s + x.weight, 0)
  return Math.round(kids.reduce((s, x) => s + kpiRollup(x, all) * x.weight, 0) / (w || 1))
}

export function personalKpiAchievement(kpis: Kpi[], userId: ID, companyId: ID): number | null {
  const mine = kpis.filter((k) => k.ownerUserId === userId && k.companyId === companyId)
  if (!mine.length) return null
  const w = mine.reduce((s, k) => s + k.weight, 0)
  return Math.round(mine.reduce((s, k) => s + Math.min(100, kpiRollup(k, kpis)) * k.weight, 0) / (w || 1))
}

/** Personal goals over a year: each closed period of that year, plus the running one */
export function yearKpiAchievement(kpis: Kpi[], userId: ID, companyId: ID, year: number, now = new Date()): number | null {
  const y = String(year)
  const mine = kpis.filter((k) => k.ownerUserId === userId && k.companyId === companyId)
  let sum = 0, weight = 0
  for (const k of mine) {
    const parts = (k.history ?? []).filter((h) => h.id.startsWith(y)).map((h) => Math.min(100, kpiAchievement({ ...k, current: h.value, target: h.target, valueAt: 'closed' })))
    if ((k.periodKey ?? String(now.getFullYear())).startsWith(y)) parts.push(Math.min(100, kpiRollup(k, kpis)))
    if (!parts.length) continue
    sum += (parts.reduce((a, b) => a + b, 0) / parts.length) * k.weight
    weight += k.weight
  }
  return weight ? Math.round(sum / weight) : null
}

export const PERIOD_LABEL = { month: 'شهري', quarter: 'ربع سنوي', year: 'سنوي' } as const

/* ---------- reviews ---------- */

export const GRADE_LABEL: Record<ReviewGrade, string> = {
  excellent: 'ممتاز',
  very_good: 'جيد جداً',
  good: 'جيد',
  fair: 'مقبول',
  weak: 'محتاج تحسين',
}
export const GRADE_COLOR: Record<ReviewGrade, string> = {
  excellent: '#15803D',
  very_good: '#733A8F',
  good: '#B5579A',
  fair: '#B45309',
  weak: '#BE3455',
}
export const RECOMMENDATION_LABEL: Record<ReviewRecommendation, string> = {
  promotion: 'ترقية',
  raise: 'زيادة مرتب',
  keep: 'يكمل في مكانه',
  improve: 'خطة تحسين',
}

export const suggestGrade = (score: number | null): ReviewGrade =>
  score === null ? 'good' : score >= 90 ? 'excellent' : score >= 80 ? 'very_good' : score >= 70 ? 'good' : score >= 60 ? 'fair' : 'weak'

export function yearAverage(data: ScoreInput, userId: ID, companyId: ID, year: number, now = new Date()) {
  const keys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((k) => monthStart(k) <= now)
  const scores = keys.map((k) => monthScore(data, userId, companyId, k, now).score).filter((s): s is number => s !== null)
  return scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null
}
