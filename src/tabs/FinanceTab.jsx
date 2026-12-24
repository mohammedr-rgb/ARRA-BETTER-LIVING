import { useEffect } from 'react'
import { FinanceWorkspace } from '../components/FinanceWorkspace'

export default function FinanceTab({ onOpenPO, globalPlatform = 'All', refreshKey = 0 }) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has('subtab')) {
      params.delete('subtab')
      const qs = params.toString()
      window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`)
    }
  }, [])

  return (
    <FinanceWorkspace
      globalPlatform={globalPlatform}
      onOpenPO={onOpenPO}
      refreshKey={refreshKey}
    />
  )
}
