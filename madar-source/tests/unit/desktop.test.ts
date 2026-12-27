import { afterEach, expect, it, vi } from 'vitest'
import { runOnDesktop } from '../../src/lib/desktop'
import type { AppNotification, Task } from '../../src/lib/types'

afterEach(() => vi.unstubAllGlobals())
const note = (kind: string, taskId: string) => ({ id: kind, kind, taskId, title: 'منار كلّفك بمهمة جديدة', body: 'عرض السعر' }) as AppNotification

it('only new work runs across the desktop, with its deadline', () => {
  const task = vi.fn()
  vi.stubGlobal('window', { madarDesktop: { task } })
  runOnDesktop([note('reminder', 'a'), note('assigned', 'a')], [{ id: 'a', dueAt: '2026-12-28T14:00:00Z' } as Task])
  expect(task).toHaveBeenCalledTimes(1)
  expect(task.mock.calls[0][0]).toMatchObject({ id: 'a', title: 'عرض السعر', due: expect.stringContaining('28') })
})

it('does nothing in a normal browser', () => {
  vi.stubGlobal('window', {})
  expect(() => runOnDesktop([note('assigned', 'a')], [])).not.toThrow()
})
