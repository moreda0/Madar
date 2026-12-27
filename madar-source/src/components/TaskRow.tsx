import type { Task } from '../lib/types'
import { useStore, useUI } from '../lib/store'
import { canWorkOn, useCompanyMap, useUserMap } from '../lib/access'
import { tapStatus, waitsFor } from '../lib/review'
import { useIsOwner } from '../lib/sync'
import { dueLabel, PRIORITY_COLOR, PRIORITY_LABEL } from '../lib/utils'
import { seenList } from '../lib/receipts'
import { Avatar } from './ui'
import { Icon } from './Icon'

export function TaskRow({ task, showCompany = true }: { task: Task; showCompany?: boolean }) {
  const companies = useCompanyMap()
  const users = useUserMap()
  const me = useStore((s) => s.currentUserId)!
  const canWork = useStore((s) => canWorkOn(s, me, task))
  const updateTask = useStore((s) => s.updateTask)
  const openTask = useUI((s) => s.openTask)
  const company = companies[task.companyId]
  const due = dueLabel(task.dueAt)
  const done = task.status === 'done'
  const memberships = useStore((s) => s.memberships)
  const tap = tapStatus({ memberships }, me, useIsOwner(), task)
  const waits = waitsFor({ memberships }, task)
  const subDone = task.subtasks.filter((s) => s.done).length
  const color = company?.color ?? '#8B4CA8'
  // whoever is doing it: opened, or not yet. Nothing to say once the work has started moving
  const seen = useStore((s) => { const x = task.status === 'todo' && task.assigneeId !== me ? seenList(s, me, task).find((y) => y.userId === task.assigneeId) : undefined; return x && (x.at ? 'yes' : 'no') })

  return (
    <div className={`task-row ${done ? 'done' : ''}`} onClick={() => openTask(task.id)} role="group" aria-label={task.title}>
      <span className="bar" style={{ background: color, boxShadow: `0 0 10px ${color}` }} />
      <button
        className={`check ${done ? 'on' : waits ? 'wait' : ''}`}
        aria-label={tap === null ? 'افتح المهمة' : tap === 'review' ? 'خلّصتها، سلّمها' : tap === 'done' ? (waits ? 'استلمها' : 'خلّصها') : 'رجّعها مفتوحة'}
        aria-pressed={done}
        disabled={!canWork && tap !== null}
        onClick={(e) => {
          e.stopPropagation()
          if (tap === null) return openTask(task.id)
          updateTask(task.id, { status: tap }, me)
        }}
      >
        {(done || waits) && <Icon name="check" size={16} stroke={2.6} />}
      </button>
      <button className="body" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'start' }} onClick={() => openTask(task.id)}>
        <span className="title">{task.title}</span>
        <span className="meta">
          {showCompany && company && <span style={{ color }}>{company.short}</span>}
          {task.priority !== 'medium' && task.priority !== 'low' && (
            <span style={{ color: PRIORITY_COLOR[task.priority] }}>
              <Icon name="flag" size={12} style={{ verticalAlign: '-2px' }} /> {PRIORITY_LABEL[task.priority]}
            </span>
          )}
          {task.subtasks.length > 0 && <span className="num">{subDone}/{task.subtasks.length}</span>}
          {task.comments.length > 0 && (
            <span>
              <Icon name="comment" size={12} style={{ verticalAlign: '-2px' }} /> <span className="num">{task.comments.length}</span>
            </span>
          )}
          {seen && (
            <span style={{ color: seen === 'yes' ? 'var(--green-2)' : undefined }}>
              <Icon name="eye" size={13} style={{ verticalAlign: '-2px' }} /> {seen === 'yes' ? 'اتشافت' : 'لسه ما اتشافتش'}
            </span>
          )}
        </span>
      </button>
      {task.assigneeId && task.assigneeId !== me && <Avatar user={users[task.assigneeId]} size="sm" />}
      <span className={`num tone-${done || waits ? 'muted' : due.tone}`} style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
        {done ? 'خلصت' : waits ? (waits === 'review' ? 'مستنية المراجعة' : 'مستنية الاستلام') : due.text}
      </span>
    </div>
  )
}
