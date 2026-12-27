import type { CellObject, Feature, FileContent, SheetData } from 'write-excel-file/universal-single-thread'
import {
  attendanceMonth, countsIn, scoreDue, deliveredAt, GRADE_LABEL, inMonth, monthKey, monthLabel, monthScore, monthStart, PARTS, shiftMonth, stepsShare, suggestGrade, taskShare,
} from './performance'
import type { AttendanceRecord, Company, ID, Leave, Membership, MonthlyRating, OrgUnit, Task, User } from './types'
import { fmtShortDate, PRIORITY_LABEL, roleLabel, STATUS_LABEL } from './utils'

/**
 * The monthly Excel report of a team: scores, tasks, attendance, and how it's all counted.
 * Every number comes from performance.ts, the same functions the Performance screen uses, so the two can't differ.
 */

export interface ReportData {
  users: User[]
  units: OrgUnit[]
  companies: Company[]
  tasks: Task[]
  attendance: AttendanceRecord[]
  ratings: MonthlyRating[]
  leaves: Leave[]
}

export interface ReportSheet {
  sheet: string
  data: SheetData
  columns: { width: number }[]
  rightToLeft: true
  orientation: 'landscape'
  showGridLines: false
  stickyRowsCount?: number
  stickyColumnsCount?: number
  autoFilter?: { from: { row: number; column: number }; to: { row: number; column: number } }
}

const NONE = '—'
const DATE = 'dd/mm/yyyy hh:mm AM/PM'
const LINE = '#E3D6E9'

type Col = { title: string; width: number; align?: 'center'; format?: string }
type Val = string | number | Date | null | CellObject

/** Excel has no timezones: write the time as this device's clock shows it, like the app */
const wall = (iso: string) => { const d = new Date(iso); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes())) }

const TONE = { good: { textColor: '#15803D' }, warn: { textColor: '#B45309' }, bad: { textColor: '#BE3455' }, quiet: { textColor: '#76607F' } }
const scoreStyle = (s: number): Partial<CellObject> => ({
  fontWeight: 'bold', ...(s >= 85 ? { backgroundColor: '#DCF3E3', ...TONE.good } : s >= 70 ? { backgroundColor: '#EFE4F5', textColor: '#733A8F' } : s >= 55 ? { backgroundColor: '#FCEBD3', ...TONE.warn } : { backgroundColor: '#FBE0E6', ...TONE.bad }),
} as Partial<CellObject>)

/** title rows, a header row, then the rows. A cell with nothing to say shows a dash, never a zero */
function table(name: string, title: string, notes: string[], cols: Col[], rows: Val[][], filter = true): ReportSheet {
  const cell = (v: Val, c: Col): CellObject => {
    const own = v !== null && typeof v === 'object' && !(v instanceof Date) ? v : { value: v }
    const empty = own.value === null || own.value === undefined || own.value === NONE
    return {
      align: c.align ?? 'right', alignVertical: 'center', wrap: !c.align, borderStyle: 'thin', borderColor: LINE,
      ...(typeof own.value === 'number' && c.format ? { format: c.format } : {}),
      ...(own.value instanceof Date ? { format: DATE } : {}),
      ...own,
      ...(empty ? { value: NONE, align: 'center' as const, ...TONE.quiet } : {}),
    } as CellObject
  }
  const head: SheetData = [
    [{ value: title, fontWeight: 'bold', fontSize: 15, textColor: '#733A8F', height: 28, align: 'right', alignVertical: 'center' }],
    ...notes.map((n) => [{ value: n, height: 19, align: 'right', ...TONE.quiet } as CellObject]),
    [],
    cols.map((c) => ({ value: c.title, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: '#733A8F', align: 'center', alignVertical: 'center', wrap: true, height: 34, borderStyle: 'thin', borderColor: LINE }) as CellObject),
  ]
  return {
    sheet: name,
    data: [...head, ...rows.map((r) => r.map((v, i) => cell(v, cols[i])))],
    columns: cols.map((c) => ({ width: c.width })),
    rightToLeft: true, orientation: 'landscape', showGridLines: false,
    stickyRowsCount: head.length, stickyColumnsCount: 1,
    ...(filter && rows.length ? { autoFilter: { from: { row: head.length, column: 1 }, to: { row: head.length + rows.length, column: cols.length } } } : {}),
  }
}

