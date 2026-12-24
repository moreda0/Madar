import type { User } from './types'

/** What a person did, in someone else's alert ("كلّفتك" / "كلّفك"). Masculine unless Org > Team says otherwise.
 *  The reader is always spoken to in the masculine */
export const did = (u: Pick<User, 'gender'> | undefined, f: string, m: string) => (u?.gender === 'f' ? f : m)
