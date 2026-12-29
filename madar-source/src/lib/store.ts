import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type {
  AppNotification,
  AnnualReview,
  AttendanceRecord,
  Company,
  Kpi,
  Leave,
  MonthlyRating,
  Promotion,
  Comment,
  ID,
  Meeting,
  Membership,
  Role,
  OrgUnit,
  Post,
  Receipt,
  Task,
  TaskTemplate,
  User,
} from './types'
import { isPeerWork, leadsOf, roleIn, stepOwners } from './access'
import { kpiPeriodKey } from './performance'
import { postStatus, workersOf } from './receipts'
import { canAcceptPostpone, goodPostpone, postponeState, REASON_MIN } from './postpone'
import { buildSeed } from './seed'
import { needsReceipt, owner, reviewerOf, settleReview, waitsFor } from './review'
import { settleSteps } from './steps'
import { isEarlyLeave, isLate, shiftOf } from './shift'
import { kvDel, kvGet, saver } from './storage'
import { templatesOf } from './templates'
import { fmtDay, fmtShortDate, fmtTime, randomSecret, uid, STATUS_LABEL } from './utils'
import { did } from './words'

/**
 * Local data layer: the copy on this device, which every screen reads from, so the app works offline.
 * lib/sync.ts keeps it equal to the server when online sync is on.
 */

export interface Data {
  users: User[]
  companies: Company[]
  units: OrgUnit[]
  memberships: Membership[]
  tasks: Task[]
  notifications: AppNotification[]
  attendance: AttendanceRecord[]
  firedReminders: Record<string, true>
  kpis: Kpi[]
  ratings: MonthlyRating[]
  reviews: AnnualReview[]
  promotions: Promotion[]
  meetings: Meeting[]
  leaves: Leave[]
  posts: Post[]
  receipts: Receipt[]
}

interface Session {
  currentUserId: ID | null
  onboarded: boolean
}

interface Actions {
  login: (userId: ID) => void
  logout: () => void

  addUser: (u: Omit<User, 'id'>) => ID
  updateUser: (id: ID, patch: Partial<User>) => void

  addCompany: (c: Omit<Company, 'id' | 'qrSecret'>, ownerId: ID) => ID
  updateCompany: (id: ID, patch: Partial<Company>) => void
  removeCompany: (id: ID) => void
  rotateQr: (id: ID) => void
  /** adds the template, or replaces the one with the same id */
  saveTemplate: (companyId: ID, t: TaskTemplate) => void
  removeTemplate: (companyId: ID, id: ID) => void

  addUnit: (u: Omit<OrgUnit, 'id'>) => ID
  updateUnit: (id: ID, patch: Partial<OrgUnit>) => void
  removeUnit: (id: ID) => void

  upsertMembership: (m: Membership) => void
  removeMembership: (userId: ID, companyId: ID) => void
  /** from one company to another. Their open tasks go along, or stay behind with nobody on them */
  moveMember: (userId: ID, from: ID, to: ID, opts: { role: Role; takeTasks: boolean }, actorId: ID) => void

  addTask: (t: Omit<Task, 'id' | 'createdAt' | 'comments'>, actorId: ID) => ID
  /** the same work for several people: each gets their own copy, to finish and be scored on alone */
  addTaskFor: (t: Omit<Task, 'id' | 'createdAt' | 'comments' | 'assigneeId'>, assigneeIds: ID[], actorId: ID) => ID[]
  updateTask: (id: ID, patch: Partial<Task>, actorId: ID) => void
  /** handed-in work goes back to whoever did it, with what to fix as a comment */
  returnTask: (id: ID, note: string, actorId: ID) => void
  /** the person doing it moves the deadline, with a reason. false = not allowed (lib/postpone.ts) */
  postponeTask: (id: ID, to: string, reason: string, actorId: ID) => boolean
  /** the reason is good: from now on the new deadline is the one that counts */
  acceptPostpone: (id: ID, actorId: ID) => void
  removeTask: (id: ID) => void
  addComment: (taskId: ID, userId: ID, text: string) => void

  /** the first time someone opens a task that is on them */
  seeTask: (taskId: ID, userId: ID) => void

  addPost: (p: Pick<Post, 'companyId' | 'title' | 'body' | 'toIds'>, authorId: ID) => ID
  removePost: (id: ID) => void
  confirmPost: (id: ID, userId: ID) => void
  /** alerts whoever hasn't confirmed yet. Returns how many */
  remindPost: (id: ID) => number

  notify: (n: Omit<AppNotification, 'id' | 'at' | 'read'> & { id?: ID }) => void
  markRead: (id: ID) => void
  markAllRead: (userId: ID) => void
  clearRead: (userId: ID) => void
  /** my read alerts older than two months */
  pruneAlerts: (userId: ID) => void
  markReminderFired: (key: string) => void

