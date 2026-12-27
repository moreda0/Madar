import { existsSync, readFileSync } from 'node:fs'
import { cuts, wav } from '../../src/lib/audio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import cases from '../merge-cases.json'
import { merge3, same } from '../../src/lib/merge'
import { isEarlyLeave, isForgotten, isLate, isOpenShift, shiftOf } from '../../src/lib/shift'
import { kpiAchievement, kpiPeriodKey, monthScore, yearKpiAchievement } from '../../src/lib/performance'
import { isComplex, localAssistant, type AssistantData } from '../../src/lib/assistant'
import { cleanPhone } from '../../src/lib/whatsapp'
import { nagList, nagText } from '../../src/lib/nag'
import { dailyText, dayEnded } from '../../src/lib/daily'
import { owner, reviewerOf, tapStatus, waitsFor } from '../../src/lib/review'
import { pendingPosts, postStatus, SEEN_SINCE, seenList } from '../../src/lib/receipts'
import { did } from '../../src/lib/words'
import { canTickStep } from '../../src/lib/steps'
import { cleanTemplate, dueIn, fromTemplate, moveSteps, STARTERS, templatesOf, toTemplate, workDaysBetween } from '../../src/lib/templates'
import { assignableUsers, taskGroups, canSeeTask, isPeerWork, canWorkOn, leadsOf, teamOf, watchedBy } from '../../src/lib/access'
import { parseBackup } from '../../src/lib/sync'
import { SOUND_GROUPS, getPicks, setPick } from '../../src/lib/ring'
import { ROLE_LABEL, roleLabel } from '../../src/lib/utils'
import { toReview, whoIs, type SaidTask } from '../../src/lib/voice'
import { buildReport, defaultReportMonth, reportMonths, reportTasks } from '../../src/lib/report'
import { buildSeed } from '../../src/lib/seed'
import { emptyData, useStore } from '../../src/lib/store'
import type { AttendanceRecord, Company, Kpi, Membership, OrgUnit, Task, User } from '../../src/lib/types'

describe('merge (same cases run in Postgres)', () => {
  for (const c of cases) it(c.name, () => expect(same(merge3(c.cur, c.base, c.mine), c.out)).toBe(true))
  it('ignores the order of keys', () => expect(same({ a: 1, b: { c: 1, d: 2 } }, { b: { d: 2, c: 1 }, a: 1 })).toBe(true))
})

const day: Company = { id: 'c', name: 'C', short: 'C', color: '#000', workStart: '09:00', workEnd: '17:00', graceMinutes: 15, strictGeofence: false }
const night: Company = { ...day, workStart: '22:00', workEnd: '06:00' }

describe('shifts, on Cairo time', () => {
  it('late after the grace', () => {
    expect(isLate(day, '2026-12-22T07:15:30Z')).toBe(false) // 09:15:30
    expect(isLate(day, '2026-12-22T07:16:00Z')).toBe(true)
  })
  it('summer time', () => expect(shiftOf(day, '2026-07-01T08:00:00Z').starts.toISOString()).toBe('2026-07-01T06:00:00.000Z'))
  it('early leave', () => {
    expect(isEarlyLeave(day, '2026-12-22T07:00:00Z', '2026-12-22T14:30:00Z')).toBe(true)
    expect(isEarlyLeave(day, '2026-12-22T07:00:00Z', '2026-12-22T14:50:00Z')).toBe(false)
  })
  it('a night shift belongs to the day it started', () => {
    expect(shiftOf(night, '2026-12-22T23:30:00Z').day).toBe('2026-12-22') // 01:30 on the 23rd
    expect(isEarlyLeave(night, '2026-12-22T20:00:00Z', '2026-12-23T04:00:00Z')).toBe(false) // 06:00
    expect(isEarlyLeave(night, '2026-12-22T20:00:00Z', '2026-12-23T01:00:00Z')).toBe(true)
  })
  it('open across midnight, forgotten after 18 hours', () => {
    const a = { checkInAt: '2026-12-22T20:00:00Z' }
    expect(isOpenShift(a, Date.parse('2026-12-23T03:00:00Z'))).toBe(true)
    expect(isForgotten(a, Date.parse('2026-12-23T15:00:00Z'))).toBe(true)
  })
})

const units: OrgUnit[] = [{ id: 'u1', companyId: 'c', parentId: null, type: 'division', name: 'A' }, { id: 'u2', companyId: 'c', parentId: 'u1', type: 'team', name: 'B' }, { id: 'u3', companyId: 'c', parentId: null, type: 'division', name: 'Z' }]
const memberships: Membership[] = [
  { userId: 'boss', companyId: 'c', role: 'admin' }, { userId: 'mgr', companyId: 'c', role: 'manager', unitId: 'u1' },
  { userId: 'emp', companyId: 'c', role: 'employee', unitId: 'u2' }, { userId: 'other', companyId: 'c', role: 'employee', unitId: 'u3' },
]
describe('who leads whom', () => {
  it('anyone in the company can be asked for work by a colleague, and it stays out of the score', () => {
    const ms: Membership[] = [...memberships, { userId: 'eye', companyId: 'c', role: 'viewer' }]
    const s = { units, memberships: ms, users: ms.map((m) => ({ id: m.userId, name: m.userId, initials: '' })) as User[] }
    const ids = (who: string) => assignableUsers(s, who, 'c').map((u) => u.id)
    expect(ids('emp')).toEqual(['boss', 'mgr', 'emp', 'other', 'eye'])
    expect(ids('mgr')).toEqual(['boss', 'mgr', 'emp', 'other', 'eye'])
    expect(ids('eye')).toEqual(['eye'])
    expect(ids('boss')).toHaveLength(5)
    const peer = (creatorId: string, assigneeId: string) => isPeerWork(s, creatorId, { companyId: 'c', creatorId, assigneeId })
    expect([peer('emp', 'other'), peer('mgr', 'other'), peer('mgr', 'emp'), peer('boss', 'emp'), peer('emp', 'emp')]).toEqual([true, true, false, false, false])
  })
  it('ready-made groups: all staff, then each unit with everyone under it', () => {
    const ms: Membership[] = [...memberships, { userId: 'eye', companyId: 'c', role: 'viewer', unitId: 'u3' }]
    const s = { units, memberships: ms, users: ms.map((m) => ({ id: m.userId, name: m.userId, initials: '' })) as User[] }
    const groups = (who: string) => Object.fromEntries(taskGroups(s, who, 'c').map((g) => [g.id, g.ids]))
    expect(groups('boss')).toEqual({ all: ['mgr', 'emp', 'other'], u1: ['mgr', 'emp'], u2: ['emp'], u3: ['other', 'eye'] })
    expect(groups('emp')).toEqual({ all: ['mgr', 'other'], u1: ['mgr'], u3: ['other', 'eye'] })
    expect(groups('eye')).toEqual({})
  })
  it('viewer sees everyone, leads nobody, and works only on their own tasks', () => {
    const ms: Membership[] = [...memberships, { userId: 'eye', companyId: 'c', role: 'viewer' }]
    const s = { units, memberships: ms }
    const task = (assigneeId: string) => ({ id: 't', companyId: 'c', creatorId: 'mgr', assigneeId }) as Task
    expect(teamOf(s, 'eye', 'c')).toEqual([])
    expect(watchedBy(s, 'eye', 'c')).toHaveLength(memberships.filter((m) => m.companyId === 'c').length)
    expect(canSeeTask(s, 'eye', task('emp'))).toBe(true)
    expect(canWorkOn(s, 'eye', task('emp'))).toBe(false)
    expect(canWorkOn(s, 'eye', task('eye'))).toBe(true)
    expect(canWorkOn(s, 'emp', task('emp'))).toBe(true)
  })
  it('manager sees only the units below', () => expect(teamOf({ units, memberships }, 'mgr', 'c').map((m) => m.userId)).toEqual(['emp']))
  it('nearest manager answers', () => expect(leadsOf({ units, memberships }, 'emp', 'c')).toEqual(['mgr']))
  it('admins when there is no manager', () => { expect(leadsOf({ units, memberships }, 'other', 'c')).toEqual(['boss']); expect(leadsOf({ units, memberships }, 'mgr', 'c')).toEqual(['boss']) })
})

