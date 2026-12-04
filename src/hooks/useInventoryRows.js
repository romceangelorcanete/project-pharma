import { useCallback, useState } from 'react'

const basePeriod = '2026-11'

function clearLegacySampleInventory() {
  if (typeof window === 'undefined') return
  try {
    const oldKeys = []
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (key?.startsWith('pharma-sample-inventory:') || key === 'pharma-sample-stock-movements') {
        oldKeys.push(key)
      }
    }
    oldKeys.forEach((key) => window.localStorage.removeItem(key))
    window.localStorage.removeItem('pharma-database-transition-cleanup-v1')
  } catch {
    // Inventory still loads directly from MySQL if browser storage is unavailable.
  }
}

clearLegacySampleInventory()

export function isCarryForwardPeriod(period) {
  return period > basePeriod
}

export default function useInventoryRows(section, period = basePeriod) {
  const [rowState, setRowState] = useState({ section, period, rows: [] })
  const sourceMatches = rowState.section === section && rowState.period === period
  if (!sourceMatches) setRowState({ section, period, rows: [] })
  const rows = sourceMatches ? rowState.rows : []

  const setRows = useCallback((nextRows) => {
    setRowState((current) => ({
      section,
      period,
      rows: typeof nextRows === 'function' ? nextRows(current.section === section && current.period === period ? current.rows : []) : nextRows,
    }))
  }, [section, period])

  return [rows, setRows]
}