  checkIn: (r: Omit<AttendanceRecord, 'id' | 'late'>) => AttendanceRecord
  /** at = a time typed in later, for a forgotten check-out */
  checkOut: (id: ID, note?: string, at?: string) => void
  askLeave: (l: Pick<Leave, 'companyId' | 'from' | 'to' | 'type' | 'note'>, userId: ID) => void
  decideLeave: (id: ID, approve: boolean, deciderId: ID) => void
  removeLeave: (id: ID) => void

  addKpi: (k: Omit<Kpi, 'id'>) => ID
  updateKpi: (id: ID, patch: Partial<Kpi>) => void
  removeKpi: (id: ID) => void
  /** the person who owns a KPI sends in its number; it counts once a manager confirms */
  proposeKpi: (id: ID, value: number, userId: ID) => void
  decideKpi: (id: ID, approve: boolean, deciderId: ID) => void
  /** closes the period that ended (kept in the history) and starts the current one */
  startKpiPeriod: (id: ID) => void
  rateMonth: (r: Omit<MonthlyRating, 'id' | 'at'>) => void
  rateTask: (taskId: ID, rating: number, raterId: ID) => void
  saveReview: (r: Omit<AnnualReview, 'id' | 'at'>) => void
  proposePromotion: (p: Omit<Promotion, 'id' | 'at' | 'status'>) => void
  decidePromotion: (id: ID, approve: boolean, deciderId: ID) => void
  /** approved promotions whose date has come, in the companies this person runs */
  applyDuePromotions: (userId: ID) => void

  addMeeting: (m: Omit<Meeting, 'id'>) => ID
  updateMeeting: (id: ID, patch: Partial<Meeting>) => void
  removeMeeting: (id: ID) => void

  resetToSample: () => void
  startFresh: () => void
  /** leave nothing on this device (signing out) */
  wipe: () => void
}

export type State = Data & Session & Actions

export const emptyData = (): Data => ({
  users: [], companies: [], units: [], memberships: [], tasks: [], notifications: [], attendance: [], firedReminders: {},
  kpis: [], ratings: [], reviews: [], promotions: [], meetings: [], leaves: [], posts: [], receipts: [],
})

const todayKey = () => shiftOf({ workStart: '00:01', workEnd: '23:59', graceMinutes: 0 }, new Date()).day

const seedData = (): Data => buildSeed()

