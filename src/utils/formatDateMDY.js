export default function formatDateMDY(value = '') {
  const input = String(value ?? '').trim()
  if (!input) return ''

  const isoDate = input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (isoDate) return `${isoDate[2].padStart(2, '0')}/${isoDate[3].padStart(2, '0')}/${isoDate[1]}`

  const slashDate = input.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (slashDate) return `${slashDate[1].padStart(2, '0')}/${slashDate[2].padStart(2, '0')}/${slashDate[3]}`

  return input
}