const task = (p: Partial<Task>): Task => ({ id: Math.random().toString(36), companyId: 'c', title: 't', description: '', status: 'todo', priority: 'medium', assigneeId: 'emp', creatorId: 'mgr', remindBefore: 0, subtasks: [], comments: [], createdAt: '2026-12-01T08:00:00Z', ...p })
const now = new Date('2026-12-22T10:00:00Z')
const score = (tasks: Task[], attendance: AttendanceRecord[] = [], extra = {}) => monthScore({ tasks, attendance, ratings: [], companies: [day], leaves: [], ...extra }, 'emp', 'c', '2026-12', now)
const part = (r: ReturnType<typeof score>, key: string) => r.parts.find((p) => p.key === key)!.value

describe('monthly score', () => {
  const dueAt = '2026-12-10T15:00:00Z'
  it('waiting for a review is not the employee’s delay', () => {
    expect(part(score([task({ dueAt, status: 'done', submittedAt: '2026-12-10T14:00:00Z', completedAt: '2026-12-13T09:00:00Z' })]), 'delivery')).toBe(1)
    expect(part(score([task({ dueAt, status: 'review', submittedAt: '2026-12-10T14:00:00Z' })]), 'delivery')).toBe(1)
    expect(part(score([task({ dueAt, status: 'done', submittedAt: '2026-12-11T14:00:00Z', completedAt: '2026-12-13T09:00:00Z' })]), 'delivery')).toBe(0)
  })
  it('sent back and past due counts as late', () => expect(part(score([task({ dueAt, status: 'doing' })]), 'delivery')).toBe(0))
  it('my own tasks neither help nor hurt', () => expect(part(score([task({ dueAt, creatorId: 'emp', status: 'done', completedAt: dueAt })]), 'delivery')).toBeNull())
  it('neither does what a colleague asked for', () => expect(part(score([task({ dueAt, creatorId: 'other', peer: true, status: 'done', completedAt: dueAt })]), 'delivery')).toBeNull())
  it('a late task earns the steps finished on time', () => {
    const s = (id: string, p = {}) => ({ id, title: id, done: true, doneAt: '2026-12-10T10:00:00Z', ...p })
    const four = [s('1'), s('2'), s('3'), s('4')]
    const v = (p: Partial<Task>) => part(score([task({ dueAt, status: 'doing', ...p })]), 'delivery')
    expect(v({ subtasks: [...four, s('5', { done: false, doneAt: undefined })] })).toBe(0.8)
    expect(v({ subtasks: [...four, s('5', { doneAt: '2026-12-11T10:00:00Z' })], status: 'done', completedAt: '2026-12-11T10:00:00Z' })).toBe(0.8)
    expect(v({ subtasks: [s('1', { done: false })], status: 'done', completedAt: dueAt })).toBe(1) // all of it on time
    expect(v({ subtasks: [s('1', { doneAt: undefined })] })).toBe(0) // ticked before times were kept: months already scored stay put
    expect(v({ subtasks: [s('1', { own: true }), s('2', { own: true })] })).toBe(0) // steps they added alone
    expect(v({ subtasks: [s('1'), s('2', { assigneeId: 'other', done: false, doneAt: undefined })] })).toBe(1) // someone else's delay
    expect(v({ subtasks: [s('1', { dueAt: '2026-12-10T09:00:00Z' }), s('2')] })).toBe(0.5) // a step's own deadline
  })
  it('a step with an owner counts for its owner, unless a colleague asked for it', () => {
    const st = (p = {}) => ({ id: 's', title: 's', assigneeId: 'emp', done: true, doneAt: '2026-12-10T10:00:00Z', ...p })
    const v = (...steps: ReturnType<typeof st>[]) => part(score([task({ assigneeId: 'other', dueAt, subtasks: steps })]), 'delivery')
    expect([v(st()), v(st({ doneAt: '2026-12-11T10:00:00Z' })), v(st({ peer: true })), v(st(), st({ id: 'x', done: false, doneAt: undefined }))]).toEqual([1, 0, null, 0.5])
    expect(v(st({ done: false, doneAt: undefined, dueAt: '2026-12-30T10:00:00Z' }))).toBeNull() // not due yet
  })
  it('the day plan counts what was done that day', () => {
    const t1 = task({ id: 'a', status: 'done', completedAt: '2026-12-10T12:00:00Z' }), t2 = task({ id: 'b', status: 'done', completedAt: '2026-12-15T12:00:00Z' })
    const a: AttendanceRecord = { id: 'x', userId: 'emp', companyId: 'c', checkInAt: '2026-12-10T07:00:00Z', checkOutAt: '2026-12-10T15:00:00Z', method: 'gps', late: false, plannedTaskIds: ['a', 'b'] }
    expect(part(score([t1, t2], [a]), 'plan')).toBe(0.5)
  })
  it('only an approved leave excuses an absence', () => {
    const c = { ...day, countAbsence: true }
    const a: AttendanceRecord = { id: 'x', userId: 'emp', companyId: 'c', checkInAt: '2026-12-20T07:00:00Z', checkOutAt: '2026-12-20T15:00:00Z', method: 'gps', late: false, plannedTaskIds: [] }
    const leave = { id: 'l', userId: 'emp', companyId: 'c', from: '2026-12-20T22:00:00Z', to: '2026-12-21T22:00:00Z', type: 'x', source: 'madar' as const }
    const with_ = (status: 'pending' | 'approved') => part(score([], [a], { companies: [c], leaves: [{ ...leave, status }] }), 'punctuality')!
    expect(with_('approved')).toBeGreaterThan(with_('pending'))
  })
})

describe('putting a deadline off', () => {
  const now = new Date('2026-12-20T12:00:00Z')
  const score = (p: Partial<Task>, key = '2026-12', at = now) => monthScore({ tasks: [task(p)], attendance: [], ratings: [] }, 'emp', 'c', key, at).parts[0].value
  const off = { agreedDue: '2026-12-10T10:00:00Z', dueAt: '2026-12-15T10:00:00Z' }
  it('is judged by the first date until the reason is accepted', () => {
    const done = { status: 'done' as const, completedAt: '2026-12-14T10:00:00Z' }
    expect(score({ ...off, ...done })).toBe(0)
    expect(score({ ...off, agreedDue: undefined, ...done })).toBe(1)
    expect(score({ ...off, ...done, submittedAt: '2026-12-09T10:00:00Z' })).toBe(1)
  })
  it('stays in the month it was due, and is late from the first date', () => {
    const over = { agreedDue: '2026-12-19T10:00:00Z', dueAt: '2027-01-02T10:00:00Z' }
    expect(score(over)).toBe(0)
    expect(score(over, '2027-01', new Date('2027-01-10T10:00:00Z'))).toBe(null)
  })
  it('steps with no date of their own go by the first one too, and someone else\'s by the new one', () => {
    const step = { id: 'a', title: 'a', done: true, doneAt: '2026-12-12T10:00:00Z' }
    expect(score({ ...off, subtasks: [step] })).toBe(0)
    expect(score({ ...off, assigneeId: 'x', subtasks: [{ ...step, assigneeId: 'emp' }] })).toBe(1)
  })
  it('in the app: a reason, before the date, a week at most, twice', () => {
    const s = useStore.getState
    const due = new Date(Date.now() + 864e5).toISOString()
    const plus = (iso: string, d: number) => new Date(Date.parse(iso) + d * 864e5).toISOString()
    const p = (userId: string, role: 'admin' | 'employee') => ({ userId, companyId: 'c', role })
    const t = task({ id: 'po', dueAt: due })
    useStore.setState({ ...emptyData(), users: [{ id: 'mgr', name: 'منار', initials: 'م' }, { id: 'emp', name: 'علي', initials: 'ع' }], memberships: [p('mgr', 'admin'), p('emp', 'employee')], tasks: [t, task({ id: 'late', dueAt: plus(due, -3) })] })
    const get = () => s().tasks.find((x) => x.id === 'po')!
    expect(s().postponeTask('po', plus(due, 2), '  ', 'emp')).toBe(false)
    expect(s().postponeTask('po', plus(due, 8), 'مستني المورد', 'emp')).toBe(false)
    expect(s().postponeTask('po', plus(due, 2), 'مستني المورد', 'mgr')).toBe(false)
    expect(s().postponeTask('late', plus(due, 1), 'مستني المورد', 'emp')).toBe(false)
    expect(s().postponeTask('po', plus(due, 2), 'مستني المورد', 'emp')).toBe(true)
    expect(get()).toMatchObject({ dueAt: plus(due, 2), agreedDue: due })
    expect(s().notifications[0]).toMatchObject({ userId: 'mgr', taskId: 'po' })
    expect(s().notifications[0].body).toContain('مستني المورد')
    s().acceptPostpone('po', 'emp')
    expect(get().agreedDue).toBe(due)
    s().acceptPostpone('po', 'mgr')
    expect(get()).toMatchObject({ agreedDue: undefined, postpones: [{ okBy: 'mgr' }] })
    expect(s().notifications[0].userId).toBe('emp')
    expect(s().postponeTask('po', plus(due, 3), 'لسه مستني', 'emp')).toBe(true)
    expect(s().postponeTask('po', plus(due, 4), 'لسه مستني', 'emp')).toBe(false)
    s().updateTask('po', { dueAt: plus(due, 5) }, 'mgr')
    expect(get().agreedDue).toBe(undefined)
  })
})