export const useStore = create<State>()(
  persist(
    (set, get) => {
      const userOf = (id?: ID) => get().users.find((u) => u.id === id)
      const nameOf = (id?: ID) => userOf(id)?.name.split(' ')[0] ?? 'حد'
      // a fixed id makes the notification idempotent (several synced devices may raise the same reminder)
      const push = (n: Omit<AppNotification, 'id' | 'at' | 'read'> & { id?: ID }) =>
        set((s) => {
          // already there, or already cleared once
          if (n.id && (s.notifications.some((x) => x.id === n.id) || s.firedReminders[`gone:${n.id}`])) return s
          return { notifications: [{ ...n, id: n.id ?? uid('n_'), at: new Date().toISOString(), read: false }, ...s.notifications] }
        })

      /** tell people about the steps they were just given, and the task's people about a step someone else finished */
      const tellSteps = (before: Task | null, t: Task, actorId: ID) => {
        const was = (id: ID) => before?.subtasks.find((x) => x.id === id)
        for (const u of stepOwners(t)) {
          const got = t.subtasks.filter((x) => x.assigneeId === u && !x.done && was(x.id)?.assigneeId !== u)
          if (u === actorId || !got.length) continue
          const what = got.length === 1 ? 'خطوة' : got.length === 2 ? 'خطوتين' : `${got.length} ${got.length <= 10 ? 'خطوات' : 'خطوة'}`
          push({ userId: u, companyId: t.companyId, kind: 'assigned', title: got.every((x) => x.peer) ? `${nameOf(actorId)} ${did(userOf(actorId), 'طلبت', 'طلب')} منك ${what} في مهمة` : `${nameOf(actorId)} ${did(userOf(actorId), 'كلّفتك', 'كلّفك')} بـ${what.replace(/^(\d)/, ' $1')} في مهمة`, body: `${got.map((x) => x.title).join(' · ')} (${t.title})`, taskId: t.id })
        }
        for (const x of t.subtasks) {
          if (!x.done || !x.assigneeId || x.assigneeId === t.assigneeId || !was(x.id) || was(x.id)!.done) continue
          for (const w of new Set([t.creatorId, t.assigneeId]))
            if (w && w !== actorId) push({ userId: w, companyId: t.companyId, kind: 'status', title: `${nameOf(actorId)} ${did(userOf(actorId), 'خلّصت', 'خلّص')} خطوة`, body: `${x.title} (${t.title})`, taskId: t.id })
        }
      }

      return {
        ...seedData(),
        currentUserId: null,
        onboarded: false,

        login: (userId) => set({ currentUserId: userId, onboarded: true }),
        logout: () => set({ currentUserId: null }),

        addUser: (u) => {
          const id = uid('u_')
          set((s) => ({ users: [...s.users, { ...u, id }] }))
          return id
        },
        updateUser: (id, patch) => set((s) => ({ users: s.users.map((u) => (u.id === id ? { ...u, ...patch } : u)) })),

        addCompany: (c, ownerId) => {
          const id = uid('c_')
          set((s) => ({
            companies: [...s.companies, { ...c, id, qrSecret: randomSecret() }],
            memberships: [...s.memberships, { userId: ownerId, companyId: id, role: 'admin' }],
          }))
          return id
        },
        updateCompany: (id, patch) =>
          set((s) => ({ companies: s.companies.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
        removeCompany: (id) =>
          set((s) => ({
            companies: s.companies.filter((c) => c.id !== id),
            units: s.units.filter((u) => u.companyId !== id),
            memberships: s.memberships.filter((m) => m.companyId !== id),
            tasks: s.tasks.filter((t) => t.companyId !== id),
            attendance: s.attendance.filter((a) => a.companyId !== id),
            notifications: s.notifications.filter((n) => n.companyId !== id),
            kpis: s.kpis.filter((k) => k.companyId !== id),
            ratings: s.ratings.filter((r) => r.companyId !== id),
            reviews: s.reviews.filter((r) => r.companyId !== id),
            promotions: s.promotions.filter((p) => p.companyId !== id),
            meetings: s.meetings.filter((m) => m.companyId !== id),
            leaves: s.leaves.filter((l) => l.companyId !== id),
            posts: s.posts.filter((p) => p.companyId !== id),
            receipts: s.receipts.filter((r) => r.companyId !== id),
          })),
        rotateQr: (id) => get().updateCompany(id, { qrSecret: randomSecret() }),
        saveTemplate: (companyId, t) => {
          const list = templatesOf(get().companies.find((c) => c.id === companyId))
          get().updateCompany(companyId, { taskTemplates: list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? t : x)) : [...list, t] })
        },
        removeTemplate: (companyId, id) => get().updateCompany(companyId, { taskTemplates: templatesOf(get().companies.find((c) => c.id === companyId)).filter((x) => x.id !== id) }),

        addUnit: (u) => {
          const id = uid('o_')
          set((s) => ({ units: [...s.units, { ...u, id }] }))
          return id
        },
        updateUnit: (id, patch) => set((s) => ({ units: s.units.map((u) => (u.id === id ? { ...u, ...patch } : u)) })),
        removeUnit: (id) =>
          set((s) => {
            const unit = s.units.find((u) => u.id === id)
            const parent = unit?.parentId ?? null
            return {
              units: s.units.filter((u) => u.id !== id).map((u) => (u.parentId === id ? { ...u, parentId: parent } : u)),
              memberships: s.memberships.map((m) => (m.unitId === id ? { ...m, unitId: parent ?? undefined } : m)),
              tasks: s.tasks.map((t) => (t.unitId === id ? { ...t, unitId: parent ?? undefined } : t)),
            }
          }),

        upsertMembership: (m) =>
          set((s) => {
            const exists = s.memberships.some((x) => x.userId === m.userId && x.companyId === m.companyId)
            return {
              memberships: exists
                ? s.memberships.map((x) => (x.userId === m.userId && x.companyId === m.companyId ? { ...x, ...m } : x))
                : [...s.memberships, m],
            }
          }),
        removeMembership: (userId, companyId) =>
          set((s) => ({ memberships: s.memberships.filter((m) => !(m.userId === userId && m.companyId === companyId)) })),
        moveMember: (userId, from, to, { role, takeTasks }, actorId) => {
          const old = get().memberships.find((m) => m.userId === userId && m.companyId === from)
          if (!old || from === to || get().memberships.some((m) => m.userId === userId && m.companyId === to)) return
          // one change: whoever is in no company loses their sign-in, so there is never a moment in between
          set((s) => ({ memberships: [...s.memberships.filter((m) => m !== old), { userId, companyId: to, role, title: old.title }] }))
          for (const t of get().tasks.filter((x) => x.companyId === from && x.status !== 'done')) {
            // they can't open the old company's tasks any more, so nothing there may keep waiting for them
            if (t.assigneeId === userId)
              get().updateTask(t.id, takeTasks ? { companyId: to, unitId: undefined, subtasks: t.subtasks.map((x) => ({ ...x, assigneeId: undefined })) } : { assigneeId: undefined }, actorId)
            else if (t.subtasks.some((x) => x.assigneeId === userId && !x.done))
              get().updateTask(t.id, { subtasks: t.subtasks.map((x) => (x.assigneeId === userId && !x.done ? { ...x, assigneeId: undefined } : x)) }, actorId)
          }
        },

        addTask: (t, actorId) => {
          const id = uid('t_')
          const now = new Date().toISOString()
          const peer = isPeerWork(get(), actorId, t)
          const task: Task = settleReview(get(), actorId, owner.isHere(), null, { ...t, subtasks: settleSteps(get(), actorId, null, t, now), peer: peer || undefined, id, comments: [], createdAt: now, ...(t.status === 'done' ? { completedAt: now } : t.status === 'review' ? { submittedAt: now } : {}) }, now)
          set((s) => ({ tasks: [task, ...s.tasks] }))
          if (t.assigneeId && t.assigneeId !== actorId)
            push({ userId: t.assigneeId, companyId: t.companyId, kind: 'assigned', title: `${nameOf(actorId)} ${peer ? `${did(userOf(actorId), 'طلبت', 'طلب')} منك مهمة جديدة` : `${did(userOf(actorId), 'كلّفتك', 'كلّفك')} بمهمة جديدة`}`, body: t.title, taskId: id })
          tellSteps(null, task, actorId)
          return id
        },
        addTaskFor: (t, assigneeIds, actorId) => [...new Set(assigneeIds)].map((assigneeId) => get().addTask({ ...t, assigneeId, subtasks: t.subtasks.map((x) => ({ ...x, id: uid('s_'), assigneeId: undefined })) }, actorId)),
        updateTask: (id, patch, actorId) => {
          const before = get().tasks.find((t) => t.id === id)
          if (!before) return
          let next: Task = { ...before, ...patch }
          if (next.assigneeId !== before.assigneeId || next.companyId !== before.companyId) next.peer = isPeerWork(get(), actorId, next) || undefined
          // a date set by whoever runs the task, or a new person on it, settles what was put off before
          if (next.dueAt !== before.dueAt || next.assigneeId !== before.assigneeId) next.agreedDue = undefined
          if (patch.subtasks || next.companyId !== before.companyId) next.subtasks = settleSteps(get(), actorId, before, next, new Date().toISOString())
          if (patch.status && patch.status !== before.status) {
            const now = new Date().toISOString()
            next.completedAt = patch.status === 'done' ? now : undefined
            // time spent waiting for the review isn't the employee's. Sent back = not delivered yet
            next.submittedAt = patch.status === 'review' ? now : patch.status === 'done' ? before.submittedAt : undefined
          }
          next = settleReview(get(), actorId, owner.isHere(), before, next, new Date().toISOString())
          set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? next : t)) }))
          tellSteps(before, next, actorId)

          if (patch.assigneeId && patch.assigneeId !== before.assigneeId && patch.assigneeId !== actorId)
            push({ userId: patch.assigneeId, companyId: next.companyId, kind: 'assigned', title: `${nameOf(actorId)} ${next.peer ? `${did(userOf(actorId), 'طلبت', 'طلب')} منك مهمة` : `${did(userOf(actorId), 'كلّفتك', 'كلّفك')} بمهمة`}`, body: next.title, taskId: id })

          if (needsReceipt(next)) {
            const tell = (to: ID | undefined, title: string, body = next.title) => { if (to && to !== actorId) push({ userId: to, companyId: next.companyId, kind: 'status', title: `${nameOf(actorId)} ${title}`, body, taskId: id }) }
            const him = userOf(actorId)
            // one alert to the reviewer. The owner has the list on "اليوم" and the count in the daily summary, not an alert for each
            if (waitsFor(get(), next) === 'review' && waitsFor(get(), before) !== 'review') tell(reviewerOf(get(), next), `${did(him, 'سلّمت', 'سلّم')} مهمة ومستنية مراجعتك`)
            if (before.status === 'review' && (next.status === 'todo' || next.status === 'doing')) {
              const note = next.comments.find((c) => !before.comments.some((x) => x.id === c.id))?.text
              tell(next.assigneeId, `${did(him, 'رجّعتلك', 'رجّعلك')} مهمة`, note ? `${next.title}: ${note}` : next.title)
            }
            if (next.status === 'done' && before.status !== 'done') {
              tell(next.assigneeId, `${did(him, 'استلمت', 'استلم')} منك المهمة`)
              if (next.creatorId !== next.assigneeId) tell(next.creatorId, `${did(him, 'استلمت', 'استلم')} مهمة`)
            }
          } else if (next.status !== before.status) {
            const watchers = new Set([next.creatorId, next.assigneeId].filter(Boolean) as ID[])
            watchers.delete(actorId)
            watchers.forEach((w) =>
              push({
                userId: w,
                companyId: next.companyId,
                kind: 'status',
                title: next.status === 'done' ? `${nameOf(actorId)} ${did(userOf(actorId), 'خلّصت', 'خلّص')} مهمة` : `${nameOf(actorId)} ${did(userOf(actorId), 'نقلت', 'نقل')} مهمة لـ "${STATUS_LABEL[next.status]}"`,
                body: next.title,
                taskId: id,
              }),
            )
          }
        },
        postponeTask: (id, to, reason, actorId) => {
          const t = get().tasks.find((x) => x.id === id)
          const why = reason.trim()
          const can = t && postponeState(get(), actorId, t)
          if (!t?.dueAt || !can || can.late || !can.left || why.length < REASON_MIN || !goodPostpone(t.dueAt, to)) return false
          const entry = { id: uid('pp_'), by: actorId, at: new Date().toISOString(), from: t.dueAt, to, reason: why }
          set((s) => ({ tasks: s.tasks.map((x) => (x.id === id ? { ...x, dueAt: to, agreedDue: x.agreedDue ?? x.dueAt, postpones: [...(x.postpones ?? []), entry] } : x)) }))
          const tell = roleIn(get().memberships, t.creatorId, t.companyId) ? [t.creatorId] : leadsOf(get(), actorId, t.companyId)
          tell.filter((w) => w !== actorId).forEach((w) =>
            push({ userId: w, companyId: t.companyId, kind: 'status', title: `${nameOf(actorId)} ${did(userOf(actorId), 'أجّلت', 'أجّل')} مهمة لـ ${fmtDay(to)} ${fmtTime(to)}`, body: `${t.title} · السبب: ${why}`, taskId: id }),
          )
          return true
        },
        acceptPostpone: (id, actorId) => {
          const t = get().tasks.find((x) => x.id === id)
          if (!t || !canAcceptPostpone(get(), actorId, t)) return
          set((s) => ({ tasks: s.tasks.map((x) => (x.id === id ? { ...x, agreedDue: undefined, postpones: x.postpones?.map((p) => (p.okBy || p.by !== x.assigneeId ? p : { ...p, okBy: actorId })) } : x)) }))
          if (t.assigneeId) push({ userId: t.assigneeId, companyId: t.companyId, kind: 'status', title: `${nameOf(actorId)} ${did(userOf(actorId), 'قبلت', 'قبل')} سبب التأجيل`, body: `${t.title} · الميعاد الجديد هو اللي بيتحسب`, taskId: id })
        },
        removeTask: (id) =>
          set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id), notifications: s.notifications.filter((n) => n.taskId !== id), receipts: s.receipts.filter((r) => r.taskId !== id) })),
        returnTask: (id, note, actorId) => {
          const t = get().tasks.find((x) => x.id === id)
          if (t) get().updateTask(id, { status: 'doing', comments: [...t.comments, { id: uid('cm_'), userId: actorId, text: note, at: new Date().toISOString() }] }, actorId)
        },
        addComment: (taskId, userId, text) => {
          const c: Comment = { id: uid('cm_'), userId, text, at: new Date().toISOString() }
          const task = get().tasks.find((t) => t.id === taskId)
          if (!task) return
          set((s) => ({ tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, comments: [...t.comments, c] } : t)) }))
          const watchers = new Set([task.creatorId, task.assigneeId, ...stepOwners(task)].filter(Boolean) as ID[])
          watchers.delete(userId)
          watchers.forEach((w) =>
            push({ userId: w, companyId: task.companyId, kind: 'comment', title: `${nameOf(userId)} ${did(userOf(userId), 'علّقت', 'علّق')} على "${task.title}"`, body: text, taskId }),
          )
        },

        seeTask: (taskId, userId) => {
          const t = get().tasks.find((x) => x.id === taskId)
          const id = `${taskId}:${userId}`
          if (!t || t.creatorId === userId || !workersOf(t).includes(userId) || get().receipts.some((r) => r.id === id)) return
          set((s) => ({ receipts: [...s.receipts, { id, companyId: t.companyId, userId, taskId, byId: t.creatorId, at: new Date().toISOString() }] }))
        },

        addPost: (p, authorId) => {
          const id = uid('ps_')
          const post: Post = { ...p, toIds: [...new Set(p.toIds)].filter((u) => u !== authorId), id, authorId, at: new Date().toISOString() }
          set((s) => ({ posts: [post, ...s.posts] }))
          post.toIds.forEach((u) =>
            push({ userId: u, companyId: p.companyId, kind: 'system', title: `إعلان من ${nameOf(authorId)}، اقراه وأكّد`, body: p.title, postId: id }),
          )
          return id
        },
        removePost: (id) =>
          set((s) => ({ posts: s.posts.filter((p) => p.id !== id), receipts: s.receipts.filter((r) => r.postId !== id), notifications: s.notifications.filter((n) => n.postId !== id) })),
        confirmPost: (id, userId) => {
          const p = get().posts.find((x) => x.id === id)
          const rid = `${id}:${userId}`
          if (!p?.toIds.includes(userId) || get().receipts.some((r) => r.id === rid)) return
          set((s) => ({
            receipts: [...s.receipts, { id: rid, companyId: p.companyId, userId, postId: id, byId: p.authorId, at: new Date().toISOString() }],
            notifications: s.notifications.map((n) => (n.postId === id && n.userId === userId && !n.read ? { ...n, read: true } : n)),
          }))
        },
        remindPost: (id) => {
          const p = get().posts.find((x) => x.id === id)
          if (!p) return 0
          const { waiting } = postStatus(get(), p)
          if (!waiting.length) return 0
          set((s) => ({ posts: s.posts.map((x) => (x.id === id ? { ...x, remindedAt: new Date().toISOString() } : x)) }))
          waiting.forEach((u) => push({ userId: u, companyId: p.companyId, kind: 'system', title: 'إعلان مستني تأكيدك إنك قريته', body: p.title, postId: id }))
          return waiting.length
        },

        notify: push,
        markRead: (id) => set((s) => ({ notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) })),
        markAllRead: (userId) =>
          set((s) => ({ notifications: s.notifications.map((n) => (n.userId === userId ? { ...n, read: true } : n)) })),
        clearRead: (userId) =>
          set((s) => {
            const gone = s.notifications.filter((n) => n.userId === userId && n.read)
            // reminders have fixed ids: remember them so they don't come back
            return { notifications: s.notifications.filter((n) => !gone.includes(n)), firedReminders: { ...s.firedReminders, ...Object.fromEntries(gone.filter((n) => n.id.includes(':')).map((n) => [`gone:${n.id}`, true as const])) } }
          }),
        pruneAlerts: (userId) => {
          const limit = new Date(Date.now() - 60 * 864e5).toISOString()
          const old = (n: AppNotification) => n.userId === userId && n.read && n.at < limit
          if (get().notifications.some(old)) set((s) => ({ notifications: s.notifications.filter((n) => !old(n)) }))
        },
        markReminderFired: (key) => set((s) => ({ firedReminders: { ...s.firedReminders, [key]: true } })),

        checkIn: (r) => {
          const id = uid('a_')
          const company = get().companies.find((c) => c.id === r.companyId)
          // back from a break: only the first check-in of the day can be late
          const again = !!company && get().attendance.some((a) => a.userId === r.userId && a.companyId === r.companyId && shiftOf(company, a.checkInAt).day === shiftOf(company, r.checkInAt).day)
          const rec: AttendanceRecord = { ...r, id, late: !!company && !again && isLate(company, r.checkInAt) }
          set((s) => ({ attendance: [rec, ...s.attendance] }))
          const who = `${nameOf(r.userId)} ${did(userOf(r.userId), 'سجّلت', 'سجّل')} حضور`
          leadsOf(get(), r.userId, r.companyId).forEach((lead) =>
            push({ userId: lead, companyId: r.companyId, kind: 'attendance', title: rec.late ? `${who} متأخر` : who, body: `${company?.short ?? ''} · ${r.plannedTaskIds.length} مهام في خطة اليوم` }),
          )
          return rec
        },
        checkOut: (id, note, at) =>
          set((s) => ({
            attendance: s.attendance.map((a) => {
              if (a.id !== id) return a
              const company = s.companies.find((c) => c.id === a.companyId)
              const out = at ?? new Date().toISOString()
              return { ...a, checkOutAt: out, note, ...(at ? { checkOutFixed: true } : {}), earlyLeave: !!company && isEarlyLeave(company, a.checkInAt, out) }
            }),
          })),

        askLeave: (l, userId) => {
          const admin = !!l.companyId && roleIn(get().memberships, userId, l.companyId) === 'admin'
          const now = new Date().toISOString()
          // an admin has nobody above them to ask
          const leave: Leave = { ...l, id: uid('l_'), userId, source: 'madar', status: admin ? 'approved' : 'pending', at: now, ...(admin ? { decidedBy: userId, decidedAt: now } : {}) }
          set((s) => ({ leaves: [leave, ...s.leaves] }))
          if (!admin && l.companyId)
            leadsOf(get(), userId, l.companyId).forEach((lead) =>
              push({ userId: lead, companyId: l.companyId, kind: 'attendance', title: `${nameOf(userId)} ${did(userOf(userId), 'طلبت', 'طلب')} إجازة`, body: `${l.type} · من ${fmtShortDate(l.from)} لـ ${fmtShortDate(new Date(Date.parse(l.to) - 1))}` }),
            )
        },
        decideLeave: (id, approve, deciderId) => {
          const l = get().leaves.find((x) => x.id === id)
          if (!l || l.status === (approve ? 'approved' : 'rejected')) return
          set((s) => ({ leaves: s.leaves.map((x) => (x.id === id ? { ...x, status: approve ? 'approved' : 'rejected', decidedBy: deciderId, decidedAt: new Date().toISOString() } : x)) }))
          if (l.userId && l.userId !== deciderId) push({ userId: l.userId, companyId: l.companyId, kind: 'attendance', title: approve ? 'إجازتك اتوافق عليها' : 'طلب الإجازة اترفض', body: `${l.type} · ${fmtDay(l.from)}` })
        },
        removeLeave: (id) => set((s) => ({ leaves: s.leaves.filter((l) => l.id !== id) })),

        addKpi: (k) => {
          const id = uid('k_')
          set((s) => ({ kpis: [...s.kpis, { ...k, id, periodKey: kpiPeriodKey(k.period), valueAt: k.current ? new Date().toISOString() : undefined }] }))
          return id
        },
        updateKpi: (id, patch) =>
          set((s) => ({ kpis: s.kpis.map((k) => (k.id === id ? { ...k, ...patch, ...('current' in patch && patch.current !== k.current ? { valueAt: new Date().toISOString() } : {}), ...(patch.period && patch.period !== k.period ? { periodKey: kpiPeriodKey(patch.period) } : {}) } : k)) })),
        proposeKpi: (id, value, userId) => {
          const k = get().kpis.find((x) => x.id === id)
          if (!k || value === (k.proposed ?? k.current)) return
          const now = new Date().toISOString()
          set((s) => ({ kpis: s.kpis.map((x) => (x.id === id ? (value === k.current ? { ...x, proposed: undefined, proposedAt: undefined } : { ...x, proposed: value, proposedAt: now }) : x)) }))
          if (value !== k.current)
            leadsOf(get(), userId, k.companyId).forEach((lead) =>
              push({ userId: lead, companyId: k.companyId, kind: 'performance', title: `${nameOf(userId)} ${did(userOf(userId), 'حدّثت', 'حدّث')} مؤشر ومستني اعتماد`, body: `${k.title}: ${value} من ${k.target} ${k.unit}` }),
            )
        },
        decideKpi: (id, approve, deciderId) => {
          const k = get().kpis.find((x) => x.id === id)
          if (!k || k.proposed === undefined) return
          set((s) => ({ kpis: s.kpis.map((x) => (x.id === id ? { ...x, ...(approve ? { current: k.proposed!, valueAt: new Date().toISOString() } : {}), proposed: undefined, proposedAt: undefined } : x)) }))
          if (k.ownerUserId && k.ownerUserId !== deciderId) push({ userId: k.ownerUserId, companyId: k.companyId, kind: 'performance', title: approve ? 'رقم المؤشر اتعتمد' : 'رقم المؤشر محتاج مراجعة', body: k.title })
        },
        startKpiPeriod: (id) =>
          set((s) => ({
            kpis: s.kpis.map((k) => {
              const now = kpiPeriodKey(k.period)
              if (k.id !== id || !k.periodKey || k.periodKey === now) return k
              return { ...k, history: [...(k.history ?? []).filter((h) => h.id !== k.periodKey), { id: k.periodKey, value: k.current, target: k.target }], current: 0, valueAt: undefined, proposed: undefined, proposedAt: undefined, periodKey: now }
            }),
          })),
        removeKpi: (id) =>
          set((s) => {
            const parent = s.kpis.find((k) => k.id === id)?.parentId ?? null
            return { kpis: s.kpis.filter((k) => k.id !== id).map((k) => (k.parentId === id ? { ...k, parentId: parent } : k)) }
          }),
        rateMonth: (r) => {
          set((s) => ({
            ratings: [
              ...s.ratings.filter((x) => !(x.userId === r.userId && x.companyId === r.companyId && x.month === r.month)),
              { ...r, id: uid('r_'), at: new Date().toISOString() },
            ],
          }))
          if (r.userId !== r.raterId)
            push({ userId: r.userId, companyId: r.companyId, kind: 'performance', title: `${nameOf(r.raterId)} ${did(userOf(r.raterId), 'قيّمت', 'قيّم')} شغلك في شهر ${r.month}`, body: r.note || 'التفاصيل في صفحة "أدائي"' })
        },
        rateTask: (taskId, rating, raterId) => {
          const t = get().tasks.find((x) => x.id === taskId)
          if (!t) return
          set((s) => ({ tasks: s.tasks.map((x) => (x.id === taskId ? { ...x, rating, ratedBy: raterId } : x)) }))
          if (t.assigneeId && t.assigneeId !== raterId)
            push({ userId: t.assigneeId, companyId: t.companyId, kind: 'performance', title: `${nameOf(raterId)} ${did(userOf(raterId), 'قيّمت', 'قيّم')} مهمتك ${rating} من 5`, body: t.title, taskId })
        },
        saveReview: (r) => {
          set((s) => ({
            reviews: [
              ...s.reviews.filter((x) => !(x.userId === r.userId && x.companyId === r.companyId && x.year === r.year)),
              { ...r, id: uid('rv_'), at: new Date().toISOString() },
            ],
          }))
          push({ userId: r.userId, companyId: r.companyId, kind: 'performance', title: `التقييم السنوي ${r.year} جاهز`, body: 'التفاصيل في صفحة "أدائي"' })
        },
        proposePromotion: (p) => {
          set((s) => ({ promotions: [{ ...p, id: uid('p_'), status: 'proposed', at: new Date().toISOString() }, ...s.promotions] }))
          get()
            .memberships.filter((m) => m.companyId === p.companyId && m.role === 'admin' && m.userId !== p.proposedBy)
            .forEach((m) =>
              push({ userId: m.userId, companyId: p.companyId, kind: 'performance', title: `${nameOf(p.proposedBy)} ${did(userOf(p.proposedBy), 'اقترحت', 'اقترح')} ترقية لـ ${nameOf(p.userId)}`, body: `${p.fromTitle ?? '—'} ← ${p.toTitle}` }),
            )
        },
        decidePromotion: (id, approve, deciderId) => {
          const p = get().promotions.find((x) => x.id === id)
          if (!p || p.status !== 'proposed') return
          // it starts on its date (applyDuePromotions here, private.apply_promotions on the server)
          set((s) => ({ promotions: s.promotions.map((x) => (x.id === id ? { ...x, status: approve ? 'approved' : 'rejected', ...(approve ? { pendingApply: true } : {}), decidedBy: deciderId, decidedAt: new Date().toISOString() } : x)) }))
          if (approve) get().applyDuePromotions(deciderId)
          if (approve) push({ userId: p.userId, companyId: p.companyId, kind: 'performance', title: 'مبروك! اتعتمدت ترقيتك', body: `بقيت ${p.toTitle} من ${p.effectiveDate}` })
          if (p.proposedBy !== deciderId)
            push({ userId: p.proposedBy, companyId: p.companyId, kind: 'performance', title: approve ? `ترقية ${nameOf(p.userId)} اتعتمدت` : `ترقية ${nameOf(p.userId)} اترفضت`, body: p.toTitle })
        },

        applyDuePromotions: (userId) => {
          const today = todayKey()
          const due = get().promotions.filter((p) => p.status === 'approved' && p.pendingApply && p.effectiveDate <= today && roleIn(get().memberships, userId, p.companyId) === 'admin')
          if (!due.length) return
          set((s) => ({
            memberships: s.memberships.map((m) => due.filter((p) => p.userId === m.userId && p.companyId === m.companyId).reduce((x, p) => ({ ...x, title: p.toTitle, role: p.toRole ?? x.role }), m)),
            promotions: s.promotions.map((x) => (due.includes(x) ? { ...x, pendingApply: undefined, appliedAt: new Date().toISOString() } : x)),
          }))
        },

        addMeeting: (m) => {
          const id = uid('mt_')
          set((s) => ({ meetings: [{ ...m, id }, ...s.meetings] }))
          return id
        },
        updateMeeting: (id, patch) => set((s) => ({ meetings: s.meetings.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
        // its tasks stay untouched: they're real work now
        removeMeeting: (id) => set((s) => ({ meetings: s.meetings.filter((m) => m.id !== id) })),

        resetToSample: () => set({ ...seedData() }),
        startFresh: () => {
          const s = get()
          const me = s.users.find((u) => u.id === s.currentUserId) ?? { id: 'u_me', name: 'أنا', initials: 'أ' }
          set({ ...emptyData(), users: [me], currentUserId: me.id })
        },
        wipe: () => set({ ...emptyData(), currentUserId: null }),
      }
    },
    {
      name: 'madar-v1',
      skipHydration: true, // main.tsx waits for it
      // turned into text only when it's time to save, not on every change
      storage: {
        getItem: async (k) => { try { return JSON.parse((await kvGet<string>(k)) ?? 'null') } catch { return null } },
        setItem: (k, v) => saver.set(k, () => JSON.stringify(v)),
        removeItem: (k) => { saver.drop(k); return kvDel(k) },
      },
    },
  ),
)

