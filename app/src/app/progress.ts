import { useSyncExternalStore } from 'react'

/** The four stops of a transaction, in order. */
export const STEPS = ['simulate', 'sign', 'sent', 'confirmed'] as const
export type Step = (typeof STEPS)[number]

let current: Step | null = null
const listeners = new Set<() => void>()

export function setStep(step: Step | null) {
  if (current === step) return
  current = step
  listeners.forEach((l) => l())
}

export const useStep = (): Step | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
