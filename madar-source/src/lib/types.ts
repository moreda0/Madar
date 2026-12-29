export type ID = string

/** viewer: sees the whole company, and changes only their own work, like an employee */
export type Role = 'admin' | 'manager' | 'viewer' | 'employee'
export type UnitType = 'division' | 'department' | 'team'
export type TaskStatus = 'todo' | 'doing' | 'review' | 'done'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'
export type CheckMethod = 'gps' | 'qr' | 'manual' | 'odoo'

export interface User {
  id: ID
  name: string
  phone?: string
  email?: string // used to sign in when sync is on
  waOptIn?: boolean // send my alerts on WhatsApp (needs sync + the madar-whatsapp function)
  waSince?: string // only alerts from this moment on
  gender?: 'f' | 'm' // how alerts speak about this person, masculine when not set
  initials: string
  adminTitle?: string // shown instead of "مدير عام" for this person, the role itself stays the same
  backupAt?: string // the owner's last backup file download
}

export interface Geofence {
  lat: number
  lng: number
  radius: number // meters
  label?: string
}

export interface Company {
  id: ID
  name: string
  short: string
  color: string
  workStart: string // "09:00"
  workEnd: string // "17:00"
  graceMinutes: number
  geofence?: Geofence
  strictGeofence: boolean
  /** only without online sync, or before the server keeps it (supabase/sync.sql) */
  qrSecret?: string
  /** the clock working hours are read on. Default Africa/Cairo */
  tz?: string
  sample?: boolean
  /** this company's attendance comes from its own Odoo database (madar-odoo) */
  odooLinked?: boolean
  /** working days, 0 = Sunday … 6 = Saturday. Default Sunday to Thursday */
  workDays?: number[]
  /** a working day with no check-in and no approved leave counts against the person */
  countAbsence?: boolean
  /** ready-made steps for work that repeats. Nothing here = the ones Madar comes with (lib/templates.ts) */
  taskTemplates?: TaskTemplate[]
}

export interface OrgUnit {
  id: ID
  companyId: ID
  parentId: ID | null
  type: UnitType
  name: string
  managerId?: ID
}

export interface Membership {
  userId: ID
  companyId: ID
  role: Role
  unitId?: ID
  title?: string
  /** checks this person's finished work before the owner receives it (lib/review.ts). Only the owner sets it */
  reviewerId?: ID
}

export interface Subtask {
  id: ID
  title: string
  done: boolean
  /** someone other than the person doing the task. Nothing here = theirs */
  assigneeId?: ID
  /** its own deadline. Nothing here = the task's */
  dueAt?: string // ISO
  // the server decides these three
  doneAt?: string
  /** added by the person doing the task: progress only, it can't raise their score */
  own?: boolean
  /** given by someone who doesn't lead its owner: stays out of the score */
  peer?: boolean
}

/** Work that repeats, written once. `days` = working days after the day it is used, nothing = picked when it is used */
export interface TaskTemplate {
  id: ID
  title: string
  description: string
  priority: Priority
  days?: number
  steps: { id: ID; title: string; assigneeId?: ID; days?: number }[]
}

export interface Comment {
  id: ID
  userId: ID
  text: string
  at: string
}

/** One time the person doing a task put its deadline off */
export interface Postpone {
  id: ID
  by: ID
  at: string
  from: string // ISO, the deadline before
  to: string // ISO
  reason: string
  /** who accepted the reason */
  okBy?: ID
}

export interface Task {
  id: ID
  companyId: ID
  title: string
  description: string
  status: TaskStatus
  priority: Priority
  assigneeId?: ID
  creatorId: ID
  unitId?: ID
  dueAt?: string // ISO
  /** the deadline before it was put off, while the reason isn't accepted: the score goes by it (lib/postpone.ts). The server decides it */
  agreedDue?: string
  postpones?: Postpone[]
  remindBefore: number // minutes, 0 = none
  subtasks: Subtask[]
  comments: Comment[]
  createdAt: string
  completedAt?: string
  /** handed in for review: this is when the work was delivered, however long the review takes */
  submittedAt?: string
  /** the reviewer said it's good, and who that was. Goes away when the work is sent back */
  reviewedAt?: string
  reviewedBy?: ID
  /** Madar's owner, who received it and closed it */
  receivedBy?: ID
  rating?: number // 1..5 quality rating given when the task is done
  ratedBy?: ID
  meetingId?: ID // came out of a meeting's minutes
  /** can't be handed in or closed until whoever does it puts a photo on it (supabase/files.sql) */
  needsPhoto?: boolean
  /** asked for by a colleague who doesn't lead this person: stays out of the score. The server decides it */
  peer?: boolean
}

export type NotificationKind =
  | 'assigned'
  | 'reminder'
  | 'overdue'
  | 'comment'
  | 'status'
  | 'attendance'
  | 'performance'
  | 'meeting'
  | 'system'