/* ---------- UI (not persisted) ---------- */

export interface Toast {
  id: string
  title: string
  body?: string
  tone?: 'info' | 'ok' | 'warn'
}

interface UI {
  companyFilter: ID | 'all'
  openTaskId: ID | null
  newTask: null | { companyId?: ID; dueAt?: string; status?: Task['status']; title?: string; priority?: Task['priority']; assigneeId?: ID; templateId?: ID }
  /** the templates window. draft = opened to save this one */
  templates: null | { companyId?: ID; draft?: TaskTemplate }
  openPostId: ID | null
  /** the window for saying several tasks at once */
  voice: boolean
  toasts: Toast[]
  /** word = has to be typed first, for things that remove a lot */
  confirmReq: null | { message: string; word?: string; resolve: (ok: boolean) => void }
  setCompanyFilter: (c: ID | 'all') => void
  openTask: (id: ID | null) => void
  openPost: (id: ID | null) => void
  openNewTask: (preset?: UI['newTask']) => void
  closeNewTask: () => void
  openTemplates: (at: UI['templates']) => void
  openVoice: (on: boolean) => void
  toast: (t: Omit<Toast, 'id'>) => void
  dismissToast: (id: string) => void
  ask: (message: string, word?: string) => Promise<boolean>
}

export const useUI = create<UI>()((set) => ({
  companyFilter: 'all',
  openTaskId: null,
  openPostId: null,
  newTask: null,
  templates: null,
  voice: false,
  toasts: [],
  confirmReq: null,
  setCompanyFilter: (c) => set({ companyFilter: c }),
  openTask: (id) => set({ openTaskId: id }),
  openPost: (id) => set({ openPostId: id }),
  openNewTask: (preset) => set({ newTask: preset ?? {} }),
  closeNewTask: () => set({ newTask: null }),
  openTemplates: (at) => set({ templates: at }),
  openVoice: (on) => set({ voice: on }),
  toast: (t) => {
    const id = uid('toast_')
    set((s) => ({ toasts: [...s.toasts, { ...t, id }].slice(-4) }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), 5000)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
  ask: (message, word) =>
    new Promise<boolean>((resolve) =>
      set({ confirmReq: { message, word, resolve: (ok) => { set({ confirmReq: null }); resolve(ok) } } }),
    ),
}))

/** In-app confirmation (works everywhere, unlike window.confirm) */
export const ask = (message: string, word?: string) => useUI.getState().ask(message, word)