describe('KPIs', () => {
  const k: Kpi = { id: 'k', companyId: 'c', parentId: null, title: 'k', unit: '', target: 10, current: 10, higherIsBetter: true, period: 'quarter', weight: 1, ownerUserId: 'emp', periodKey: '2026-Q4', history: [{ id: '2026-Q3', value: 5, target: 10 }, { id: '2025-Q4', value: 0, target: 10 }] }
  it('periods', () => { expect(kpiPeriodKey('quarter', now)).toBe('2026-Q4'); expect(kpiPeriodKey('month', now)).toBe('2026-12') })
  it('a year is the average of its own periods', () => { expect(yearKpiAchievement([k], 'emp', 'c', 2026, now)).toBe(75); expect(yearKpiAchievement([k], 'emp', 'c', 2025, now)).toBe(0) })
  it('a "less is better" goal with nothing entered is not a perfect one', () => expect(kpiAchievement({ ...k, higherIsBetter: false, current: 0, valueAt: undefined })).toBe(0))
})

describe('assistant', () => {
  const d: AssistantData = { me: 'emp', users: [{ id: 'emp', name: 'سلمى', initials: 'س' }], companies: [day], units, memberships, tasks: [], attendance: [], ratings: [] }
  it('"سجلي حضور" opens attendance', () => { for (const q of ['سجلي حضور', 'سجل حضوري', 'عاوزة اسجل حضور']) expect(localAssistant(q, d, now).actions?.[0]).toMatchObject({ type: 'open', path: '/attendance' }) })
  it('still creates tasks', () => expect(localAssistant('ضيفي مراجعة العقد بكرة الساعة 3', d, now).actions?.[0]).toMatchObject({ type: 'create_task', title: 'مراجعة العقد' }))
  it('gives a task to nobody unless a person was named, or it is about the one asking', () => {
    const who = (q: string) => (localAssistant(q, d, now).actions![0] as { assigneeId?: string }).assigneeId
    expect([who('ضيف مراجعة العقد بكرة الساعة 3'), who('فكرني اكلم المورد بكرة'), who('ضيف ليا مراجعة العقد بكرة')]).toEqual([undefined, 'emp', 'emp'])
  })
  it('knows a question that needs thinking', () => { expect(isComplex('ليه درجتي نزلت الشهر ده؟')).toBe(true); expect(isComplex('ملخص النهارده')).toBe(false) })
})

describe('wording', () => {
  it('writes about a person as recorded, masculine otherwise', () => {
    expect(did({ gender: 'f' }, 'كلّفتك', 'كلّفك')).toBe('كلّفتك')
    expect(did(undefined, 'كلّفتك', 'كلّفك')).toBe('كلّفك')
  })
})

describe('role names', () => {
  it('uses the person\'s own wording for general manager only', () => {
    expect(roleLabel('admin', { adminTitle: 'Boss' })).toBe('Boss')
    expect(roleLabel('admin', { adminTitle: ' ' })).toBe(ROLE_LABEL.admin)
    expect(roleLabel('admin')).toBe(ROLE_LABEL.admin)
    expect(roleLabel('employee', { adminTitle: 'Boss' })).toBe(ROLE_LABEL.employee)
  })
})

describe('own WhatsApp number', () => {
  it('takes what people really type', () => { for (const x of ['01012345678', '010 1234 5678', '+20 101 234 5678', '00201012345678', '201012345678', '٠١٠١٢٣٤٥٦٧٨']) expect(cleanPhone(x)).toBe('+201012345678') })
  it('takes numbers from abroad with their code', () => expect(cleanPhone('+971 50 123 4567')).toBe('+971501234567'))
  it('refuses the rest', () => { for (const x of ['', '0101234567', '010123456789', '01312345678', '+2001012345678', '0223456789', '1012345678', 'abc', '01012345678a']) expect(cleanPhone(x)).toBe('') })
})

