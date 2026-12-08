import { useEffect, useState } from 'react'

type Theme = 'light' | 'dark'
const KEY = 'tidemark-theme'
const systemDark = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches

/** Follows the system setting until the person chooses; the choice is remembered. */
export function ThemeToggle() {
  const [chosen, setChosen] = useState<Theme | null>(() => {
    try {
      const t = localStorage.getItem(KEY)
      return t === 'light' || t === 'dark' ? t : null
    } catch {
      return null
    }
  })
  const [sys, setSys] = useState(systemDark)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => setSys(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const effective: Theme = chosen ?? (sys ? 'dark' : 'light')
  useEffect(() => {
    if (chosen) document.documentElement.dataset.theme = chosen
    else delete document.documentElement.dataset.theme
  }, [chosen])
  const next: Theme = effective === 'dark' ? 'light' : 'dark'
  return (
    <button
      className="theme-toggle"
      aria-label={`Switch to the ${next} theme`}
      title={`Switch to the ${next} theme`}
      onClick={() => {
        setChosen(next)
        try {
          localStorage.setItem(KEY, next)
        } catch {
          // the choice lasts for this visit only
        }
      }}
    >
      <span className="theme-track" aria-hidden="true"><i /></span>
      {effective === 'dark' ? 'Dark' : 'Light'}
    </button>
  )
}
