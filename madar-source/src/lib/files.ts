// Files on tasks (supabase/functions/madar-files). They live in the company's Odoo; only the list is on Madar's server.
import { useEffect, useState } from 'react'
import { useStore, useUI } from './store'
import { getClient, useSync } from './sync'
import type { ID, Task, TaskStatus } from './types'

export const MAX_FILE = 20 * 1024 * 1024 // same as MAX in the function

export interface TaskFile { id: string; name: string; mime: string; size: number; userId: string; at: string; canDelete: boolean }
/** on = this company's Odoo is linked. The server works out the rest for whoever asks */
export interface TaskFiles { on: boolean; canAdd: boolean; proof: boolean; files: TaskFile[] }
export interface FileStore { companyId: string; url: string; db: string; login: string; keyAt: string; lastError: { at: string; error: string } | null }

export const FILE_ERRORS: Record<string, string> = {
  'too-big': 'الملف أكبر من 20 ميجا.',
  empty: 'الملف ده فاضي.',
  forbidden: 'مش مسموح لك تعمل ده على المهمة دي.',
  gone: 'الملف ده مش موجود على أودو.',
  'not-configured': 'أودو مش مربوط للشركة دي، كلم صاحب مدار.',
  unreachable: 'أودو مش بيرد دلوقتي. جرب تاني كمان شوية.',
  'bad-login': 'أودو رفض الدخول. اتأكد من الإيميل ومفتاح الـ API، ممكن تكون مدته خلصت.',
  'bad-url': 'الرابط ده مش رابط أودو. اكتبه زي ما بتفتحه في المتصفح.',
  'need-db': 'محتاجين اسم قاعدة البيانات بتاعة أودو.',
  'bad-db': 'اسم قاعدة البيانات مش مظبوط.',
  missing: 'اكتب الإيميل ومفتاح الـ API.',
  'other-odoo': 'الحساب ده مش شايف الملفات اللي اترفعت قبل كده. اربط نفس أودو وبنفس الحساب، عشان الملفات القديمة تفضل تفتح.',
  'odoo-error': 'أودو رفض الملف. جرب تاني، ولو اتكررت كلم صاحب مدار.',
  'owner-only': 'ربط أودو لصاحب مدار بس.',
}
const SORRY = 'حصلت مشكلة، جرب تاني كمان شوية.'

async function call<T>(body: FormData | Record<string, unknown>): Promise<T> {
  const c = getClient()
  if (!c || !useSync.getState().email) throw new Error('لازم تكون متسجل دخول أونلاين.')
  if (!navigator.onLine) throw new Error('مفيش نت دلوقتي.')
  const { data, error } = await c.functions.invoke('madar-files', { body })
  if (error) {
    const res = (error as { context?: unknown }).context
    const j = res instanceof Response ? ((await res.json().catch(() => ({}))) as { error?: string }) : {}
    throw new Error(FILE_ERRORS[j.error ?? ''] ?? SORRY)
  }
  return data as T
}

/** null when there is no server, no network, or the server has no files yet */
export async function taskFiles(task: string): Promise<TaskFiles | null> {
  const c = getClient()
  if (!c || !useSync.getState().email) return null
  const { data, error } = await c.rpc('task_files_of', { p_task: task })
  return error ? null : (data as TaskFiles)
}
export function addFile(task: string, file: File): Promise<TaskFiles> {
  if (file.size > MAX_FILE) return Promise.reject(new Error(FILE_ERRORS['too-big']))
  const form = new FormData()
  form.set('task', task)
  form.set('file', file, file.name)
  return call(form)
}
export const removeFile = (task: string, id: string) => call<TaskFiles>({ action: 'remove', task, id })
export const getFile = (task: string, id: string) => call<Blob>({ action: 'get', task, id })
export const fileStores = (action: 'status' | 'configure' | 'disconnect', extra: Record<string, unknown> = {}) => call<{ stores: FileStore[] }>({ action, ...extra })

/** Opened inside Madar. Everything else is downloaded: a web page or a drawing with code in it would run as Madar */
export const canShow = (mime: string) => ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime)

export function fmtSize(n: number): string {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} ك.ب` : `${(n / 1024 / 1024).toFixed(1).replace('.0', '')} ميجا`
}

/** Handing in or closing a task that needs a photo waits for the photo. The server checks again (private.need_photo) */
export async function photoMissing(t: Task, status?: TaskStatus): Promise<string | null> {
  if (!t.needsPhoto || status === t.status || (status !== 'review' && status !== 'done') || !useSync.getState().email) return null
  const r = await taskFiles(t.id)
  if (!r) return 'محتاجين نت عشان نتأكد إن الصورة اترفعت. جرب تاني كمان شوية.'
  return r.on && !r.proof ? 'ارفع صورة تثبت التنفيذ من "المرفقات" الأول، وبعدين سلّمها.' : null
}

/** Moves a task, or opens it and says why it can't move yet. Resolves to whether it moved */
export async function moveTask(id: ID, status: TaskStatus, me: ID): Promise<boolean> {
  const t = useStore.getState().tasks.find((x) => x.id === id)
  if (!t) return false
  const why = await photoMissing(t, status)
  if (why) {
    useUI.getState().openTask(id)
    useUI.getState().toast({ title: 'المهمة دي لازم صورة', body: why, tone: 'warn' })
    return false
  }
  useStore.getState().updateTask(id, { status }, me)
  return true
}

/** May this company's tasks ask for a photo? Only once its Odoo is linked */
export function useHasFiles(companyId: ID): boolean {
  const [on, setOn] = useState<ID[]>([])
  useEffect(() => {
    let off = false
    if (useSync.getState().email) getClient()?.rpc('file_companies').then(({ data }) => { if (!off && data) setOn(data as ID[]) })
    return () => { off = true }
  }, [])
  return on.includes(companyId)
}
