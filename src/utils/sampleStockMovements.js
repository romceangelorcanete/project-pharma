import { reconcileStockCardEntries } from './stockCardEntries.js'

export const sampleStockMovementsKey = 'pharma-sample-stock-movements'
export const sampleStockMovementsEvent = 'pharma-sample-stock-movements-change'

export function readSampleStockMovements() {
  if (typeof window === 'undefined') return []
  try {
    const saved = JSON.parse(window.localStorage.getItem(sampleStockMovementsKey) || '[]')
    return Array.isArray(saved) ? saved : []
  } catch { return [] }
}

export function buildStockCardMovements(section, rows, period) {
  return rows.flatMap((item) => reconcileStockCardEntries(item, period)
    .flatMap((entry) => {
      const date = String(entry.date || '')
      if (!date.startsWith(`${period}-`)) return []
      const common = { section, itemNo: item.no, itemName: item.name, date, createdAt: entry.createdAt || '', remarks: 'Stock Card entry' }
      const result = []
      const receipt = Number(entry.receipt) || 0
      const issue = Number(entry.issue) || 0
      if (receipt > 0) result.push({
        ...common,
        id: `stock-card-${section}-${item.no}-${date}-in-${receipt}-${entry.reference || ''}`,
        type: 'in', quantity: receipt,
        party: String(entry.reference || 'Supplier not specified').trim(), reference: '',
      })
      if (issue > 0) result.push({
        ...common,
        id: `stock-card-${section}-${item.no}-${date}-out-${issue}-${entry.office || ''}-${entry.reference || ''}`,
        type: 'out', quantity: issue,
        party: String(entry.office || 'Office not specified').trim(), reference: String(entry.reference || '').trim(),
      })
      return result
    }))
}

function movementIdentity(movement) {
  return [movement.section, movement.itemNo, movement.date, movement.type, movement.quantity, movement.party, movement.type === 'out' ? movement.reference : '']
    .map((value) => String(value ?? '').trim().toLocaleLowerCase())
    .join('|')
}

export function synchronizeSampleStockMovements(cardMovements, period) {
  const saved = readSampleStockMovements()
  const cardCounts = new Map()
  cardMovements.forEach((movement) => {
    const identity = movementIdentity(movement)
    cardCounts.set(identity, (cardCounts.get(identity) || 0) + 1)
  })

  const retainedCounts = new Map()
  const retained = saved.filter((movement) => {
    if (!movement.date?.startsWith(`${period}-`)) return true
    const identity = movementIdentity(movement)
    const count = retainedCounts.get(identity) || 0
    if (count >= (cardCounts.get(identity) || 0)) return false
    retainedCounts.set(identity, count + 1)
    return true
  })

  const missingCounts = new Map([...cardCounts].map(([identity, count]) => [identity, count - (retainedCounts.get(identity) || 0)]))
  const missing = cardMovements.filter((movement) => {
    const identity = movementIdentity(movement)
    const count = missingCounts.get(identity) || 0
    if (count <= 0) return false
    missingCounts.set(identity, count - 1)
    return true
  })
  if (!missing.length && retained.length === saved.length) return saved

  const next = [...missing, ...retained]
  try { window.localStorage.setItem(sampleStockMovementsKey, JSON.stringify(next)) } catch { /* Keep the current view usable if storage is full. */ }
  window.dispatchEvent(new CustomEvent(sampleStockMovementsEvent))
  return next
}
