import type { Company } from './types'

/**
 * Working hours, always on the company's own clock (not the phone's), including shifts that end
 * after midnight. Same rules as private.shift_of in supabase/sync.sql.
 */

export const DEFAULT_TZ = 'Africa/Cairo'
/** a check-in still open after this long means the check-out was forgotten */
export const OPEN_SHIFT_HOURS = 18

type Hours = Pick<Company, 'workStart' | 'workEnd' | 'graceMinutes' | 'tz'>

const hm = (s: string | undefined, d: number) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(s ?? '')
  return m ? +m[1] * 60 + +m[2] : d
}

/** wall clock of an instant in a timezone */
function local(t: Date, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(t).map((x) => [x.type, x.value]),
  )
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute }
}

/** the instant of `min` minutes after midnight of `date` in a timezone */
function instant(date: string, min: number, tz: string): Date {
  const want = Date.parse(date + 'T00:00:00Z') + min * 60e3
  let t = want
  for (let i = 0; i < 2; i++) { // twice settles a clock change on that day
    const l = local(new Date(t), tz)
    t += want - (Date.parse(l.date + 'T00:00:00Z') + l.min * 60e3)
  }
  return new Date(t)
}

export function shiftOf(c: Hours, at: string | Date) {
  const tz = c.tz || DEFAULT_TZ
  const start = hm(c.workStart, 540), end = hm(c.workEnd, 1020)
  const l = local(new Date(at), tz)
  const night = end <= start
  // after midnight but before a night shift ends: it belongs to the day before
  const day = night && l.min < end ? new Date(Date.parse(l.date + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10) : l.date
  return { day, starts: instant(day, start, tz), ends: instant(day, night ? end + 1440 : end, tz) }
}

export const isLate = (c: Hours, checkIn: string | Date) => +new Date(checkIn) > +shiftOf(c, checkIn).starts + (c.graceMinutes || 0) * 60e3 + 59e3
export const isEarlyLeave = (c: Hours, checkIn: string | Date, checkOut: string | Date) => +new Date(checkOut) < +shiftOf(c, checkIn).ends - (c.graceMinutes || 0) * 60e3
/** working right now: checked in, not out, and not so long ago that the check-out was simply forgotten */
export const isOpenShift = (a: { checkInAt: string; checkOutAt?: string }, now = Date.now()) => !a.checkOutAt && now - Date.parse(a.checkInAt) < OPEN_SHIFT_HOURS * 36e5
export const isForgotten = (a: { checkInAt: string; checkOutAt?: string }, now = Date.now()) => !a.checkOutAt && !isOpenShift(a, now)