describe('store', () => {
  beforeEach(() => useStore.setState({ ...emptyData(), currentUserId: 'emp', companies: [day], units, memberships, users: ['boss', 'mgr', 'emp', 'other'].map((id) => ({ id, name: id, initials: id })) }))
  const s = () => useStore.getState()
  it('keeps more than 300 alerts', () => { for (let i = 0; i < 350; i++) s().notify({ userId: 'emp', kind: 'system', title: 't', body: '' }); expect(s().notifications).toHaveLength(350) })
  it('a cleared reminder stays cleared', () => {
    const n = { id: 'late:t:x:emp', userId: 'emp', kind: 'overdue' as const, title: '', body: '' }
    s().notify(n); s().markAllRead('emp'); s().clearRead('emp'); s().notify(n)
    expect(s().notifications).toHaveLength(0)
  })
  it('only the direct manager hears about a check-in', () => {
    s().checkIn({ userId: 'emp', companyId: 'c', checkInAt: new Date().toISOString(), method: 'gps', plannedTaskIds: [] })
    expect(s().notifications.map((n) => n.userId)).toEqual(['mgr'])
  })
  it('review time is remembered, and cleared when sent back', () => {
    const id = s().addTask({ companyId: 'c', title: 't', description: '', status: 'todo', priority: 'low', creatorId: 'mgr', assigneeId: 'emp', remindBefore: 0, subtasks: [] }, 'mgr')
    const t = () => s().tasks.find((x) => x.id === id)!
    s().updateTask(id, { status: 'review' }, 'emp'); const at = t().submittedAt
    expect(at).toBeTruthy()
    s().updateTask(id, { status: 'done' }, 'mgr'); expect(t().submittedAt).toBe(at)
    s().updateTask(id, { status: 'doing' }, 'mgr'); expect(t().submittedAt).toBeUndefined()
  })
  describe('given work is closed by the reviewer, then the owner', () => {
    const base = { companyId: 'c', title: 't', description: '', status: 'todo' as const, priority: 'low' as const, remindBefore: 0, subtasks: [] }
    const t = (id: string) => s().tasks.find((x) => x.id === id)!
    const as = (id: string, patch: Partial<Task>, who: string) => { owner.isHere = () => who === 'boss'; s().updateTask(id, patch, who); return t(id) }
    const give = (assigneeId = 'emp', creatorId = 'boss') => { owner.isHere = () => creatorId === 'boss'; return s().addTask({ ...base, assigneeId, creatorId }, creatorId) }
    beforeEach(() => s().upsertMembership({ ...memberships[2], reviewerId: 'mgr' }))
    afterEach(() => { owner.isHere = () => true })
    it('the whole way', () => {
      const id = give()
      const alerts = () => s().notifications.filter((n) => n.kind === 'status').map((n) => n.userId)
      expect(as(id, { status: 'done' }, 'emp')).toMatchObject({ status: 'review', submittedAt: expect.any(String) })
      expect(t(id).completedAt).toBeUndefined()
      expect([waitsFor(s(), t(id)), reviewerOf(s(), t(id))]).toEqual(['review', 'mgr'])
      expect(alerts()).toEqual(['mgr']) // the owner isn't flooded
      expect(as(id, { reviewedAt: 'x' }, 'emp').reviewedAt).toBeUndefined() // not by the person
      expect(as(id, { reviewedAt: 'x' }, 'mgr')).toMatchObject({ status: 'review', reviewedBy: 'mgr' })
      expect(waitsFor(s(), t(id))).toBe('receive')
      expect(as(id, { status: 'done' }, 'mgr').status).toBe('review')
      const handed = t(id).submittedAt
      expect(as(id, { status: 'done' }, 'boss')).toMatchObject({ status: 'done', receivedBy: 'boss', reviewedBy: 'mgr', submittedAt: handed })
      expect(as(id, { status: 'todo' }, 'emp').status).toBe('done') // closed for good
      expect(alerts()).toEqual(['emp', 'mgr'])
    })
    it('sent back with a note, and reviewed again', () => {
      const id = give()
      as(id, { status: 'review' }, 'emp'); as(id, { reviewedAt: 'x' }, 'mgr')
      owner.isHere = () => true; s().returnTask(id, 'ناقص رقم', 'boss')
      expect(t(id)).toMatchObject({ status: 'doing', comments: [{ text: 'ناقص رقم' }] })
      expect([t(id).reviewedAt, t(id).submittedAt]).toEqual([undefined, undefined])
      expect(s().notifications[0]).toMatchObject({ userId: 'emp', body: 't: ناقص رقم' })
      as(id, { status: 'review' }, 'emp'); expect(waitsFor(s(), t(id))).toBe('review')
    })
    it('no reviewer: straight to the owner. Own notes and colleagues\' requests close as before', () => {
      const id = give('other'); as(id, { status: 'done' }, 'other'); expect(waitsFor(s(), t(id))).toBe('receive')
      const own = give('emp', 'emp'); expect(as(own, { status: 'done' }, 'emp').status).toBe('done')
      const asked = give('emp', 'other'); expect(t(asked).peer).toBe(true); expect(as(asked, { status: 'done' }, 'emp').status).toBe('done')
    })
    it('what a tap does', () => {
      const id = give()
      expect([tapStatus(s(), 'emp', false, t(id)), tapStatus(s(), 'mgr', false, t(id)), tapStatus(s(), 'boss', true, t(id))]).toEqual(['review', null, null])
      as(id, { status: 'review' }, 'emp'); expect(tapStatus(s(), 'boss', true, t(id))).toBeNull() // not before the review
      as(id, { reviewedAt: 'x' }, 'mgr'); expect(tapStatus(s(), 'boss', true, t(id))).toBe('done')
    })
  })
  it('one task for several people: a copy, an alert and a score of their own', () => {
    const t = { companyId: 'c', title: 't', description: '', status: 'todo' as const, priority: 'low' as const, creatorId: 'mgr', dueAt: '2026-12-30T10:00:00Z', remindBefore: 30, subtasks: [{ id: 'x', title: 'step', done: false }] }
    const ids = s().addTaskFor(t, ['emp', 'other', 'emp', 'mgr'], 'mgr')
    const got = ids.map((id) => s().tasks.find((x) => x.id === id)!)
    expect(got.map((x) => [x.assigneeId, !!x.peer, x.dueAt])).toEqual([['emp', false, t.dueAt], ['other', true, t.dueAt], ['mgr', false, t.dueAt]])
    expect(new Set(got.map((x) => x.subtasks[0].id)).size).toBe(3)
    expect(s().notifications.map((n) => [n.userId, n.taskId]).sort()).toEqual([['emp', ids[0]], ['other', ids[1]]])
    s().updateTask(ids[0], { status: 'done' }, 'emp')
    expect(s().tasks.filter((x) => x.status === 'done').map((x) => x.id)).toEqual([ids[0]])
  })
  it('steps: who hears, who ticks, who sees', () => {
    const base = { companyId: 'c', title: 'T', description: '', status: 'todo' as const, priority: 'low' as const, creatorId: 'mgr', assigneeId: 'other', remindBefore: 0 }
    const id = s().addTask({ ...base, subtasks: [{ id: 'a', title: 'a', done: false }, { id: 'b', title: 'b', done: false, assigneeId: 'emp' }] }, 'mgr')
    const t = () => s().tasks.find((x) => x.id === id)!
    const tick = (sid: string, by: string) => s().updateTask(id, { subtasks: t().subtasks.map((x) => (x.id === sid ? { ...x, done: true } : x)) }, by)
    expect(s().notifications.filter((n) => n.userId === 'emp').map((n) => n.kind)).toEqual(['assigned'])
    expect(t().subtasks[1].peer).toBeUndefined()
    expect([canSeeTask(s(), 'emp', t()), canWorkOn(s(), 'emp', t())]).toEqual([true, false])
    const can = (who: string, i: number) => canTickStep(s(), who, t(), t().subtasks[i], who === 'mgr')
    expect([can('emp', 0), can('emp', 1), can('other', 0), can('other', 1), can('mgr', 1)]).toEqual([false, true, true, false, true])
    tick('b', 'emp')
    expect(t().subtasks[1].doneAt).toBeTruthy()
    expect(s().notifications.filter((n) => n.kind === 'status').map((n) => n.userId).sort()).toEqual(['mgr', 'other'])
    s().updateTask(id, { subtasks: [...t().subtasks, { id: 'z', title: 'z', done: true }] }, 'other')
    expect(t().subtasks[2].own).toBe(true)
  })
  it('moving someone to another company', () => {
    const base = { companyId: 'c', title: 'T', description: '', status: 'todo' as const, priority: 'low' as const, creatorId: 'boss', remindBefore: 0, unitId: 'u' }
    const setup = () => {
      useStore.setState({ tasks: [], companies: [day, { ...day, id: 'd' }], memberships: [...memberships, { userId: 'boss', companyId: 'd', role: 'admin' }] })
      const mine = s().addTask({ ...base, assigneeId: 'emp', subtasks: [{ id: 'a', title: 'a', done: false, assigneeId: 'other' }] }, 'boss')
      const done = s().addTask({ ...base, status: 'done', assigneeId: 'emp', subtasks: [] }, 'boss')
      const theirs = s().addTask({ ...base, assigneeId: 'other', subtasks: [{ id: 'b', title: 'b', done: false, assigneeId: 'emp' }] }, 'boss')
      return [mine, done, theirs].map((id) => () => s().tasks.find((x) => x.id === id)!)
    }
    const inCo = () => s().memberships.filter((m) => m.userId === 'emp').map((m) => [m.companyId, m.role, m.unitId])
    let [mine, done, theirs] = setup()
    s().moveMember('emp', 'c', 'd', { role: 'manager', takeTasks: true }, 'boss')
    expect(inCo()).toEqual([['d', 'manager', undefined]])
    expect(mine()).toMatchObject({ companyId: 'd', assigneeId: 'emp', unitId: undefined })
    expect(mine().subtasks[0].assigneeId).toBeUndefined()
    expect(done()).toMatchObject({ companyId: 'c', assigneeId: 'emp' })
    expect(theirs()).toMatchObject({ companyId: 'c', assigneeId: 'other' })
    expect(theirs().subtasks[0].assigneeId).toBeUndefined()
    ;[mine, done, theirs] = setup()
    s().moveMember('emp', 'c', 'd', { role: 'employee', takeTasks: false }, 'boss')
    expect(mine()).toMatchObject({ companyId: 'c', assigneeId: undefined, unitId: 'u' })
  })
  it('a promotion waits for its date', () => {
    const p = { companyId: 'c', userId: 'emp', proposedBy: 'boss', toTitle: 'Lead', reason: 'x' }
    s().proposePromotion({ ...p, effectiveDate: '2999-01-01' }); s().decidePromotion(s().promotions[0].id, true, 'boss')
    expect(s().memberships.find((m) => m.userId === 'emp')!.title).toBeUndefined()
    s().proposePromotion({ ...p, effectiveDate: '2020-01-01' }); s().decidePromotion(s().promotions[0].id, true, 'boss')
    expect(s().memberships.find((m) => m.userId === 'emp')!.title).toBe('Lead')
  })
  it('a KPI number waits for approval', () => {
    s().addKpi({ companyId: 'c', parentId: null, title: 'k', unit: '', target: 10, current: 1, higherIsBetter: true, period: 'month', weight: 1, ownerUserId: 'emp' })
    const k = () => s().kpis[0]
    s().proposeKpi(k().id, 9, 'emp'); expect(k()).toMatchObject({ current: 1, proposed: 9 })
    s().decideKpi(k().id, true, 'mgr'); expect(k()).toMatchObject({ current: 9, proposed: undefined })
  })
  it('backups: ours, the older format, and not ours', () => {
    expect(parseBackup(JSON.stringify({ app: 'madar', version: 2, data: { users: [{ id: 'a' }], companies: [], kpis: [{ id: 'k' }] } }))!.count).toBe(2)
    expect(parseBackup(JSON.stringify({ users: [{ id: 'a' }], companies: [], exportedAt: 'x' }))!.count).toBe(1)
    expect(parseBackup('{"a":1}')).toBeNull(); expect(parseBackup('hello')).toBeNull()
  })
})

