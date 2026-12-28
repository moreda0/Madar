// The desktop program (madar-desktop) opens this same site and adds window.madarDesktop:
// a new task then runs across the screen, above whatever program is open.
import type { AppNotification, Task } from './types'

declare global {
  interface Window {
    madarDesktop?: { task: (t: { id?: string; head: string; title: string; due?: string }) => void; onHush: (cb: () => void) => void }
  }
}

const dueText = (iso: string) => 'الميعاد ' + new Date(iso).toLocaleString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })

/** Only new work runs across the screen; reminders and late alerts keep their usual notification */
export function runOnDesktop(fresh: AppNotification[], tasks: Task[]) {
  if (!window.madarDesktop) return
  for (const n of fresh) {
    if (n.kind !== 'assigned') continue
    const due = tasks.find((t) => t.id === n.taskId)?.dueAt
    window.madarDesktop.task({ id: n.taskId, head: n.title, title: n.body, due: due ? dueText(due) : undefined })
  }
}