/** One row of the tasks sheet. `share` is what it adds to the delivery score (0..1), null when it stays out of it */
export interface ReportTask { userId: ID; task: Task; steps: boolean; due?: string; at?: string; share: number | null; result: string; tone: keyof typeof TONE; why?: string }

/** A person's tasks for the month: due in it or handed over in it, no-deadline ones created in it, and (this month only)
 *  late ones still open from before. Then their steps in other people's tasks */
export function reportTasks(tasks: Task[], userId: ID, companyId: ID, key: string, now: Date): ReportTask[] {
  const out: ReportTask[] = []
  for (const t of tasks) {
    if (t.companyId !== companyId) continue
    if (t.assigneeId !== userId) {
      const share = stepsShare(t, userId, key, now)
      if (share !== null) out.push({ userId, task: t, steps: true, due: t.dueAt, share, result: share === 1 ? 'خطواته خلصت في ميعادها' : share > 0 ? 'جزء من خطواته في ميعاده' : 'خطواته اتأخرت', tone: share === 1 ? 'good' : share > 0 ? 'warn' : 'bad' })
      continue
    }
    const at = deliveredAt(t)
    const sd = scoreDue(t)
    const over = !!sd && new Date(sd) < now
    const carried = key === monthKey(now) && over && !at && sd! < monthStart(key).toISOString()
    if (!inMonth(sd, key) && !inMonth(at, key) && !(!sd && !at && inMonth(t.createdAt, key)) && !carried) continue
    const counted = countsIn(t, userId, key, now)
    const onTime = !!at && !!sd && Date.parse(at) <= Date.parse(sd)
    const [result, tone] = ((): [string, keyof typeof TONE] =>
      !sd ? [at ? 'اتسلمت، من غير ميعاد' : 'من غير ميعاد', 'quiet'] : at ? (onTime ? ['في الميعاد', 'good'] : [t.agreedDue && Date.parse(at) <= Date.parse(t.dueAt!) ? 'اتأجلت من غير موافقة' : 'اتسلمت متأخرة', 'warn']) : over ? [t.agreedDue && new Date(t.dueAt!) >= now ? 'فات ميعادها الأصلي واتأجلت' : 'متأخرة ولسه ما اتسلمتش', 'bad'] : ['لسه في وقتها', 'quiet'])()
    const why = counted ? undefined
      : t.creatorId === userId ? 'عاملها لنفسه' : t.peer ? 'طلب من زميل' : !sd ? 'من غير ميعاد' : !inMonth(sd, key) ? `محسوبة على ${monthLabel(monthKey(sd))}` : 'ميعادها لسه ما جاش'
    out.push({ userId, task: t, steps: false, due: t.dueAt, at, share: counted ? taskShare(t) : null, result, tone, why })
  }
  return out.sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'))
}

/** the months there's anything to report on, newest first, at most a year back */
export function reportMonths(d: Pick<ReportData, 'tasks' | 'attendance' | 'ratings'>, companyId: ID, now = new Date()): string[] {
  const here = <T extends { companyId: ID }>(xs: T[]) => xs.filter((x) => x.companyId === companyId)
  const seen = [...here(d.tasks).map((t) => monthKey(t.createdAt)), ...here(d.attendance).map((a) => monthKey(a.checkInAt)), ...here(d.ratings).map((r) => r.month)]
  const first = seen.reduce((a, b) => (a < b ? a : b), monthKey(now))
  return Array.from({ length: 12 }, (_, i) => shiftMonth(monthKey(now), -i)).filter((k) => k >= first)
}

/** in the first week of a month people want the one that just closed */
export const defaultReportMonth = (months: string[], now = new Date()) => (now.getDate() <= 7 && months[1] ? months[1] : months[0])

