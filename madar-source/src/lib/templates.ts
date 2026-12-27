import { DEFAULT_WORKDAYS } from './performance'
import { shiftOf } from './shift'
import type { Company, Subtask, Task, TaskTemplate } from './types'
import { uid } from './utils'

/**
 * Task templates: ready-made steps for work that repeats. They live on the company's record
 * (company.taskTemplates), so everyone in the company can use them and only its admins can change them.
 * Deadlines are kept as working days after the day the template is used, at the end of the company's day.
 */

/** What a company starts with. The list becomes its own with the first change an admin makes */
export const STARTERS: TaskTemplate[] = [
  {
    id: 'tpl_onboard', title: 'استلام موظف جديد', description: 'اكتب اسم الموظف ووظيفته وأول يوم ليه هنا.', priority: 'high', days: 5,
    steps: [
      { id: 'a', title: 'تجهيز المكتب والجهاز', days: 1 },
      { id: 'b', title: 'استلام أوراق التعيين وتوقيع العقد', days: 1 },
      { id: 'c', title: 'عمل الإيميل وحسابات البرامج', days: 1 },
      { id: 'd', title: 'إضافته على مدار وإرسال كود الدخول', days: 1 },
      { id: 'e', title: 'تعريفه بالفريق وبنظام الشغل', days: 2 },
      { id: 'f', title: 'تسليمه أول مهمة ومتابعته فيها', days: 3 },
      { id: 'g', title: 'مراجعة أول أسبوع معاه', days: 5 },
    ],
  },
  {
    id: 'tpl_offboard', title: 'إنهاء خدمة موظف', description: 'اكتب اسم الموظف وآخر يوم شغل ليه هنا.', priority: 'high', days: 5,
    steps: [
      { id: 'a', title: 'تسليم الشغل المفتوح لزميل', days: 2 },
      { id: 'b', title: 'استلام العهدة والجهاز', days: 3 },
      { id: 'c', title: 'قفل الإيميل وحسابات البرامج', days: 4 },
      { id: 'd', title: 'تصفية المستحقات والإجازات', days: 5 },
      { id: 'e', title: 'تسليم شهادة الخبرة', days: 5 },
    ],
  },
  {
    id: 'tpl_purchase', title: 'طلب شراء', description: 'اكتب المطلوب والكمية والميزانية هنا.', priority: 'medium', days: 7,
    steps: [
      { id: 'a', title: 'تحديد المواصفات والكمية', days: 1 },
      { id: 'b', title: 'جمع 3 عروض أسعار', days: 3 },
      { id: 'c', title: 'مقارنة العروض وأخد الموافقة', days: 4 },
      { id: 'd', title: 'إصدار أمر الشراء', days: 5 },
      { id: 'e', title: 'الاستلام ومراجعة الفاتورة', days: 7 },
    ],
  },
  {
    id: 'tpl_meeting', title: 'تجهيز اجتماع', description: 'اكتب موضوع الاجتماع وميعاده والحاضرين هنا.', priority: 'medium', days: 2,
    steps: [
      { id: 'a', title: 'تحديد الميعاد والمكان ودعوة الحاضرين', days: 0 },
      { id: 'b', title: 'كتابة جدول الأعمال وإرساله', days: 1 },
      { id: 'c', title: 'تجهيز الأرقام والعروض المطلوبة', days: 1 },
      { id: 'd', title: 'إرسال المحضر وتوزيع المهام بعد الاجتماع', days: 2 },
    ],
  },
]

export const templatesOf = (c?: Pick<Company, 'taskTemplates'>): TaskTemplate[] => c?.taskTemplates ?? STARTERS

type Days = Pick<Company, 'workStart' | 'workEnd' | 'graceMinutes' | 'tz' | 'workDays'>
const nextDay = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)
const works = (c: Days, day: string) => (c.workDays?.length ? c.workDays : DEFAULT_WORKDAYS).includes(new Date(day + 'T00:00:00Z').getUTCDay())
const endOf = (c: Days, day: string) => shiftOf(c, day + 'T12:00:00Z').ends

/** The end of the working day `days` working days from now. 0 = today, or the next working day when today is off or already over */
export function dueIn(c: Days, days: number, now = new Date()): string {
  let day = shiftOf(c, now).day
  let left = days
  if (left === 0 && +endOf(c, day) <= +now) day = nextDay(day)
  for (;;) {
    if (left > 0) { day = nextDay(day); if (works(c, day)) left-- }
    else if (works(c, day)) return endOf(c, day).toISOString()
    else day = nextDay(day)
  }
}

