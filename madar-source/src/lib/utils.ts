import type { Priority, TaskStatus, Role, UnitType, User } from './types'

export const uid = (p = '') =>
  p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)

export const randomSecret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

const LOCALE = 'ar-EG-u-nu-latn'

export const fmtTime = (iso: string | Date) =>
  new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

export const fmtDay = (iso: string | Date) =>
  new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso))

export const fmtShortDate = (iso: string | Date) =>
  new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' }).format(new Date(iso))

export const fmtMonth = (d: Date) =>
  new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric' }).format(d)

export const startOfDay = (d = new Date()) => {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}
export const endOfDay = (d = new Date()) => {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}
export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

export const isToday = (iso?: string) => !!iso && sameDay(new Date(iso), new Date())

export const minutesBetween = (a: string | Date, b: string | Date) =>
  Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)

export const fmtDuration = (mins: number) => {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h && m) return `${h} س ${m} د`
  if (h) return `${h} ساعة`
  return `${m} دقيقة`
}

/** Relative due label in Egyptian Arabic */
export const dueLabel = (iso?: string): { text: string; tone: 'muted' | 'warn' | 'late' } => {
  if (!iso) return { text: 'بدون ميعاد', tone: 'muted' }
  const d = new Date(iso)
  const now = new Date()
  if (d < now) return { text: 'متأخرة', tone: 'late' }
  if (sameDay(d, now)) {
    const mins = minutesBetween(now, d)
    return { text: fmtTime(d), tone: mins < 90 ? 'warn' : 'muted' }
  }
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  if (sameDay(d, tomorrow)) return { text: 'بكرة ' + fmtTime(d), tone: 'muted' }
  return { text: fmtShortDate(d), tone: 'muted' }
}

export const greeting = () => {
  const h = new Date().getHours()
  if (h < 12) return 'صباح الفل'
  if (h < 17) return 'نهارك سعيد'
  return 'مساء الخير'
}

/** distance in meters between two coordinates */
export const haversine = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371000
  const toRad = (x: number) => (x * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.sqrt(s)))
}

export const initialsOf = (name: string) => {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).trim() || '؟'
}

export const toLocalInput = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  const off = d.getTimezoneOffset()
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16)
}
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : undefined)

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: 'لسه',
  doing: 'شغالين فيها',
  review: 'مراجعة',
  done: 'خلصت',
}
export const STATUS_ORDER: TaskStatus[] = ['todo', 'doing', 'review', 'done']

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: 'عادية',
  medium: 'متوسطة',
  high: 'مهمة',
  urgent: 'عاجلة',
}
export const PRIORITY_COLOR: Record<Priority, string> = {
  low: '#76607F',
  medium: '#733A8F',
  high: '#B45309',
  urgent: '#C0397A',
}
export const PRIORITY_WEIGHT: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 }

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'مدير عام',
  manager: 'مدير',
  viewer: 'مشاهد',
  employee: 'موظف',
}
/** what a person's role is called on screen: someone can have their own wording for general manager */
export const roleLabel = (role: Role, user?: Pick<User, 'adminTitle'>) => (role === 'admin' && user?.adminTitle?.trim()) || ROLE_LABEL[role]
/** 0 = Sunday */
export const DAY_NAMES = ['حد', 'اتنين', 'تلات', 'أربع', 'خميس', 'جمعة', 'سبت']
export const UNIT_LABEL: Record<UnitType, string> = {
  division: 'قطاع',
  department: 'إدارة',
  team: 'فريق',
}

export const REMIND_OPTIONS = [
  { v: 0, label: 'من غير تذكير' },
  { v: 10, label: 'قبلها بـ 10 دقايق' },
  { v: 30, label: 'قبلها بنص ساعة' },
  { v: 60, label: 'قبلها بساعة' },
  { v: 180, label: 'قبلها بـ 3 ساعات' },
  { v: 1440, label: 'قبلها بيوم' },
]

export const COMPANY_COLORS = ['#8B4CA8', '#B5579A', '#B45309', '#15803D', '#C0397A', '#2563EB', '#C2410C']

export const hexA = (hex: string, a: number) => {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** A company's color deep enough to read as text on the light mauve theme (old neon colors get darkened) */
export const ink = (hex: string) => {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  let [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const lum = () => [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0)
  for (let i = 0; i < 20 && 1.05 / (lum() + 0.05) < 4.6; i++) { r *= 0.9; g *= 0.9; b *= 0.9 }
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`
}

/** "شخصين" / "5 أشخاص" / "12 شخص" */
export const peopleCount = (n: number) => (n === 1 ? 'شخص واحد' : n === 2 ? 'شخصين' : `${n} ${n <= 10 ? 'أشخاص' : 'شخص'}`)