describe('recordings', () => {
  it('cuts at the quiet moment, loses nothing, and writes a readable wav', () => {
    const rate = 100
    const x = new Float32Array(rate * 50).fill(0.5)
    x.fill(0, rate * 17, rate * 18)
    const at = cuts(x, rate, 20)
    expect(at[0]).toBe(0)
    expect(at[at.length - 1]).toBe(x.length)
    expect(at[1]).toBeGreaterThanOrEqual(rate * 17)
    expect(at[1]).toBeLessThanOrEqual(rate * 18)
    for (let i = 1; i < at.length; i++) { expect(at[i]).toBeGreaterThan(at[i - 1]); expect(at[i] - at[i - 1]).toBeLessThanOrEqual(rate * 20) }
    expect(cuts(new Float32Array(10), rate, 20)).toEqual([0, 10])
    expect(wav(x).size).toBe(44 + x.length * 2)
  })
})

describe('ring picks', () => {
  beforeEach(() => {
    const kept = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) } })
  })
  afterEach(() => { vi.unstubAllGlobals() })
  it('starts on the funny sounds, and every pick has a file', () => {
    expect(getPicks()).toEqual({ assigned: 'zaghrouta', reminder: 'wedding', overdue: 'chicken' })
    for (const s of SOUND_GROUPS.flatMap((x) => x.sounds)) expect(existsSync(`public/sounds/lib/${s.id}.mp3`), s.id).toBe(true)
  })
  it('moves old picks to the funny ones but keeps an uploaded sound', () => {
    localStorage.setItem('madar-ring-pick-v2', JSON.stringify({ assigned: 'crystal', overdue: 'custom' }))
    expect(getPicks()).toEqual({ assigned: 'zaghrouta', reminder: 'wedding', overdue: 'custom' })
  })
  it('remembers a new pick', () => {
    setPick('assigned', 'duck')
    expect(getPicks().assigned).toBe('duck')
  })
})

describe('a reminder of open tasks every 10 minutes', () => {
  const at = (iso: string) => Date.parse(iso)
  const noon = at('2026-12-22T10:00:00Z') // Tuesday, 12:00 in Cairo
  const who = (tasks: Task[], now = noon, extra = {}) => [...nagList({ tasks, companies: [day], leaves: [], ...extra }, now).keys()]
  it('from 10 minutes after the task is made', () => {
    expect(who([task({ createdAt: '2026-12-22T09:51:00Z' })])).toEqual([])
    expect(who([task({ createdAt: '2026-12-22T09:50:00Z' })])).toEqual(['emp'])
  })
  it('until it is done or handed in, and again if it is sent back', () => {
    expect((['todo', 'doing', 'review', 'done'] as const).map((status) => who([task({ status })]).length)).toEqual([1, 1, 0, 0])
    expect(who([task({ assigneeId: undefined })])).toEqual([])
  })
  it('in working hours of working days only', () => {
    expect(['2026-12-22T06:59:00Z', '2026-12-22T07:00:00Z', '2026-12-22T14:59:00Z', '2026-12-22T15:00:00Z', '2026-12-25T10:00:00Z'].map((t) => who([task({})], at(t)).length)).toEqual([0, 1, 1, 0, 0])
    // Thursday's night shift ends on Friday morning
    expect(['2026-12-25T01:00:00Z', '2026-12-25T21:00:00Z'].map((t) => who([task({})], at(t), { companies: [night] }).length)).toEqual([1, 0])
  })
  it('not on an approved leave or a holiday', () => {
    const l = { id: 'l', from: '2026-12-21T22:00:00Z', to: '2026-12-22T22:00:00Z', type: 'x' }
    const n = (leave: object) => who([task({})], noon, { leaves: [{ ...l, ...leave }] }).length
    expect([n({ userId: 'emp', status: 'approved' }), n({ userId: 'emp', status: 'pending' }), n({ userId: 'other' }), n({ holiday: true })]).toEqual([0, 1, 1, 0])
  })
  it('whoever owns an open step hears about the step, not the task', () => {
    const steps = [{ id: '1', title: 'خ', done: false, assigneeId: 'other' }, { id: '2', title: 'ص', done: true, assigneeId: 'boss' }, { id: '3', title: 'ع', done: false }]
    const got = nagList({ tasks: [task({ title: 'م', subtasks: steps })], companies: [day], leaves: [] }, noon)
    expect([...got].map(([u, l]) => [u, l.map((t) => t.title)])).toEqual([['emp', ['م']], ['other', ['خ (م)']]])
  })
  it('one reminder for all of them, the nearest due first', () => {
    const list = nagList({ tasks: [task({ title: 'أ' }), task({ title: 'ب', dueAt: '2026-12-30T10:00:00Z' }), task({ title: 'ج', dueAt: '2026-12-23T10:00:00Z' }), task({ title: 'د' })], companies: [day], leaves: [] }, noon).get('emp')!
    expect(nagText(list)).toEqual({ title: 'عندك 4 مهام لسه ما خلصوش', body: 'ج · ب · أ · و1 كمان' })
    expect(nagText(list.slice(0, 1))).toEqual({ title: 'مهمة لسه ما خلصتش', body: 'ج' })
  })
  it('the server has the same rules', () => {
    const part = (f: string) => /\/\/ --- nag:start\n[^]*\/\/ --- nag:end\n/.exec(readFileSync(new URL(f, import.meta.url), 'utf8'))![0]
    expect(part('../../supabase/functions/madar-push/index.ts')).toBe(part('../../src/lib/nag.ts'))
  })
})

