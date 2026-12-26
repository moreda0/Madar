// Odoo attendance link (supabase/functions/madar-odoo). The Odoo key lives on the server only.
import { getClient, useSync } from './sync'

export interface OdooResult {
  at: string
  mode?: 'json2' | 'jsonrpc'
  odooCompanies?: string[]
  odooCompanyList?: { id: number; name: string }[]
  employees?: number
  matched?: number
  unmatchedEmployees?: { id: number; name: string; email: string | null }[]
  /** matched on their own, or picked by the owner (userId null = picked as "not in Madar") */
  people?: { id: number; name: string; email: string | null; userId: string | null; picked: boolean }[]
  /** the company's usual week in Odoo, days 0 = Sunday */
  schedule?: { name: string; from: string; to: string; days: number[]; mixed: boolean; others: string[] } | null
  pulled?: number
  added?: number
  changed?: number
  removed?: number
  leaves?: number
  notes?: string[]
  lastError?: { at: string; error: string; detail?: string }
}

export interface OdooConnection {
  companyId: string
  url?: string
  db?: string
  login?: string
  tz?: string
  odooCompanyId?: number | null
  since?: string | null
  lastSync?: string | null
  lastResult?: OdooResult | null
}

export const ODOO_ERRORS: Record<string, string> = {
  missing: 'اكتب إيميل الدخول ومفتاح الـ API.',
  'bad-url': 'الرابط ده مش رابط أودو. اكتبه زي ما بتفتحه في المتصفح، مثلًا https://mycompany.odoo.com',
  'need-db': 'محتاجين اسم قاعدة البيانات (Database) بتاعة أودو. تلاقيها في صفحة الدخول بتاعة أودو أو اسأل عنها مسؤول السيستم.',
  'bad-db': 'اسم قاعدة البيانات مش مظبوط.',
  'bad-login': 'أودو رفض الدخول. اتأكد من الإيميل، ولو المفتاح قديم اعمل واحد جديد (بينتهي كل 3 شهور بالكتير). ولو أودو أونلاين، الربط محتاج باقة Custom.',
  unreachable: 'مش قادرين نوصل لسيرفر أودو. لو السيرفر جوه الشركة بس، لازم يبقى متاح على النت.',
  'odoo-error': 'أودو رجّع خطأ.',
  'not-configured': 'أودو لسه مش مربوط للشركة دي.',
  'no-company': 'الشركة دي مش موجودة في مدار.',
  'owner-only': 'صاحب مدار بس اللي يقدر يغيّر ربط أودو.',
  forbidden: 'ربط أودو بيظهر لمدير الشركة بس.',
  'not-member': 'الإيميل ده مش متضاف في مدار.',
  'no-table': 'جدول ربط أودو لسه مش متعمل على السيرفر.',
  'no-model': 'تطبيق الحضور (Attendances) مش متسطب في أودو.',
  missingFn: 'خدمة ربط أودو لسه مش متركبة على السيرفر.',
}

/** Calls the function; throws an Arabic message */
export async function odoo<T = OdooConnection>(action: 'status' | 'sync' | 'resync' | 'disconnect' | 'configure' | 'link', extra: Record<string, unknown> = {}): Promise<T> {
  const c = getClient()
  const st = useSync.getState()
  if (!c || !st.email) throw new Error('لازم المزامنة أونلاين تكون شغالة ومتسجل دخول.')
  if (!navigator.onLine) throw new Error('مفيش نت دلوقتي.')
  const { data, error } = await c.functions.invoke('madar-odoo', { body: { action, ...extra } })
  if (error) {
    const res = (error as { context?: Response }).context
    const j = res ? ((await res.json().catch(() => ({}))) as { error?: string; detail?: string }) : {}
    const msg = (ODOO_ERRORS[j.error ?? ''] && (ODOO_ERRORS[j.error ?? ''])) ?? (res?.status === 404 ? ODOO_ERRORS.missingFn : 'حصلت مشكلة، جرب تاني كمان شوية.')
    throw new Error(j.error === 'odoo-error' && j.detail ? `${msg} ${j.detail}` : msg)
  }
  return data as T
}
