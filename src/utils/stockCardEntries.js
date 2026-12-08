function dateToISO(value = '') {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const match = String(value).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  return match ? `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}` : ''
}

function isReceipt(entry) {
  return Number(entry.receipt) > 0 || Boolean(entry.reference && Number(entry.issue) === 0)
}

export function reconcileStockCardEntries(item, stockMonth, previousDaily = null, previousDeliveries = null) {
  const existing = item.stockCardEntries || []
  const existingIssues = existing.filter((entry) => Number(entry.issue) > 0)
  const deliveries = (item.deliveries || [])
    .filter((delivery) => (delivery.qty !== '' && delivery.qty != null) || String(delivery.vendor || '').trim())
    .map((delivery) => ({ ...delivery, date: dateToISO(delivery.date), qty: Number(delivery.qty) || 0, vendor: String(delivery.vendor || '').trim() }))

  const [year, month] = stockMonth.split('-').map(Number)
  const dailyValues = Object.entries(item.daily || {}).reduce((result, [day, value]) => {
    const quantity = Number(value) || 0
    if (Number(day) >= 1 && Number(day) <= 31 && quantity > 0) result[Number(day)] = quantity
    return result
  }, {})
  const dailyDate = (day) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const issueSums = existingIssues.reduce((result, entry) => {
    const date = dateToISO(entry.date)
    result[date] = (result[date] || 0) + (Number(entry.issue) || 0)
    return result
  }, {})
  const changedDays = previousDaily === null
    ? null
    : new Set([...Object.keys(previousDaily || {}), ...Object.keys(item.daily || {})]
      .map(Number)
      .filter((day) => (Number(previousDaily?.[day]) || 0) !== (Number(item.daily?.[day]) || 0)))
  const deliveryKey = (delivery) => [
    dateToISO(delivery.date),
    Number(delivery.qty) || 0,
    String(delivery.vendor || '').trim(),
  ].join('|')
  const deliveriesChanged = previousDeliveries === null
    ? null
    : JSON.stringify(deliveries.map(deliveryKey).sort()) !== JSON.stringify(
      previousDeliveries
        .filter((delivery) => (delivery.qty !== '' && delivery.qty != null) || String(delivery.vendor || '').trim())
        .map(deliveryKey)
        .sort(),
    )
  const validIssueDates = new Set(existingIssues
    .filter((entry) => {
      const date = dateToISO(entry.date)
      const day = Number(date.slice(8, 10))
      return changedDays === null || !changedDays.has(day) || issueSums[date] === (dailyValues[day] || 0)
    })
    .map((entry) => dateToISO(entry.date)))
  if (changedDays === null) {
    Object.entries(dailyValues)
      .filter(([day, quantity]) => issueSums[dailyDate(day)] === quantity)
      .forEach(([day]) => validIssueDates.add(dailyDate(day)))
  }
  const matchedDeliveries = new Set()
  const preservedEntries = []

  for (const entry of existing) {
    if (isReceipt(entry)) {
      if (deliveriesChanged === false) {
        preservedEntries.push(entry)
        continue
      }
      const savedDate = dateToISO(entry.date)
      const savedSupplier = String(entry.party || '').trim()
      let index = deliveries.findIndex((delivery, rowIndex) => !matchedDeliveries.has(rowIndex) && delivery.date === savedDate && delivery.qty === (Number(entry.receipt) || 0) && delivery.vendor === savedSupplier)
      if (index < 0 && savedSupplier) index = deliveries.findIndex((delivery, rowIndex) => !matchedDeliveries.has(rowIndex) && delivery.date === savedDate && delivery.vendor === savedSupplier)
      // Legacy stock-card rows stored the supplier in Reference; match those once, then separate the fields.
      if (index < 0) index = deliveries.findIndex((delivery, rowIndex) => !matchedDeliveries.has(rowIndex) && delivery.date === savedDate && delivery.qty === (Number(entry.receipt) || 0) && delivery.vendor === String(entry.reference || '').trim())
      if (index < 0) index = deliveries.findIndex((delivery, rowIndex) => !matchedDeliveries.has(rowIndex) && delivery.date === savedDate && delivery.vendor === String(entry.reference || '').trim())
      if (index < 0) index = deliveries.findIndex((delivery, rowIndex) => !matchedDeliveries.has(rowIndex) && delivery.date === savedDate)
      if (index >= 0) {
        matchedDeliveries.add(index)
        const delivery = deliveries[index]
        preservedEntries.push({
          ...entry,
          date: delivery.date,
          reference: savedSupplier ? entry.reference : "",
          party: delivery.vendor,
          receipt: delivery.qty,
          issue: 0,
          createdAt: delivery.createdAt || entry.createdAt,
        })
      }
      continue
    }
    if (Number(entry.issue) > 0) {
      if (validIssueDates.has(dateToISO(entry.date))) preservedEntries.push({ ...entry, date: dateToISO(entry.date) })
      continue
    }
    preservedEntries.push(entry)
  }

  const newReceipts = deliveriesChanged === false
    ? []
    : deliveries.filter((_, index) => !matchedDeliveries.has(index)).map((delivery) => ({ date: delivery.date, reference: '', party: delivery.vendor, receipt: delivery.qty, issue: 0, office: '', days: '', createdAt: delivery.createdAt }))
  const newIssues = Object.entries(dailyValues).flatMap(([day, quantity]) => {
    const date = dailyDate(day)
    if (validIssueDates.has(date)) return []
    return [{ date, reference: '', receipt: 0, issue: quantity, office: '', days: '' }]
  })

  return [...preservedEntries, ...newReceipts, ...newIssues]
    .filter((entry) => entry.date || entry.reference || entry.office || entry.days || Number(entry.receipt) || Number(entry.issue))
}

export function timestampChangedDailyIssues(entries, previousDaily, nextDaily, stockMonth) {
  const days = new Set([...Object.keys(previousDaily || {}), ...Object.keys(nextDaily || {})]);
  const changedDays = new Set([...days].filter((day) =>
    (Number(previousDaily?.[day]) || 0) !== (Number(nextDaily?.[day]) || 0),
  ).map((day) => Number(day)));
  if (!changedDays.size) return entries;

  const createdAt = new Date().toISOString();
  return entries.map((entry) => {
    const day = Number(String(entry.date || "").slice(-2));
    if (
      Number(entry.issue) > 0 &&
      String(entry.date || "").startsWith(`${stockMonth}-`) &&
      changedDays.has(day)
    ) return { ...entry, createdAt };
    return entry;
  });
}