describe('the end-of-day summary', () => {
  const at = (iso: string) => Date.parse(iso)
  const ends = (iso: string, c = day, leaves: Parameters<typeof dayEnded>[1] = []) => {
    const d = dayEnded(c, leaves, at(iso))
    return d && [d.from, d.to].map((x) => new Date(x).toISOString().slice(0, 16))
  }
  it('comes when the working day ends, and covers everything since the one before', () => {
    expect(ends('2026-12-22T14:59:30Z')).toBeNull() // Tuesday, a moment before 17:00 in Cairo
    expect(ends('2026-12-22T15:00:20Z')).toEqual(['2026-12-21T15:00', '2026-12-22T15:00'])
    expect(ends('2026-12-22T16:59:00Z')).toEqual(['2026-12-21T15:00', '2026-12-22T15:00']) // the server was down
    expect(ends('2026-12-22T17:00:00Z')).toBeNull()
    expect(ends('2026-12-27T15:00:00Z')).toEqual(['2026-12-24T15:00', '2026-12-27T15:00']) // Sunday goes back to Thursday
  })
  it('not on days off and holidays', () => {
    expect(ends('2026-12-25T15:00:00Z')).toBeNull() // Friday
    const off = { from: '2026-12-21T22:00:00Z', to: '2026-12-22T22:00:00Z' }
    expect(ends('2026-12-22T15:00:00Z', day, [off])).toBeNull()
    expect(ends('2026-12-22T15:00:00Z', day, [{ ...off, userId: 'emp' }])).not.toBeNull() // one person's leave
    expect(ends('2026-12-23T15:00:00Z', day, [off])![0]).toBe('2026-12-21T15:00')
  })
  it('a night shift belongs to the day it started on', () => {
    expect(ends('2026-12-25T04:00:00Z', night)).toEqual(['2026-12-24T04:00', '2026-12-25T04:00']) // Thursday's, over on Friday morning
    expect(ends('2026-12-27T04:00:00Z', night)).toBeNull() // Saturday's
  })

  const users = [{ id: 'emp', name: 'أحمد علي حسن' }, { id: 'other', name: 'منة الله الجنتيري' }, { id: 'mgr', name: 'منة الله البرعي' }]
  const span = { from: at('2026-12-21T15:00:00Z'), to: at('2026-12-22T15:00:00Z') }
  const text = (tasks: Task[]) => dailyText({ tasks, users }, { ...day, short: 'انرجي' }, span)
  const today = '2026-12-22T10:00:00Z', past = '2026-12-20T10:00:00Z'
  it('says what was finished, what is late, and who has too much', () => {
    const got = text([
      task({ status: 'done', completedAt: today }),
      task({ status: 'done', completedAt: today }),
      task({ status: 'review', submittedAt: today, assigneeId: 'other' }),
      task({ status: 'done', submittedAt: past, completedAt: today }), // handed in, and counted, on an earlier day
      task({ title: 'تقرير', dueAt: past, assigneeId: 'other' }),
      task({ title: 'جرد', dueAt: '2026-12-19T10:00:00Z', assigneeId: undefined }),
      task({ title: 'آخر اليوم', dueAt: '2026-12-22T15:00:00Z' }), // due at closing time: not late yet
      ...[1, 2, 3, 4].map(() => task({})),
      task({ companyId: 'd', dueAt: past }),
    ])!
    expect(got.title).toBe('ملخص النهارده في انرجي')
    expect(got.body.split('\n')).toEqual([
      'خلص 3 مهام: أحمد علي (2)، منة الله الجنتيري (1)',
      'متأخر مهمتين: جرد (من غير مسؤول)، تقرير (منة الله الجنتيري)',
      'عليه ضغط: أحمد علي (5 مفتوحة)',
      'مستني استلامك: مهمة واحدة',
    ])
    const handed = task({ status: 'review', submittedAt: past })
    const members = [{ userId: 'emp', companyId: 'c', reviewerId: 'mgr' }, { userId: 'mgr', companyId: 'c' }]
    expect(dailyText({ tasks: [handed, { ...handed, reviewedAt: past }, { ...handed, peer: true }], users, memberships: members }, day, span)!.body).toMatch(/\nمستني استلامك: مهمة واحدة\nعند المراجعين: مهمة واحدة$/)
  })
  it('counts late steps, on whoever has them', () => {
    const late = task({ title: 'م', dueAt: '2026-12-30T10:00:00Z', subtasks: [{ id: '1', title: 'خ', done: false, assigneeId: 'mgr', dueAt: past }] })
    expect(text([late])!.body.split('\n')[1]).toBe('متأخر مهمة واحدة: خ (م) (منة الله البرعي)')
    expect(text([late, late, late])!.body.split('\n')[2]).toBe('عليه ضغط: منة الله البرعي (3 مفتوحة، 3 متأخرة)')
    expect(text([{ ...late, dueAt: past }])!.body.split('\n')[1]).toBe('متأخر مهمة واحدة: م (أحمد علي)') // the task says it already
  })
  it('a quiet day is said, no work at all is not', () => {
    expect(text([task({})])!.body).toBe('خلص: مفيش مهام خلصت\nمتأخر: مفيش\nعليه ضغط: محدش')
    expect(text([])).toBeNull()
  })
  it('the server has the same rules', () => {
    const part = (f: string) => /\/\/ --- daily:start\n[^]*\/\/ --- daily:end\n/.exec(readFileSync(new URL(f, import.meta.url), 'utf8'))![0]
    expect(part('../../supabase/functions/madar-push/index.ts')).toBe(part('../../src/lib/daily.ts'))
  })
})