export function buildReport(d: ReportData, company: Company, team: Membership[], key: string, now = new Date()): ReportSheet[] {
  const user = (id: ID) => d.users.find((u) => u.id === id)
  const name = (id: ID) => user(id)?.name ?? NONE
  const unit = (m: Membership) => d.units.find((u) => u.id === m.unitId)?.name ?? null
  const units = team.some((m) => unit(m))
  const running = key === monthKey(now)
  const head = `${company.name} · ${monthLabel(key)}`
  const soFar = running ? [`الأرقام لحد ${fmtShortDate(now)}، والشهر لسه ما خلصش`] : []

  const people = team
    .map((m) => ({
      m,
      score: monthScore(d, m.userId, company.id, key, now),
      last: monthScore(d, m.userId, company.id, shiftMonth(key, -1), now).score,
      att: attendanceMonth(d, m.userId, company.id, key, now),
      tasks: reportTasks(d.tasks, m.userId, company.id, key, now),
    }))
    .sort((a, b) => (b.score.score ?? -1) - (a.score.score ?? -1))
  const scored = people.flatMap((p) => (p.score.score === null ? [] : [p.score.score]))
  const avg = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null

  const summary = table('ملخص الشهر', `تقرير الأداء الشهري · ${head}`,
    [...soFar, `متوسط درجات الفريق: ${avg ?? NONE}`, `علامة ${NONE} معناها إن مفيش بيانات في الشهر ده، ومش بتتحسب على الموظف`],
    [
      { title: 'الموظف', width: 26 }, { title: 'الوظيفة', width: 22 }, ...(units ? [{ title: 'القسم', width: 20 }] : []),
      { title: 'الدرجة من 100', width: 10, align: 'center' }, { title: 'المستوى', width: 13, align: 'center' }, { title: 'الشهر اللي فات', width: 10, align: 'center' },
      ...PARTS.map((p): Col => ({ title: `${p.label} (${p.weight}%)`, width: 14, align: 'center', format: '0%' })),
      { title: 'مهام محسوبة', width: 10, align: 'center' }, { title: 'في الميعاد', width: 10, align: 'center' }, { title: 'مش في الميعاد', width: 10, align: 'center' }, { title: 'كل اللي سلّمه في الشهر', width: 13, align: 'center' },
    ],
    people.map(({ m, score, last, tasks }) => {
      const counted = tasks.filter((t) => t.share !== null)
      const onTime = counted.filter((t) => t.tone === 'good').length
      const s = score.score
      return [
        { value: name(m.userId), fontWeight: 'bold' }, m.title || roleLabel(m.role, user(m.userId)), ...(units ? [unit(m)] : []),
        s === null ? null : ({ value: s, ...scoreStyle(s) } as CellObject), s === null ? null : GRADE_LABEL[suggestGrade(s)], last,
        ...score.parts.map((p) => p.value),
        counted.length || null, counted.length ? onTime : null, counted.length ? counted.length - onTime : null, tasks.filter((t) => inMonth(t.at, key)).length || null,
      ]
    }))

  const rows = people.flatMap((p) => p.tasks)
  const tasks = table('المهام', `مهام الموظفين · ${head}`,
    [...soFar, 'استخدم السهم اللي جنب «الموظف» عشان تشوف مهام شخص واحد'],
    [
      { title: 'الموظف', width: 24 }, { title: 'المهمة', width: 44 }, { title: 'طلبها', width: 22 }, { title: 'الأولوية', width: 10, align: 'center' }, { title: 'الحالة', width: 13, align: 'center' },
      { title: 'الميعاد', width: 20, align: 'center' }, { title: 'اتسلمت', width: 20, align: 'center' }, { title: 'النتيجة', width: 25, align: 'center' }, { title: 'الخطوات', width: 11, align: 'center' },
      { title: 'نصيبها في الدرجة', width: 11, align: 'center', format: '0%' }, { title: 'ليه مش محسوبة', width: 23, align: 'center' }, { title: 'تقييم الجودة من 5', width: 11, align: 'center' },
    ],
    rows.map(({ userId, task: t, steps, due, at, share, result, tone, why }) => {
      // the mark keeps «2 من 3» in order in a centered cell
      const list = steps ? t.subtasks.filter((x) => x.assigneeId === userId) : t.subtasks
      return [
        name(userId), steps ? `خطوات في مهمة ${name(t.assigneeId ?? '')}: ${t.title}` : t.title, name(t.creatorId), PRIORITY_LABEL[t.priority], STATUS_LABEL[t.status],
        due ? wall(due) : null, at ? wall(at) : null, { value: result, ...TONE[tone] } as CellObject, list.length ? `\u200f${list.filter((x) => x.done).length} من ${list.length}` : null,
        share, why ?? null, steps ? null : t.rating ?? null,
      ]
    }))

  const any = people.some((p) => p.att.present || p.att.absent)
  const attendance = table('الحضور', `الحضور والانصراف · ${head}`,
    [
      ...soFar,
      ...(any ? [] : ['مفيش أي حضور متسجل في مدار للشهر ده، فالحضور مش داخل في درجة أي حد']),
      'اللي قدامه «مفيش حضور متسجل» مش معناه إنه غاب، ومش بيتحسب عليه',
      company.countAbsence ? 'الغياب: أيام الشغل اللي مفيهاش حضور ولا إجازة متوافق عليها' : 'حساب الغياب مش مفعّل في الشركة، فالتقرير ده ما بيقولش مين غاب',
    ],
    [
      { title: 'الموظف', width: 26 }, { title: 'البيان', width: 24, align: 'center' }, { title: 'أيام الحضور المتسجلة', width: 14, align: 'center' }, { title: 'في الميعاد', width: 11, align: 'center' },
      { title: 'تأخير', width: 11, align: 'center' }, { title: 'خروج بدري', width: 11, align: 'center' }, ...(company.countAbsence ? [{ title: 'غياب', width: 11, align: 'center' as const }] : []),
    ],
    [...people].sort((a, b) => name(a.m.userId).localeCompare(name(b.m.userId), 'ar')).map(({ m, att }) => {
      const has = att.present + att.absent > 0
      const n = (v: number) => (has ? v : null)
      return [{ value: name(m.userId), fontWeight: 'bold' }, has ? 'متسجل' : ({ value: 'مفيش حضور متسجل', ...TONE.quiet } as CellObject), n(att.present), n(att.onTime), n(att.late), n(att.early), ...(company.countAbsence ? [n(att.absent)] : [])]
    }), false)

  const tall = (text: string) => 18 * Math.max(1, Math.ceil(text.length / 100)) + 4
  const how = table('طريقة الحساب', 'الدرجة بتتحسب إزاي', ['نفس الحساب اللي في شاشة الأداء في مدار'],
    [{ title: 'البند', width: 24 }, { title: 'الوزن', width: 10, align: 'center', format: '0%' }, { title: 'بيتحسب من إيه', width: 90 }],
    [
      ...PARTS.map((p): Val[] => [{ value: p.label, fontWeight: 'bold', height: tall(p.hint) }, p.weight / 100, p.hint]),
      ...([
        ['بند من غير بيانات', 'مش بيتحسب على الموظف، ووزنه بيتوزع على باقي البنود. عشان كده ممكن اتنين درجتهم زي بعض وواحد فيهم اتقاس على بند واحد بس'],
        ['نصيب المهمة في الدرجة', 'كاملة لو اتسلمت في ميعادها. لو لأ، بتاخد نسبة خطواتها اللي خلصت في ميعادها، ولو ملهاش خطوات بتبقى صفر'],
        ['المستويات', 'ممتاز من 90، جيد جداً من 80، جيد من 70، مقبول من 60، وأقل من كده محتاج تحسين'],
      ].map(([a, b]): Val[] => [{ value: a, fontWeight: 'bold', height: tall(b) }, null, b])),
    ], false)

  return [summary, tasks, attendance, how]
}