/** Working days from one moment to another, the reverse of dueIn */
export function workDaysBetween(c: Days, from: string, to: string): number {
  const last = shiftOf(c, to).day
  let n = 0
  for (let day = nextDay(shiftOf(c, from).day); day <= last && n < 365; day = nextDay(day)) if (works(c, day)) n++
  return n
}

/** Where a template's steps fall. Kept while the form is open, so they follow the task's deadline when it moves */
export interface StepPlan { id: string; due?: string; steps: Record<string, string> }

/** Moving the task later moves the step with it. Moving it earlier only pulls in steps that would end up after it */
function stepDue(plan: StepPlan, stepId: string, taskDue?: string): string | undefined {
  const at = plan.steps[stepId]
  if (!at || !taskDue) return at
  const later = plan.due ? Math.max(0, Date.parse(taskDue) - Date.parse(plan.due)) : 0
  return new Date(Math.min(Date.parse(at) + later, Date.parse(taskDue))).toISOString()
}

/** The steps after the task's deadline changed. A step someone re-dated by hand stays where they put it */
export const moveSteps = (plan: StepPlan, steps: Subtask[], from?: string, to?: string): Subtask[] =>
  steps.map((x) => (plan.steps[x.id] && x.dueAt === stepDue(plan, x.id, from) ? { ...x, dueAt: stepDue(plan, x.id, to) } : x))

/** A new task's fields from a template. `dueAt` = a deadline already picked, `can` = the people this person may give a step to */
export function fromTemplate(t: TaskTemplate, c: Days, can: string[], dueAt?: string, now = new Date()): { fields: Pick<Task, 'title' | 'description' | 'priority' | 'subtasks'> & { dueAt?: string }; plan: StepPlan } {
  const plan: StepPlan = { id: t.id, due: t.days === undefined ? undefined : dueIn(c, t.days, now), steps: {} }
  const due = dueAt ?? plan.due
  const subtasks = t.steps.map((x): Subtask => {
    const id = uid('s_')
    if (x.days !== undefined) plan.steps[id] = dueIn(c, x.days, now)
    const at = stepDue(plan, id, due)
    return { id, title: x.title, done: false, ...(x.assigneeId && can.includes(x.assigneeId) ? { assigneeId: x.assigneeId } : {}), ...(at ? { dueAt: at } : {}) }
  })
  return { fields: { title: t.title, description: t.description, priority: t.priority, subtasks, ...(due ? { dueAt: due } : {}) }, plan }
}

/** A task that went well, as a template for the next time */
export const toTemplate = (t: Task, c: Days): TaskTemplate => ({
  id: uid('tpl_'), title: t.title, description: t.description, priority: t.priority,
  ...(t.dueAt ? { days: workDaysBetween(c, t.createdAt, t.dueAt) } : {}),
  steps: t.subtasks.map((x) => ({ id: uid('s_'), title: x.title, ...(x.assigneeId ? { assigneeId: x.assigneeId } : {}), ...(x.dueAt ? { days: workDaysBetween(c, t.createdAt, x.dueAt) } : {}) })),
})

/** Ready to save: no empty steps, and no step after the task itself */
export function cleanTemplate(t: TaskTemplate): TaskTemplate {
  const steps = t.steps.filter((x) => x.title.trim()).map((x) => ({ ...x, title: x.title.trim() }))
  const days = [t.days, ...steps.map((x) => x.days)].filter((x) => x !== undefined)
  return { ...t, title: t.title.trim(), description: t.description.trim(), steps, days: days.length ? Math.max(...days) : undefined }
}

/** "3 خطوات" */
export const stepsCount = (n: number) => (n === 0 ? 'من غير خطوات' : n === 1 ? 'خطوة واحدة' : n === 2 ? 'خطوتين' : `${n} ${n <= 10 ? 'خطوات' : 'خطوة'}`)
export const daysLabel = (n?: number) => (n === undefined ? 'ميعادها بيتحدد وقتها' : n === 0 ? 'في نفس اليوم' : n === 1 ? 'خلال يوم شغل' : n === 2 ? 'خلال يومين شغل' : `خلال ${n} ${n <= 10 ? 'أيام' : 'يوم'} شغل`)