describe('task templates', () => {
  const c = { id: 'c', name: 'c', short: 'c', color: '', workStart: '09:00', workEnd: '17:00', graceMinutes: 0, strictGeofence: false } // Sunday to Thursday, Cairo
  const wed = new Date('2026-12-30T08:00:00Z') // Wednesday, 10:00 in Cairo
  const tpl = { id: 'x', title: 'T', description: 'd', priority: 'high' as const, days: 3, steps: [{ id: '1', title: 'one', days: 0 }, { id: '2', title: 'two', days: 2, assigneeId: 'b' }, { id: '3', title: 'three' }] }
  it('counts working days, to the end of the day', () => {
    expect([0, 1, 2, 5].map((n) => dueIn(c, n, wed))).toEqual(['2026-12-30T15:00:00.000Z', '2026-12-31T15:00:00.000Z', '2027-01-03T15:00:00.000Z', '2027-01-06T15:00:00.000Z'])
    expect(dueIn(c, 0, new Date('2026-12-31T16:00:00Z'))).toBe('2027-01-03T15:00:00.000Z') // Thursday evening
    expect(dueIn({ ...c, workDays: [6] }, 1, wed)).toBe('2027-01-02T15:00:00.000Z')
    for (const n of [0, 1, 4, 9]) expect(workDaysBetween(c, wed.toISOString(), dueIn(c, n, wed))).toBe(n)
  })
  it('fills the task, and drops an owner this person cannot give work to', () => {
    const { fields } = fromTemplate(tpl, c, ['b'], undefined, wed)
    expect(fields.dueAt).toBe(dueIn(c, 3, wed))
    expect(fields.subtasks.map((x) => [x.title, x.dueAt, x.assigneeId])).toEqual([['one', dueIn(c, 0, wed), undefined], ['two', dueIn(c, 2, wed), 'b'], ['three', undefined, undefined]])
    expect(fromTemplate(tpl, c, [], undefined, wed).fields.subtasks.some((x) => x.assigneeId)).toBe(false)
  })
  it('steps follow the deadline, never past it, and hand-set ones stay', () => {
    const { fields, plan } = fromTemplate(tpl, c, [], undefined, wed)
    const day = (n: number) => new Date(Date.parse(fields.dueAt!) + n * 864e5).toISOString()
    const later = moveSteps(plan, fields.subtasks, fields.dueAt, day(7))
    expect(Date.parse(later[1].dueAt!) - Date.parse(fields.subtasks[1].dueAt!)).toBe(7 * 864e5)
    const early = moveSteps(plan, later, day(7), day(-4))
    expect(early.map((x) => x.dueAt)).toEqual([fields.subtasks[0].dueAt, day(-4), undefined])
    expect(moveSteps(plan, moveSteps(plan, early, day(-4), undefined), undefined, fields.dueAt)).toEqual(fields.subtasks)
    const mine = fields.subtasks.map((x, i) => (i ? x : { ...x, dueAt: day(-1) }))
    expect(moveSteps(plan, mine, fields.dueAt, day(7))[0].dueAt).toBe(day(-1))
    expect(fromTemplate(tpl, c, [], day(-4), wed).fields.subtasks[1].dueAt).toBe(day(-4))
  })
  it('a company starts with the ready ones, and keeps its own list after the first change', () => {
    useStore.setState({ ...emptyData(), companies: [c] })
    const list = () => templatesOf(useStore.getState().companies[0])
    expect(list()).toBe(STARTERS)
    useStore.getState().removeTemplate('c', STARTERS[0].id)
    useStore.getState().saveTemplate('c', tpl)
    useStore.getState().saveTemplate('c', { ...tpl, title: 'T2' })
    expect(list().map((x) => x.title)).toEqual([...STARTERS.slice(1).map((x) => x.title), 'T2'])
    for (const x of list()) useStore.getState().removeTemplate('c', x.id)
    expect(list()).toEqual([])
  })
  it('a task becomes a template, and a template never has a step after its end', () => {
    const { fields } = fromTemplate(tpl, c, ['b'], undefined, wed)
    const back = toTemplate({ ...fields, id: 't', companyId: 'c', status: 'done', creatorId: 'a', remindBefore: 0, comments: [], createdAt: wed.toISOString() }, c)
    expect([back.days, back.steps.map((x) => [x.title, x.days, x.assigneeId])]).toEqual([3, [['one', 0, undefined], ['two', 2, 'b'], ['three', undefined, undefined]]])
    const clean = cleanTemplate({ ...tpl, days: 1, steps: [...tpl.steps, { id: '4', title: ' ' }] })
    expect([clean.days, clean.steps.length]).toEqual([2, 3])
    expect(cleanTemplate({ ...tpl, days: undefined }).days).toBe(2) // steps with dates need an end after them
    for (const x of STARTERS) expect(cleanTemplate(x)).toEqual(x)
  })
})

describe('monthly Excel report', () => {
  const values = (sheet: { data: unknown[][] }) => sheet.data.map((r) => r.map((c) => (c && typeof c === 'object' && 'value' in c ? (c as { value: unknown }).value : c)))
  const rowOf = (sheet: { data: unknown[][] }, name: string) => values(sheet).find((r) => r[0] === name)!
  it('says what the Performance screen says, for everyone and every month', () => {
    const d = buildSeed(), now = new Date()
    for (const c of d.companies) {
      const team = watchedBy(d, 'u_ayman', c.id)
      for (const key of reportMonths(d, c.id, now)) {
        const [summary, tasks] = buildReport(d, c, team, key, now)
        const head = values(summary).find((r) => r[0] === 'الموظف')!
        for (const m of team) {
          const s = monthScore(d, m.userId, c.id, key, now)
          const row = rowOf(summary, d.users.find((u) => u.id === m.userId)!.name)
          expect(row[head.indexOf('الدرجة من 100')]).toBe(s.score ?? '—')
          s.parts.forEach((p) => expect(row[head.findIndex((h) => String(h).startsWith(p.label))]).toBe(p.value ?? '—'))
          // the tasks sheet adds up to the delivery part
          const shares = reportTasks(d.tasks, m.userId, c.id, key, now).flatMap((t) => (t.share === null ? [] : [t.share]))
          const delivery = s.parts.find((p) => p.key === 'delivery')!.value
          if (delivery === null) expect(shares).toEqual([])
          else expect(shares.reduce((a, b) => a + b, 0) / shares.length).toBeCloseTo(delivery)
        }
        expect(tasks.data.length).toBeGreaterThan(3)
      }
    }
  })
  const now = new Date('2026-12-27T12:00:00Z')
  const t = (id: string, p: Partial<Task>): Task => ({ id, companyId: 'c', title: id, description: '', status: 'todo', priority: 'medium', assigneeId: 'emp', creatorId: 'boss', remindBefore: 0, subtasks: [], comments: [], createdAt: '2026-12-01T08:00:00Z', ...p })
  const base = { users: [{ id: 'emp', name: 'موظف', initials: '' }], units: [], companies: [day], attendance: [], ratings: [], leaves: [] }
  const team: Membership[] = [{ userId: 'emp', companyId: 'c', role: 'employee' }]
  it('nobody without attendance looks absent', () => {
    const at = buildReport({ ...base, tasks: [] }, { ...day, countAbsence: true }, team, '2026-12', now)[2]
    expect(rowOf(at, 'موظف')).toEqual(['موظف', 'مفيش حضور متسجل', '—', '—', '—', '—', '—'])
    expect(values(buildReport({ ...base, tasks: [] }, day, team, '2026-12', now)[2]).find((r) => r[0] === 'الموظف')).not.toContain('غياب')
  })
  it('says why a task is out of the score, and carries late ones from before', () => {
    const list = reportTasks([
      t('own', { creatorId: 'emp', dueAt: '2026-12-10T10:00:00Z' }), t('peer', { peer: true, dueAt: '2026-12-10T10:00:00Z' }), t('future', { dueAt: '2026-12-30T10:00:00Z' }), t('none', {}),
      t('old', { dueAt: '2026-11-10T10:00:00Z' }), t('oldDone', { dueAt: '2026-11-10T10:00:00Z', status: 'done', completedAt: '2026-12-02T10:00:00Z' }), t('late', { dueAt: '2026-12-10T10:00:00Z' }),
      t('gone', { dueAt: '2026-11-10T10:00:00Z', status: 'done', completedAt: '2026-11-09T10:00:00Z' }),
      t('helped', { assigneeId: 'other', dueAt: '2026-12-10T10:00:00Z', subtasks: [{ id: 's', title: 's', done: true, doneAt: '2026-12-09T10:00:00Z', assigneeId: 'emp' }] }),
    ], 'emp', 'c', '2026-12', now)
    const why = Object.fromEntries(list.map((x) => [x.task.id, x.why ?? x.share]))
    expect(why).toEqual({ own: 'عاملها لنفسه', peer: 'طلب من زميل', future: 'ميعادها لسه ما جاش', none: 'من غير ميعاد', old: 'محسوبة على نوفمبر 2026', oldDone: 'محسوبة على نوفمبر 2026', late: 0, helped: 1 })
  })
  it('offers months from the first record on, and last month in the first week', () => {
    const d = { tasks: [t('a', { createdAt: '2026-11-05T10:00:00Z' })], attendance: [], ratings: [] }
    expect(reportMonths(d, 'c', now)).toEqual(['2026-12', '2026-11'])
    expect(defaultReportMonth(['2027-01', '2026-12'], new Date(2027, 0, 3))).toBe('2026-12')
    expect(defaultReportMonth(['2026-12', '2026-11'], now)).toBe('2026-12')
  })
})

