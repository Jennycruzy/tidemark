import { useApp } from './context'
import { Notice } from './ui'

/** Tells the person plainly when World is not available to them. Deposit and withdraw keep working. */
export function EligibilityNotice() {
  const { eligible } = useApp()
  if (eligible === true) return null
  return (
    <Notice title={eligible === false ? 'World is not available in your country' : 'We could not check whether World is available to you'}>
      {eligible === false
        ? 'World’s prediction markets are not offered in the United States and some other places, so buying a position is switched off here. You can still deposit, earn and withdraw.'
        : 'Buying a position is switched off until the check works. You can still deposit, earn and withdraw.'}
    </Notice>
  )
}
