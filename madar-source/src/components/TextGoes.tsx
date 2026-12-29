import { useEffect } from 'react'
import { checkTextGoes, useTextGoes } from '../lib/sync'

const CF = 'سياسة Cloudflare إن الكلام مش بيتستخدم في تدريب، ومش بيتحفظ عندهم بعد ما الطلب يخلص.'

/** Where the sound and the written words go, in plain words */
export function TextGoes({ here }: { here: boolean }) {
  const to = useTextGoes((x) => x.to)
  useEffect(() => { checkTextGoes() }, [])
  const sound = here ? 'الصوت بيتحوّل لكلام على الكمبيوتر ده ومش بيخرج منه.' : 'الصوت بيتبعت مشفّر لخدمة Cloudflare عشان يتحوّل لكلام.'
  if (to === 'cloudflare') return <>{sound} والكلام المكتوب بيتبعت مشفّر لخدمة Cloudflare. {CF}</>
  return <>{sound} والكلام المكتوب بيتبعت مشفّر لـ Claude (شركة Anthropic)، ولو مش متاح بيروح لـ Cloudflare. سياسة Anthropic إن الكلام مش بيتستخدم في تدريب، وبيتمسح من عندهم خلال 30 يوم إلا لو القانون أو مخالفة شروطهم استدعت أكتر. {CF}</>
}

const WHY: Record<string, string> = {
  credit: 'رصيد Claude خلص أو وصل للحد اللي متحدد له',
  key: 'مفتاح Claude مش شغال',
  busy: 'Claude مردش في الوقت',
}

/** Said when the free service had to step in */
export function FreeUsed() {
  const off = useTextGoes((x) => x.off)
  return WHY[off] ? <div className="card muted" role="status" style={{ fontSize: 13 }}>{WHY[off]}، فالكلام ده اتعمل بالخدمة المجانية. راجعه كويس.</div> : null
}
