import type { Company, ID, Membership, OrgUnit, Priority, User } from './types'
import { assignableUsers } from './access'
import { norm } from './assistant'

/** What the server makes of one task that was said out loud. who = the person's name as it was said, "أنا" for the speaker */
export interface SaidTask { title: string; description: string; who: string | null; companyId: ID | null; dueAt: string | null; priority: string }

/** The same task, ready to review. An empty assigneeId has to be picked before saving */
export interface VoiceTask { title: string; description: string; who: string; assigneeId: ID | ''; companyId: ID; dueAt?: string; priority: Priority }

interface Team { me: ID; users: User[]; companies: Company[]; units: OrgUnit[]; memberships: Membership[] }

const TITLES = /^(ال)?(استاذ|استاذه|باشمهندس|باشمهندسه|بشمهندس|بشمهندسه|مهندس|مهندسه|دكتور|دكتوره|مدام|مستر|مس|انسه|حاج|حاجه|كابتن)$/
const words = (s: string) => norm(s).replace(/(^|\s)عبد\s+ال/g, '$1عبدال').split(/\s+/).filter(Boolean)
const bare = (w: string) => w.replace(/^(و|ل)+(?=..)/, '')
const isMe = (who: string) => words(who).some((w) => /^(انا|نفسي|عليا|ليا|فكرني|فكريني)$/.test(w))

const LETTERS: Record<string, string> = {
  ب: '[bp]', ت: 't', ث: 'th|s|t', ج: '[gj]', ح: 'h', خ: 'kh|k|h', د: 'd', ذ: 'z|th|dh|d', ر: 'r', ز: 'z', س: '[sc]', ش: 'sh|ch', ص: 's', ض: 'd', ط: 't', ظ: '[zd]',
  غ: 'gh|g', ف: 'ph|f|v', ق: '[kqgc]', ك: '[kc]', ل: 'l', م: 'm', ن: 'n', ه: 'h',
}
/** An Arabic name as a pattern for its English spellings: "محمد" fits Mohamed and Mohammad, not Mahmoud */
function latin(word: string): RegExp | null {
  const w = [...word.replace(/[\u064B-\u0652\u0640ء]/g, '').replace(/[أإآٱى]/g, 'ا').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/^ال(?=...)/, '')]
  if (w.length < 2) return null
  let out = ''
  for (const [i, c] of w.entries()) {
    const last = i === w.length - 1
    if (last && (c === 'ة' || c === 'ه')) out += '(?:[ae]h?|h)'
    else if (c === 'ا') out += last ? '[ae]{1,2}h?' : i ? '[aeu]{1,2}' : '[aeiou]{1,2}'
    else if (c === 'ع') out += i ? '[aeiou]{0,2}' : '[aeiou]{1,2}'
    else if (c === 'و') out += i ? '[ouw]{1,2}' : '[ouw]{1,2}[aeiou]?'
    else if (c === 'ي') out += '(?:a[iy]|[iey]{1,2})'
    else if (LETTERS[c]) out += `(?:${LETTERS[c]})+${last ? 'e?' : '[aeiou]?'}`
    else return null
  }
  return new RegExp(`^${out}$`)
}
const latinWords = (name: string) => name.toLowerCase().split(/[^a-z]+/).filter(Boolean).flatMap((w) => [w, w.replace(/^(el|al)(?=...)/, '')])

/** Who a name means. Nobody when it could be two people, or nobody we know: the person reviewing picks */
export function whoIs(who: string, said: string, people: User[]): ID | '' {
  const heard = words(said).flatMap((w) => [w, bare(w)])
  // a name nobody said is a guess
  let name = who.replace(/(^|\s)عبد\s+ال/g, '$1عبدال').split(/[\s،,.]+/).filter((r) => { const w = norm(r); return w && !TITLES.test(w) && (heard.includes(w) || heard.includes(bare(w))) })
  // the server sometimes answers with the spelling in the team list: back to the words that were said
  if (/[a-z]/i.test(who)) name = [...new Set(said.replace(/(^|\s)عبد\s+ال/g, '$1عبدال').split(/[\s،,.]+/).map(bare))].filter((r) => { const re = latin(r); return latinWords(who).some((x) => re?.test(x)) })
  if (!name.length) return ''
  const fits = (part: string, full: string) => { const re = latin(part); return words(full).includes(norm(part)) || latinWords(full).some((x) => re?.test(x)) }
  for (const parts of [name, [bare(name[0]), ...name.slice(1)]]) {
    const all = people.filter((u) => parts.every((p) => fits(p, u.name)))
    const first = all.filter((u) => fits(parts[0], words(u.name)[0] ?? ''))
    // a family name alone counts only when it's clearly one, like "الغباشي": "علي" isn't محمد علي
    const found = first.length || (parts.length === 1 && !/^ال/.test(parts[0])) ? first : all
    if (found.length) return found.length === 1 ? found[0].id : ''
  }
  return ''
}

/** What was heard -> tasks to review. company = the one to use when none was named */
export function toReview(list: SaidTask[], said: string, team: Team, company: ID): VoiceTask[] {
  const mine = team.companies.filter((c) => team.memberships.some((m) => m.userId === team.me && m.companyId === c.id))
  const can = (id: ID) => assignableUsers(team, team.me, id)
  const everyone = [...new Set(mine.flatMap((c) => can(c.id)))]
  return list.filter((t) => t.title?.trim()).map((t) => {
    const who = (t.who ?? '').trim()
    const named = mine.find((c) => c.id === t.companyId)?.id
    const person = !who ? '' : isMe(who) ? team.me : whoIs(who, said, named ? can(named) : everyone)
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
