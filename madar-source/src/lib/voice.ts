import type { Company, ID, Membership, OrgUnit, Priority, User } from './types'
import { assignableUsers } from './access'
import { norm } from './assistant'

/** What the server makes of one task that was said out loud. who = the person's name as it was said, "أنا" for the speaker */
export interface SaidTask { title: string; description: string; who: string | null; assigneeId: ID | null; companyId: ID | null; dueAt: string | null; priority: string }

/** The same task, ready to review. An empty assigneeId has to be picked before saving */
export interface VoiceTask { title: string; description: string; who: string; assigneeId: ID | ''; companyId: ID; dueAt?: string; priority: Priority }

interface Team { me: ID; users: User[]; companies: Company[]; units: OrgUnit[]; memberships: Membership[] }

const TITLES = /^(ال)?(استاذ|استاذه|باشمهندس|باشمهندسه|بشمهندس|بشمهندسه|مهندس|مهندسه|دكتور|دكتوره|مدام|مستر|مس|انسه|حاج|حاجه|كابتن)$/
const words = (s: string) => norm(s).replace(/(^|\s)عبد\s+ال/g, '$1عبدال').split(/\s+/).filter(Boolean)
const bare = (w: string) => w.replace(/^(و|ل)+(?=..)/, '')
const isMe = (who: string) => words(who).some((w) => /^(انا|نفسي|عليا|ليا|فكرني|فكريني)$/.test(w))

/** Off by one letter at most: speech to text often gets one wrong in a name */
function near(a: string, b: string) {
  if (a === b) return true
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
}

/** "Mohamed" and "Mohammed" are one name */
const latinKey = (name: string) => name.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z]/g, '').replace(/[aeiou]/g, '').replace(/(.)\1+/g, '$1')

/**
 * Who a name means. Nobody when it could be two people, or nobody we know: the person reviewing picks.
 * hint = the server's reading, only used for names written in English letters, which can't be compared with what was said
 */
export function whoIs(who: string, said: string, people: User[], hint?: ID | null): ID | '' {
  const heard = words(said).flatMap((w) => [w, bare(w)])
  // a name nobody said is a guess
  const name = words(who).filter((w) => !TITLES.test(w) && (heard.includes(w) || heard.includes(bare(w))))
  if (!name.length) return ''
  const find = (parts: string[], eq: (a: string, b: string) => boolean) => {
    const all = people.filter((u) => { const n = words(u.name); return parts.every((p) => n.some((x) => eq(p, x))) })
    const first = all.filter((u) => eq(parts[0], words(u.name)[0]))
    return first.length ? first : all
  }
  for (const parts of [name, [bare(name[0]), ...name.slice(1)]])
    for (const eq of [(a: string, b: string) => a === b, near]) {
      const found = find(parts, eq)
      if (found.length) return found.length === 1 ? found[0].id : ''
    }
  const p = people.find((u) => u.id === hint)
  if (!p || !latinKey(p.name)) return ''
  return people.some((u) => u !== p && latinKey(u.name) === latinKey(p.name)) ? '' : p.id
}

/** What was heard -> tasks to review. company = the one to use when none was named */
export function toReview(list: SaidTask[], said: string, team: Team, company: ID): VoiceTask[] {
  const mine = team.companies.filter((c) => team.memberships.some((m) => m.userId === team.me && m.companyId === c.id))
  const can = (id: ID) => assignableUsers(team, team.me, id)
  const everyone = [...new Set(mine.flatMap((c) => can(c.id)))]
  return list.filter((t) => t.title?.trim()).map((t) => {
    const who = (t.who ?? '').trim()
    const named = mine.find((c) => c.id === t.companyId)?.id
    const person = !who ? '' : isMe(who) ? team.me : whoIs(who, said, named ? can(named) : everyone, t.assigneeId)
    // no company said: the usual one, unless the person isn't in it
    const theirs = named ? [] : mine.filter((c) => can(c.id).some((u) => u.id === person))
    const companyId = named ?? (person && !theirs.some((c) => c.id === company) ? theirs[0]?.id : undefined) ?? company
    return {
      title: t.title.trim(), description: (t.description ?? '').trim(), who, companyId,
      assigneeId: person && can(companyId).some((u) => u.id === person) ? person : '',
      dueAt: t.dueAt && !isNaN(Date.parse(t.dueAt)) ? new Date(t.dueAt).toISOString() : undefined,
      priority: (['low', 'medium', 'high', 'urgent'].includes(t.priority) ? t.priority : 'medium') as Priority,
    }
  })
}