describe('"seen" on tasks and announcements that need confirming', () => {
  const user = (id: string): User => ({ id, name: id, initials: id })
  const member = (userId: string, role: Membership['role'], unitId?: string, companyId = 'c'): Membership => ({ userId, companyId, role, unitId })
  beforeEach(() => useStore.setState({
    ...emptyData(), companies: [day, { ...day, id: 'c2' }], users: ['boss', 'lead', 'emp', 'peer'].map(user),
    units: [{ id: 'un', companyId: 'c', parentId: null, type: 'team', name: 'T' }],
    memberships: [member('boss', 'admin'), member('lead', 'manager', 'un'), member('emp', 'employee', 'un'), member('peer', 'employee')],
  }))
  const s = () => useStore.getState()
  const work = (over: Partial<Task> = {}) => s().addTask({ companyId: 'c', title: 'x', description: '', status: 'todo', priority: 'medium', creatorId: 'boss', assigneeId: 'emp', remindBefore: 0, subtasks: [], ...over }, over.creatorId ?? 'boss')
  const task = (id: string) => s().tasks.find((t) => t.id === id)!

  it('keeps the first time, for whoever has work in the task only', () => {
    const id = work({ subtasks: [{ id: 'a', title: 'a', done: false, assigneeId: 'peer' }] })
    for (const u of ['boss', 'lead', 'emp', 'emp']) s().seeTask(id, u)
    expect(s().receipts.map((r) => r.id)).toEqual([`${id}:emp`])
    expect(seenList(s(), 'boss', task(id)).map((x) => [x.userId, !!x.at])).toEqual([['emp', true], ['peer', false]])
  })
  it('tells whoever asked and whoever leads them, nobody else', () => {
    const id = work()
    expect(seenList(s(), 'lead', task(id))).toHaveLength(1)
    expect(seenList(s(), 'emp', task(id))).toHaveLength(0)
    const asked = work({ creatorId: 'emp', assigneeId: 'peer' })
    expect(seenList(s(), 'emp', task(asked))).toHaveLength(1)
    expect(seenList(s(), 'lead', task(asked))).toHaveLength(0)
  })
  it('says nothing about older tasks nobody was watching', () => {
    const old = { ...task(work()), createdAt: new Date(Date.parse(SEEN_SINCE) - 1000).toISOString() }
    expect(seenList(s(), 'boss', old)).toHaveLength(0)
  })
  it('an announcement waits for each person, and only the rest are reminded', () => {
    const id = s().addPost({ companyId: 'c', title: 'T', body: '', toIds: ['boss', 'lead', 'emp', 'peer'] }, 'boss')
    expect(s().posts[0].toIds).toEqual(['lead', 'emp', 'peer'])
    expect(s().notifications).toHaveLength(3)
    s().confirmPost(id, 'emp')
    s().confirmPost(id, 'boss') // not asked
    expect(s().notifications.find((n) => n.userId === 'emp')!.read).toBe(true)
    expect(pendingPosts(s(), 'emp')).toHaveLength(0)
    expect(pendingPosts(s(), 'peer')).toHaveLength(1)
    expect(s().remindPost(id)).toBe(2)
    expect(s().notifications.filter((n) => n.userId === 'emp')).toHaveLength(1)
    s().removeMembership('peer', 'c')
    expect(pendingPosts(s(), 'peer')).toHaveLength(0)
    expect(postStatus(s(), s().posts[0])).toMatchObject({ read: [{ userId: 'emp' }], waiting: ['lead'] })
    s().removePost(id)
    expect([s().posts, s().receipts, s().notifications]).toEqual([[], [], []])
  })
})

describe('tasks said out loud', () => {
  const u = (id: string, name: string): User => ({ id, name, initials: '' })
  const users = [u('me', 'منار علي'), u('m1', 'منة الجنتيري'), u('m2', 'منه البرعي'), u('s', 'سارة أحمد'), u('a', 'أحمد سمير'), u('r', 'عبد الرحمن فؤاد'), u('k', 'كريم عادل')]
  const co = (id: string): Company => ({ ...day, id, name: id })
  const team = { me: 'me', users, units: [], companies: [co('c'), co('d')], memberships: [
    { userId: 'me', companyId: 'c', role: 'admin' }, { userId: 'me', companyId: 'd', role: 'admin' },
    ...['m1', 'm2', 's', 'a', 'r'].map((userId) => ({ userId, companyId: 'c', role: 'employee' as const })), { userId: 'k', companyId: 'd', role: 'employee' },
  ] as Membership[] }
  const task = (p: Partial<SaidTask>): SaidTask => ({ title: 'مهمة', description: '', who: null, companyId: null, dueAt: null, priority: 'medium', ...p })
  const who = (name: string, said = name) => whoIs(name, said, users)

  it('knows a name however it was written down', () => {
    expect(who('سارة')).toBe('s')
    expect(who('ساره')).toBe('s')
    expect(who('سارة', 'ابعت لسارة العرض')).toBe('s')
    expect(who('لسارة')).toBe('s')
    expect(who('الأستاذ كريم')).toBe('k')
    expect(who('عبدالرحمن')).toBe('r')
    expect(who('الجنتيري')).toBe('m1')
  })
  it('a first name wins over the same word in a family name', () => expect(who('أحمد')).toBe('a'))
  it('two people it could be, or nobody known: left empty', () => {
    expect(who('منة')).toBe('')
    expect(who('منة البرعي')).toBe('m2')
    expect(who('هشام')).toBe('')
  })
  it('a name that was never said is a guess', () => expect(whoIs('سارة', 'لازم نبعت العرض بكرة', users)).toBe(''))
  it('names kept in English letters', () => {
    const en = ['Darine Adel', 'محمد رضا', 'Ibrahim Samy', 'Mohammad Ali', 'Menna Elgantiry', 'Menna Alboraey', 'Hoda Nabil', 'Alaa Fathy', 'Aya Samir', 'Osama Taha', 'Mostafa Elghobashy', 'Wafaa Said', 'Youssef Karim'].map((n) => u(n, n))
    const is = (name: string) => whoIs(name, name, en)
    expect(['دارين', 'إبراهيم', 'هدى', 'علاء', 'آية', 'أسامة', 'مصطفى', 'وفاء', 'يوسف', 'لهدى'].map(is)).toEqual(['Darine Adel', 'Ibrahim Samy', 'Hoda Nabil', 'Alaa Fathy', 'Aya Samir', 'Osama Taha', 'Mostafa Elghobashy', 'Wafaa Said', 'Youssef Karim', 'Hoda Nabil'])
    expect(is('محمد رضا')).toBe('محمد رضا')
    expect(is('منة الجنتيري')).toBe('Menna Elgantiry')
    expect(is('منة البرعي')).toBe('Menna Alboraey')
    // the server answered with the team's spelling: what was said still decides
    expect(whoIs('Ibrahim Samy', 'ومهم أوي إبراهيم يراجع الفاتورة', en)).toBe('Ibrahim Samy')
    expect(whoIs('Menna Elgantiry', 'ومنة تبعت العرض', en)).toBe('')
    expect(whoIs('Hoda Nabil', 'حد يبعت العرض', en)).toBe('')
    // two people, or a different name that only looks close
    expect(['محمد', 'منة', 'علي', 'محمود', 'أيمن', 'نور'].map(is)).toEqual(['', '', '', '', '', ''])
    expect(is('الغباشي')).toBe('Mostafa Elghobashy')
  })
  it('nobody named stays empty', () => {
    expect(toReview([task({})], 'سارة عندها شغل', team, 'c')[0].assigneeId).toBe('')
    expect(toReview([task({ who: 'أنا' })], 'فكرني أراجع العقد', team, 'c')[0].assigneeId).toBe('me')
  })
  it('the company: the one said, else the usual one, else where the person is', () => {
    const at = (p: Partial<SaidTask>) => { const [t] = toReview([task(p)], 'كريم سارة', team, 'c'); return [t.companyId, t.assigneeId] }
    expect(at({ who: 'سارة' })).toEqual(['c', 's'])
    expect(at({ who: 'كريم' })).toEqual(['d', 'k'])
    expect(at({ who: 'سارة', companyId: 'd' })).toEqual(['d', ''])
    expect(at({ companyId: 'nope' })).toEqual(['c', ''])
  })
  it('drops what makes no sense', () => {
    const list = toReview([task({ title: ' ' }), task({ dueAt: 'بكرة', priority: 'x' })], '', team, 'c')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ dueAt: undefined, priority: 'medium' })
  })
})