export interface AppNotification {
  id: ID
  userId: ID
  companyId?: ID
  kind: NotificationKind
  title: string
  body: string
  taskId?: ID
  postId?: ID
  at: string
  read: boolean
}

/** An announcement to people of one company. Each of them has to confirm reading it */
export interface Post {
  id: ID
  companyId: ID
  authorId: ID
  title: string
  body: string
  /** fixed when it's sent: whoever joins later isn't asked */
  toIds: ID[]
  at: string
  remindedAt?: string
}

/** One person opened a task that is on them (taskId), or confirmed reading an announcement (postId). id = "<task or post>:<person>" */
export interface Receipt {
  id: ID
  companyId: ID
  userId: ID
  taskId?: ID
  postId?: ID
  /** who asked for the task, or sent the announcement: they see it */
  byId: ID
  at: string
}

export interface AttendanceRecord {
  id: ID
  userId: ID
  companyId: ID
  checkInAt: string
  checkOutAt?: string
  method: CheckMethod
  location?: { lat: number; lng: number; accuracy?: number }
  distanceM?: number
  insideFence?: boolean
  late: boolean
  /** checked out before the company's end time (minus grace) */
  earlyLeave?: boolean
  /** the check-out time was typed in afterwards */
  checkOutFixed?: boolean
  /** set by the server: the time or the code couldn't be confirmed when it happened */
  unverified?: 'offline' | 'code'
  plannedTaskIds: ID[]
  note?: string
  /** came from Odoo (hr.attendance id) */
  odooId?: number
}

/** Time off for one person, or a public holiday for a company (no userId) / everyone (no companyId). From Odoo, or asked for in Madar. */
export interface Leave {
  id: ID
  userId?: ID
  companyId?: ID
  from: string // ISO
  to: string // ISO
  type: string
  holiday?: boolean
  source?: 'odoo' | 'madar'
  /** requests made in Madar wait for a manager. Nothing here = approved */
  status?: 'pending' | 'approved' | 'rejected'
  note?: string
  at?: string
  decidedBy?: ID
  decidedAt?: string
}

/* ---------- performance (phase 3) ---------- */

export type KpiPeriod = 'month' | 'quarter' | 'year'

/** Cascading KPI: a company goal can break down into unit goals, then personal goals */
export interface Kpi {
  id: ID
  companyId: ID
  parentId: ID | null
  title: string
  unit: string // e.g. "جنيه", "%", "عميل"
  target: number
  current: number
  higherIsBetter: boolean
  period: KpiPeriod
  ownerUnitId?: ID // goal of a division/department/team
  ownerUserId?: ID // personal goal
  weight: number // 1..5, used when averaging achievement
  /** the period `current` is about: "2026-12", "2026-Q4" or "2026" */
  periodKey?: string
  /** when `current` was last entered in this period */
  valueAt?: string
  /** a number its owner entered, waiting for a manager */
  proposed?: number
  proposedAt?: string
  /** closed periods. id = periodKey */
  history?: { id: string; value: number; target: number }[]
}

export type RatingCriterion = 'quality' | 'speed' | 'teamwork' | 'initiative' | 'discipline'

/** A manager's monthly rating of one person in one company */
export interface MonthlyRating {
  id: ID
  companyId: ID
  userId: ID
  raterId: ID
  month: string // "2026-10"
  scores: Record<RatingCriterion, number> // 1..5
  note?: string
  at: string
}

export type ReviewGrade = 'excellent' | 'very_good' | 'good' | 'fair' | 'weak'
export type ReviewRecommendation = 'promotion' | 'raise' | 'keep' | 'improve'

export interface AnnualReview {
  id: ID
  companyId: ID
  userId: ID
  reviewerId: ID
  year: number
  avgScore: number | null // average monthly commitment score
  kpiAchievement: number | null // 0..100
  grade: ReviewGrade
  recommendation: ReviewRecommendation
  strengths: string
  improvements: string
  at: string
}

export type PromotionStatus = 'proposed' | 'approved' | 'rejected'

export interface Promotion {
  id: ID
  companyId: ID
  userId: ID
  proposedBy: ID
  fromTitle?: string
  toTitle: string
  toRole?: Role
  reason: string
  effectiveDate: string // yyyy-mm-dd
  /** approved, and waiting for its date */
  pendingApply?: boolean
  appliedAt?: string
  status: PromotionStatus
  decidedBy?: ID
  decidedAt?: string
  at: string
}

/* ---------- meetings: recording -> minutes + tasks ---------- */

/** live = recorded in Madar, upload = an audio file, text = pasted notes/transcript, whatsapp = sent in from outside (Instinct) */
export type MeetingSource = 'live' | 'upload' | 'text' | 'whatsapp'

export interface Meeting {
  id: ID
  companyId: ID
  title: string
  at: string // when it happened
  durationMin?: number
  source: MeetingSource
  attendeeIds: ID[]
  transcript: string
  summary: string
  decisions: string[]
  points: string[] // what was discussed
  taskIds: ID[]
  createdBy: ID
}
