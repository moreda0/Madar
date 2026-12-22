import type { Company, ID } from './types'
import { verifyQr } from './sync'

export const qrPayload = (companyId: ID, secret: string) => `MADAR:${companyId}:${secret}`
export const shortCode = (secret: string) => secret.slice(0, 6).toUpperCase()

/** Is this the company's code? Online the server checks it, so the code itself never reaches people's devices */
export async function checkCode(c: Company, text: string): Promise<'ok' | 'bad' | 'locked' | 'offline'> {
  const v = text.trim()
  if (c.qrSecret) return v === qrPayload(c.id, c.qrSecret) || v.toUpperCase() === shortCode(c.qrSecret) ? 'ok' : 'bad'
  if (v.startsWith('MADAR:') ? !v.startsWith(`MADAR:${c.id}:`) : v.length !== 6) return 'bad'
  return verifyQr(c.id, v)
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }

/** Reads QR codes from the camera: the browser's own reader where there is one, jsQR elsewhere (iPhone, Firefox) */
export async function qrReader(): Promise<(v: HTMLVideoElement) => Promise<string | undefined>> {
  const Native = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector
  if (Native && (await Native.getSupportedFormats?.().catch(() => [] as string[]))?.includes('qr_code')) {
    const d = new Native({ formats: ['qr_code'] })
    return async (v) => (await d.detect(v))[0]?.rawValue
  }
  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  return async (v) => {
    if (!v.videoWidth) return
    const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight))
    canvas.width = v.videoWidth * k
    canvas.height = v.videoHeight * k
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    return jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data || undefined
  }
}
