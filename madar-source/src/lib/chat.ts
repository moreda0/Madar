import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { AssistantReply } from './assistant'

/** The conversation with the assistant, on this device only. Cleared on sign-out */
export interface Msg extends Partial<AssistantReply> {
  id: string
  role: 'user' | 'assistant'
  text: string
  at: string
  done?: number[] // indexes of actions already applied
  online?: boolean
}

const storage = createJSONStorage(() => {
  try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return localStorage } catch { return sessionStorage }
})

/** null = not asked yet. Questions leave the device for Claude only after a yes */
type Online = 'yes' | 'no' | null

export const useChat = create<{ msgs: Msg[]; online: Online; setOnline: (v: Online) => void; add: (m: Msg) => void; patch: (id: string, p: Partial<Msg>) => void; clear: () => void }>()(
  persist(
    (set) => ({
      msgs: [],
      online: null,
      setOnline: (online) => set({ online }),
      add: (m) => set((s) => ({ msgs: [...s.msgs, m].slice(-60) })),
      patch: (id, p) => set((s) => ({ msgs: s.msgs.map((m) => (m.id === id ? { ...m, ...p } : m)) })),
      clear: () => set({ msgs: [] }),
    }),
    { name: 'madar-chat', storage },
  ),
)