/** printed one page wide, and text read right to left even when it starts with a Latin word or a number */
const arabicPage: Feature<string | FileContent> = { files: { transform: { 'xl/styles.xml': { transform: (xml) => xml.replace(/<alignment (?=[^>]*horizontal="right")/g, '<alignment readingOrder="2" ') }, 'xl/worksheets/sheet{id}.xml': { transform: (xml) => xml
  .replace('<dimension ', '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ')
  .replace('<pageSetup ', '<pageSetup fitToWidth="1" fitToHeight="0" ') } } } }

export const reportFileName = (company: Company, key: string) => `مدار - ${company.short.replace(/[\\/:*?"<>|]/g, ' ').trim()} - ${monthLabel(key)}.xlsx`

export async function reportFile(sheets: ReportSheet[]): Promise<Blob> {
  // loaded only when someone asks for a report
  const { default: write } = await import('write-excel-file/universal-single-thread')
  return write(sheets, { fontFamily: 'Arial', fontSize: 11, features: [arabicPage] }).toBlob()
}

export async function downloadReport(d: ReportData, company: Company, team: Membership[], key: string) {
  const url = URL.createObjectURL(await reportFile(buildReport(d, company, team, key)))
  const a = document.createElement('a')
  a.href = url
  a.download = reportFileName(company, key)
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
