import formatDateMDY from './formatDateMDY.js'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const encoder = new TextEncoder()
let templateEntriesPromise
const templateTextPromises = new Map()

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function formatRpcPosition(value) {
  return String(value ?? '')
    .toLocaleLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toLocaleUpperCase())
    .replace(/\bOic\b/g, 'OIC')
    .replace(/\b(?:i{1,3}|iv|v|vi{0,3}|ix|x)\b/gi, (numeral) => numeral.toLocaleUpperCase())
}

function findEndOfCentralDirectory(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset
  }
  throw new Error('Invalid Excel workbook archive.')
}

function readZipEntries(buffer) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const endOffset = findEndOfCentralDirectory(bytes)
  const totalEntries = view.getUint16(endOffset + 10, true)
  const centralOffset = view.getUint32(endOffset + 16, true)
  const decoder = new TextDecoder()
  const entries = []
  let cursor = centralOffset

  for (let index = 0; index < totalEntries; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Invalid Excel workbook directory.')
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const crc = view.getUint32(cursor + 16, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength

    entries.push({
      name,
      flags,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      compressedData: bytes.slice(dataOffset, dataOffset + compressedSize),
    })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

async function getTemplateEntries() {
  if (!templateEntriesPromise) {
    templateEntriesPromise = fetch('/templates/E-STOCK%20NOVEMBER%202026.xlsx')
      .then((response) => {
        if (!response.ok) throw new Error('Hindi ma-load ang E-STOCK NOVEMBER 2026.xlsx template.')
        return response.arrayBuffer()
      })
      .then(readZipEntries)
      .catch((error) => {
        templateEntriesPromise = undefined
        throw error
      })
  }
  return (await templateEntriesPromise).map((entry) => ({ ...entry }))
}

async function getTemplateText(entry) {
  if (!templateTextPromises.has(entry.name)) {
    const textPromise = transformBytes(entry.compressedData, 'deflate-raw', DecompressionStream)
      .then((bytes) => new TextDecoder().decode(bytes))
      .catch((error) => {
        templateTextPromises.delete(entry.name)
        throw error
      })
    templateTextPromises.set(entry.name, textPromise)
  }
  return templateTextPromises.get(entry.name)
}

export async function preloadEstockTemplate() {
  const entries = await getTemplateEntries()
  const requiredFiles = new Set([
    '[Content_Types].xml',
    'xl/_rels/workbook.xml.rels',
    'xl/workbook.xml',
    ...Array.from({ length: 7 }, (_, index) => `xl/worksheets/sheet${index + 1}.xml`),
  ])
  await Promise.all(entries.filter((entry) => requiredFiles.has(entry.name)).map(getTemplateText))
}

async function transformBytes(bytes, format, Constructor) {
  if (typeof Constructor !== 'function') throw new Error('This browser does not support Excel workbook editing.')
  const stream = new Blob([bytes]).stream().pipeThrough(new Constructor(format))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function xmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character])
}

function deliveryDates(deliveries = []) {
  return deliveries.map((delivery) => formatDateMDY(delivery.date)).filter(Boolean).join('\n')
}

function deliveryQuantities(deliveries = [], separator = ' ') {
  return deliveries
    .map((delivery) => [delivery.qty, delivery.vendor].filter((part) => part !== '' && part != null).join(separator))
    .filter(Boolean)
    .join('\n')
}

function cellXml(reference, value, style) {
  const styleAttribute = style ? ` s="${style}"` : ''
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${reference}"${styleAttribute}><v>${value}</v></c>`
  return `<c r="${reference}"${styleAttribute} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`
}

function setCell(xml, reference, value) {
  const escapedReference = reference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const cellPattern = new RegExp(`<c\\b(?=[^>]*\\br="${escapedReference}")[^>]*?(?:\\/>|>[\\s\\S]*?<\\/c>)`)
  const existing = xml.match(cellPattern)
  if (existing) {
    // Keep formulas from the supplied workbook (ending balance, monthly totals,
    // and weekly consumption) so Excel can recalculate them after opening.
    if (/<f(?:\s|\/|>)/.test(existing[0])) return xml
    const style = existing[0].match(/\bs="(\d+)"/)?.[1]
    return xml.replace(cellPattern, cellXml(reference, value, style))
  }
  const rowNumber = Number(reference.match(/\d+$/)?.[0])
  const rowPattern = new RegExp(`<row\\b(?=[^>]*\\br="${rowNumber}")[^>]*>[\\s\\S]*?<\\/row>`)
  const row = xml.match(rowPattern)
  if (!row) return xml
  const cell = cellXml(reference, value)
  return xml.replace(rowPattern, row[0].replace('</row>', `${cell}</row>`))
}

function applyCellUpdates(xml, updates, replaceFormulas = false) {
  const pending = new Map(updates)
  xml = xml.replace(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g, (existing) => {
    const reference = existing.match(/\br="([A-Z]+\d+)"/)?.[1]
    if (!reference || !pending.has(reference)) return existing
    const value = pending.get(reference)
    pending.delete(reference)
    if (!replaceFormulas && /<f(?:\s|\/|>)/.test(existing)) return existing
    const style = existing.match(/\bs="(\d+)"/)?.[1]
    if (value === '' || value === null || value === undefined) return `<c r="${reference}"${style ? ` s="${style}"` : ''}/>`
    return cellXml(reference, value, style)
  })

  const missingByRow = new Map()
  for (const [reference, value] of pending) {
    if (value === null || value === undefined) continue
    const rowNumber = Number(reference.match(/\d+$/)?.[0])
    if (!missingByRow.has(rowNumber)) missingByRow.set(rowNumber, [])
    missingByRow.get(rowNumber).push([reference, value])
  }
  if (missingByRow.size) {
    xml = xml.replace(/<row\b[^>]*>[\s\S]*?<\/row>/g, (rowXml) => {
      const rowNumber = Number(rowXml.match(/\br="(\d+)"/)?.[1])
      const cells = missingByRow.get(rowNumber)
      if (!cells) return rowXml
      cells.sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true }))
      return rowXml.replace('</row>', `${cells.map(([reference, value]) => cellXml(reference, value)).join('')}</row>`)
    })
  }
  return xml
}

function clearSharedFormulaGroups(xml) {
  const sharedIndexes = new Set()
  const cellPattern = /<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g
  for (const match of xml.matchAll(cellPattern)) {
    const sharedIndex = match[0].match(/<f\b[^>]*\bt="shared"[^>]*\bsi="(\d+)"/)?.[1]
    if (sharedIndex) sharedIndexes.add(sharedIndex)
  }
  if (!sharedIndexes.size) return xml

  return xml.replace(cellPattern, (cell) => {
    const sharedIndex = cell.match(/<f\b[^>]*\bt="shared"[^>]*\bsi="(\d+)"/)?.[1]
    if (!sharedIndex || !sharedIndexes.has(sharedIndex)) return cell
    const reference = cell.match(/\br="([A-Z]+\d+)"/)?.[1]
    if (!reference) return cell
    const style = cell.match(/\bs="(\d+)"/)?.[1]
    return `<c r="${reference}"${style ? ` s="${style}"` : ''}/>`
  })
}

function clearReferenceErrors(xml) {
  const cellPattern = /<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g
  const brokenSharedGroups = new Set()
  for (const match of xml.matchAll(cellPattern)) {
    const cell = match[0]
    if (!/#REF!/.test(cell)) continue
    const formula = cell.match(/<f\b[^>]*>([\s\S]*?)<\/f>/)?.[1]
    // A cached error is safe when the underlying formula itself is valid.
    if (formula && !formula.includes('#REF!')) continue
    const sharedIndex = cell.match(/<f\b[^>]*\bt="shared"[^>]*\bsi="(\d+)"/)?.[1]
    if (sharedIndex) brokenSharedGroups.add(sharedIndex)
  }

  return xml.replace(cellPattern, (cell) => {
    const formulaTag = cell.match(/<f\b[^>]*>[\s\S]*?<\/f>|<f\b[^>]*\/>/)?.[0] || ''
    const sharedIndex = formulaTag.match(/\bt="shared"[^>]*\bsi="(\d+)"/)?.[1]
    const brokenFormula = /#REF!/.test(cell) && (!cell.match(/<f\b[^>]*>([\s\S]*?)<\/f>/)?.[1] || cell.match(/<f\b[^>]*>([\s\S]*?)<\/f>/)[1].includes('#REF!'))
    if (!brokenFormula && (!sharedIndex || !brokenSharedGroups.has(sharedIndex))) return cell
    const reference = cell.match(/\br="([A-Z]+\d+)"/)?.[1]
    if (!reference) return cell
    const style = cell.match(/\bs="(\d+)"/)?.[1]
    return `<c r="${reference}"${style ? ` s="${style}"` : ''}/>`
  })
}

const inventoryReportGroups = (regularRows, donationRows, mhmapRows) => [
  { startRow: 4, endRow: 1060, rows: regularRows },
  { startRow: 1063, endRow: 2119, rows: donationRows },
  { startRow: 2122, endRow: 3178, rows: mhmapRows },
]

function inventoryReportCellValues(item, rowNumber) {
  const ending = Number(item.ending ?? item.beginning ?? 0)
  const status = ending <= 0 ? 'OUT OF STOCK' : ending < 100 ? 'CRITICAL STOCK' : 'IN STOCK'
  const values = {
    A: item.no ?? '',
    B: item.name || '',
    C: item.expiry || '',
    D: item.lot || '',
    E: deliveryDates(item.deliveries),
    F: deliveryQuantities(item.deliveries),
    G: Number(item.beginning) || 0,
    H: ending,
    I: Number(item.monthly) || 0,
    O: status,
    P: item.remarks || '',
  }
  for (let index = 0; index < 5; index += 1) values[excelColumn(index + 10)] = Number(item.weekly?.[index]) || 0
  return Object.entries(values).map(([column, value]) => [`${column}${rowNumber}`, value])
}

const inventoryHelperColumns = ['BA', 'BB', 'BC', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI']

function deliveryQuantityTotal(deliveries = []) {
  return deliveries.reduce((total, delivery) => {
    const quantity = Number(String(delivery.qty ?? '').replace(/,/g, '').match(/^-?\d+(?:\.\d+)?/)?.[0])
    return total + (Number.isFinite(quantity) ? quantity : 0)
  }, 0)
}

function inventoryHelperCellValues(item, rowNumber) {
  const values = [
    Number(item.beginning) || 0,
    Number(item.ending ?? item.beginning) || 0,
    Number(item.monthly) || 0,
    ...Array.from({ length: 5 }, (_, index) => Number(item.weekly?.[index]) || 0),
    deliveryQuantityTotal(item.deliveries),
  ]
  return inventoryHelperColumns.map((column, index) => [`${column}${rowNumber}`, values[index]])
}

function hideInventoryHelperColumns(xml) {
  const hiddenColumns = '<col min="53" max="61" width="0" hidden="1" customWidth="1"/>'
  if (/<cols\b[^>]*>[\s\S]*?<\/cols>/.test(xml)) {
    xml = xml.replace(/<cols\b[^>]*>[\s\S]*?<\/cols>/, (columns) => `${columns.replace('</cols>', '')}${hiddenColumns}</cols>`)
  } else {
    xml = xml.replace('<sheetData>', `<cols>${hiddenColumns}</cols><sheetData>`)
  }
  return xml.replace(/(<dimension\b[^>]*\bref="[A-Z]+\d+:)[A-Z]+(\d+"[^>]*\/>)/, '$1BI$2')
}

function hideOutOfMonthDayColumns(xml, firstDayColumn, daysInMonth) {
  const hiddenStart = firstDayColumn + daysInMonth
  const hiddenEnd = firstDayColumn + 30
  if (hiddenStart > hiddenEnd) return xml
  return xml.replace(/<cols\b[^>]*>[\s\S]*?<\/cols>/, (colsXml) => {
    const parts = []
    colsXml.replace(/<col\b[^>]*\/>/g, (columnXml) => {
      const min = Number(columnXml.match(/\bmin="(\d+)"/)?.[1])
      const max = Number(columnXml.match(/\bmax="(\d+)"/)?.[1])
      if (!min || !max || max < hiddenStart || min > hiddenEnd) {
        parts.push(columnXml)
        return columnXml
      }
      const attributes = columnXml.match(/^<col\b([^>]*)\/>$/)?.[1] || ''
      const segment = (start, end, hidden = false) => {
        if (start > end) return
        let next = attributes
          .replace(/\s+min="\d+"/, '')
          .replace(/\s+max="\d+"/, '')
          .replace(/\s+hidden="[^"]*"/, '')
          .replace(/\s+width="[^"]*"/, '')
          .replace(/\s+customWidth="[^"]*"/, '')
        next += ` min="${start}" max="${end}"`
        if (hidden) next += ' width="0" hidden="1" customWidth="1"'
        else {
          const width = attributes.match(/\s+width="[^"]*"/)?.[0] || ''
          const customWidth = attributes.match(/\s+customWidth="[^"]*"/)?.[0] || ''
          next += `${width}${customWidth}`
        }
        parts.push(`<col${next}/>`)
      }
      segment(min, Math.min(max, hiddenStart - 1))
      segment(Math.max(min, hiddenStart), Math.min(max, hiddenEnd), true)
      segment(Math.max(min, hiddenEnd + 1), max)
      return columnXml
    })
    return `<cols>${parts.join('')}</cols>`
  })
}

function widenQuantityDayColumns(xml, rows, firstDayColumn, daysInMonth) {
  const requiredWidths = new Map()
  for (let day = 1; day <= daysInMonth; day += 1) {
    const largestValue = Math.max(
      0,
      ...rows.map((item) => Math.abs(Number(item.daily?.[day]) || 0)),
    )
    const digitCount = String(Math.trunc(largestValue)).length
    if (digitCount > 3) requiredWidths.set(firstDayColumn + day - 1, digitCount + 3)
  }
  if (!requiredWidths.size) return xml

  return xml.replace(/<cols\b[^>]*>[\s\S]*?<\/cols>/, (colsXml) => {
    const parts = []
    colsXml.replace(/<col\b[^>]*\/>/g, (columnXml) => {
      const min = Number(columnXml.match(/\bmin="(\d+)"/)?.[1])
      const max = Number(columnXml.match(/\bmax="(\d+)"/)?.[1])
      if (!min || !max) {
        parts.push(columnXml)
        return columnXml
      }
      const affectedColumns = [...requiredWidths.keys()].filter((column) => column >= min && column <= max)
      if (!affectedColumns.length) {
        parts.push(columnXml)
        return columnXml
      }

      const attributes = columnXml.match(/^<col\b([^>]*)\/>$/)?.[1] || ''
      const segment = (start, end, width) => {
        if (start > end) return
        let next = attributes
          .replace(/\s+min="\d+"/, '')
          .replace(/\s+max="\d+"/, '')
          .replace(/\s+width="[^"]*"/, '')
          .replace(/\s+customWidth="[^"]*"/, '')
        next += ` min="${start}" max="${end}"`
        if (width) next += ` width="${width}" customWidth="1"`
        else {
          next += attributes.match(/\s+width="[^"]*"/)?.[0] || ''
          next += attributes.match(/\s+customWidth="[^"]*"/)?.[0] || ''
        }
        parts.push(`<col${next}/>`)
      }

      let cursor = min
      for (const column of affectedColumns.sort((a, b) => a - b)) {
        segment(cursor, column - 1)
        const currentWidth = Number(attributes.match(/\bwidth="([\d.]+)"/)?.[1]) || 0
        segment(column, column, Math.max(currentWidth, requiredWidths.get(column)))
        cursor = column + 1
      }
      segment(cursor, max)
      return columnXml
    })
    return `<cols>${parts.join('')}</cols>`
  })
}

function syncRegularEndingBalanceFormula(xml, rows) {
  const sharedRanges = []
  const cellPattern = /<c\b[^>]*\br="AR\d+"[^>]*>[\s\S]*?<f\b[^>]*>[\s\S]*?<\/f>[\s\S]*?<\/c>/g
  for (const match of xml.matchAll(cellPattern)) {
    const formulaTag = match[0].match(/<f\b([^>]*)>/)
    if (!formulaTag || !/\bt="shared"/.test(formulaTag[1])) continue
    const range = formulaTag[1].match(/\bref="AR(\d+):AR(\d+)"/)
    if (range) sharedRanges.push([Number(range[1]), Number(range[2])])
  }

  const updates = new Map()
  sharedRanges.forEach(([startRow, endRow]) => {
    for (let rowNumber = startRow; rowNumber <= endRow; rowNumber += 1) {
      const item = rows[rowNumber - 3]
      updates.set(`AR${rowNumber}`, {
        formula: `J${rowNumber}+BI${rowNumber}-AS${rowNumber}`,
        value: Number(item?.ending ?? item?.beginning) || 0,
      })
    }
  })
  rows.forEach((item, index) => {
    const rowNumber = index + 3
    updates.set(`AR${rowNumber}`, {
      formula: `J${rowNumber}+BI${rowNumber}-AS${rowNumber}`,
      value: Number(item.ending ?? item.beginning) || 0,
    })
  })
  xml = applyFormulaUpdates(xml, updates)
  const formulaCaches = new Map()
  rows.forEach((item, index) => {
    const rowNumber = index + 3
    formulaCaches.set(`AS${rowNumber}`, Number(item.monthly) || 0)
    for (let week = 0; week < 5; week += 1) {
      formulaCaches.set(`${excelColumn(46 + week)}${rowNumber}`, Number(item.weekly?.[week]) || 0)
    }
  })
  return applyFormulaCaches(xml, formulaCaches)
}

function applyFormulaUpdates(xml, updates) {
  const pending = new Map(updates)
  const cellPattern = /<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g
  xml = xml.replace(cellPattern, (existing) => {
    const reference = existing.match(/\br="([A-Z]+\d+)"/)?.[1]
    if (!reference || !pending.has(reference)) return existing
    const { formula, value } = pending.get(reference)
    pending.delete(reference)
    const style = existing.match(/\bs="(\d+)"/)?.[1]
    return `<c r="${reference}"${style ? ` s="${style}"` : ''}><f>${xmlEscape(formula)}</f><v>${xmlEscape(value)}</v></c>`
  })
  return xml
}

function applyFormulaCaches(xml, updates) {
  const pending = new Map(updates)
  const cellPattern = /<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g
  return xml.replace(cellPattern, (existing) => {
    const reference = existing.match(/\br="([A-Z]+\d+)"/)?.[1]
    if (!reference || !pending.has(reference) || !/<f(?:\s|\/|>)/.test(existing)) return existing
    const value = xmlEscape(pending.get(reference))
    if (/<v>[\s\S]*?<\/v>/.test(existing)) return existing.replace(/<v>[\s\S]*?<\/v>/, `<v>${value}</v>`)
    return existing.replace('</c>', `<v>${value}</v></c>`)
  })
}

function syncInventoryReportFormulas(xml, groups) {
  const sourceMappings = [
    { sheet: 'REGULAR', beginning: 'J', ending: 'BB', monthly: 'BC', weeklyStart: 56 },
    { sheet: 'DONATION', beginning: 'E', ending: 'BB', monthly: 'BC', weeklyStart: 56 },
    { sheet: 'MHMAP', beginning: 'E', ending: 'BB', monthly: 'BC', weeklyStart: 56 },
  ]

  const updates = new Map()
  groups.forEach((group, groupIndex) => {
    const source = sourceMappings[groupIndex]
    for (let reportRow = group.startRow; reportRow <= group.endRow; reportRow += 1) {
      const sourceRow = reportRow - group.startRow + 3
      const item = group.rows[sourceRow - 3]
      const ending = Number(item?.ending ?? item?.beginning) || 0
      const monthly = Number(item?.monthly) || 0
      const weekly = Array.from({ length: 5 }, (_, week) => Number(item?.weekly?.[week]) || 0)
      const reportCells = [
        ['G', `${source.sheet}!${source.beginning}${sourceRow}`, Number(item?.beginning) || 0],
        ['H', `${source.sheet}!${source.ending}${sourceRow}`, ending],
        ['I', `SUM(J${reportRow}:N${reportRow})`, monthly],
      ]
      for (let week = 0; week < 5; week += 1) {
        reportCells.push([excelColumn(10 + week), `${source.sheet}!${excelColumn(source.weeklyStart + week)}${sourceRow}`, weekly[week]])
      }
      reportCells.forEach(([column, formula, value]) => {
        updates.set(`${column}${reportRow}`, { formula, value })
      })
    }
  })
  return applyFormulaUpdates(xml, updates)
}

function hideUnusedReportRows(xml, startRow, endRow, visibleRows) {
  const lastVisibleRow = startRow + visibleRows - 1
  return xml.replace(/<row\b[^>]*>[\s\S]*?<\/row>/g, (rowXml) => {
    const rowNumber = Number(rowXml.match(/\br="(\d+)"/)?.[1])
    if (!Number.isFinite(rowNumber) || rowNumber < startRow || rowNumber > endRow) return rowXml
    const openingTag = rowXml.match(/^<row\b[^>]*>/)?.[0]
    if (!openingTag) return rowXml
    let nextOpeningTag = openingTag.replace(/\s+hidden="[^"]*"/, '')
    if (rowNumber > lastVisibleRow) nextOpeningTag = nextOpeningTag.replace(/>$/, ' hidden="1">')
    return rowXml.replace(openingTag, nextOpeningTag)
  })
}

function adjustInventoryReportRowHeights(xml, group) {
  const lines = (value) => String(value ?? '').split(/\r?\n/).filter((line) => line.trim()).length
  const rowHeights = new Map(group.rows.map((item, index) => {
    const deliveryLines = (item.deliveries || []).reduce((total, delivery) => {
      const dateLines = lines(delivery.date)
      const qtyAndVendorLines = lines([delivery.qty, delivery.vendor].filter((part) => part !== '' && part != null).join('\n'))
      return total + Math.max(dateLines, qtyAndVendorLines)
    }, 0)
    const lineCount = Math.max(1, lines(item.expiry), lines(item.lot), deliveryLines)
    return [group.startRow + index, lineCount * 20 + 4]
  }))

  return xml.replace(/<row\b[^>]*>[\s\S]*?<\/row>/g, (rowXml) => {
    const rowNumber = Number(rowXml.match(/\br="(\d+)"/)?.[1])
    const requiredHeight = rowHeights.get(rowNumber)
    if (!requiredHeight) return rowXml

    const openingTag = rowXml.match(/^<row\b[^>]*>/)?.[0]
    if (!openingTag) return rowXml
    const currentHeight = Number(openingTag.match(/\bht="([\d.]+)"/)?.[1]) || 0
    if (currentHeight >= requiredHeight) return rowXml

    const nextOpeningTag = openingTag
      .replace(/\s+ht="[^"]*"/, '')
      .replace(/\s+customHeight="[^"]*"/, '')
      .replace(/>$/, ` ht="${requiredHeight}" customHeight="1">`)
    return rowXml.replace(openingTag, nextOpeningTag)
  })
}

function widenRpciUnitValueColumn(xml) {
  return xml.replace(/<col\b[^>]*\/>/g, (columnXml) => {
    const min = Number(columnXml.match(/\bmin="(\d+)"/)?.[1])
    const max = Number(columnXml.match(/\bmax="(\d+)"/)?.[1])
    if (min !== 6 || max !== 6) return columnXml
    const width = Number(columnXml.match(/\bwidth="([\d.]+)"/)?.[1]) || 0
    return width >= 20 ? columnXml : columnXml.replace(/\bwidth="[\d.]+"/, 'width="20"')
  })
}

function adjustRpciColumnWidths(xml, rows) {
  const minimumWidths = { C: 32, D: 12, E: 11, F: 15, G: 11, H: 11, I: 10, J: 10, K: 14, L: 16 }
  const maximumWidths = { C: 60, D: 24, E: 18, F: 22, G: 16, H: 16, I: 14, J: 14, K: 18, L: 32 }
  const maxLineLength = (value) => String(value ?? '')
    .split(/\r?\n/)
    .reduce((longest, line) => Math.max(longest, line.length), 0)
  const contentWidths = { ...minimumWidths }
  rows.forEach((item) => {
    const price = Number(String(item?.price ?? '').replace(/[^\d.-]/g, ''))
    const formattedPrice = Number.isFinite(price)
      ? `₱${price.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : ''
    const values = {
      C: item?.name,
      D: item?.stockNumber,
      E: item?.unit,
      F: formattedPrice,
      G: item?.monthly,
      H: item?.monthly,
      K: deliveryDates(item?.deliveries),
      L: deliveryQuantities(item?.deliveries),
    }
    Object.entries(values).forEach(([column, value]) => {
      contentWidths[column] = Math.min(
        maximumWidths[column],
        Math.max(contentWidths[column], maxLineLength(value) + 2),
      )
    })
  })

  return xml.replace(/<col\b[^>]*\/>/g, (columnXml) => {
    const min = Number(columnXml.match(/\bmin="(\d+)"/)?.[1])
    const max = Number(columnXml.match(/\bmax="(\d+)"/)?.[1])
    if (!Number.isFinite(min) || min !== max) return columnXml
    const letter = excelColumn(min)
    const desiredWidth = contentWidths[letter]
    if (!desiredWidth) return columnXml
    const currentWidth = Number(columnXml.match(/\bwidth="([\d.]+)"/)?.[1]) || 0
    if (currentWidth >= desiredWidth) return columnXml
    return columnXml.replace(/\bwidth="[\d.]+"/, `width="${desiredWidth}"`)
  })
}

function rpciCellValues(item) {
  const deliveries = item?.deliveries || []
  const price = Number(String(item?.price ?? '').replace(/[^\d.-]/g, '')) || ''
  const monthlyConsumption = Number(item?.monthly) || 0
  return {
    C: item?.name || '',
    D: item?.stockNumber || '',
    E: item?.unit || '',
    F: price,
    G: item ? monthlyConsumption : '',
    H: item ? monthlyConsumption : '',
    I: '',
    J: '',
    K: deliveryDates(deliveries),
    L: deliveryQuantities(deliveries),
  }
}

const RPCI_SECTION_END_ROW = 1071;
const RPCI_MHMAP_START_ROW = 1076;
const RPCI_MHMAP_END_ROW = 2132;

function prepareDataRows(xml, startRow, endRow, visibleRows) {
  const lastVisibleRow = startRow + visibleRows - 1
  return xml.replace(/<row\b[^>]*>[\s\S]*?<\/row>/g, (rowXml) => {
    const rowNumber = Number(rowXml.match(/\br="(\d+)"/)?.[1])
    if (!Number.isFinite(rowNumber) || rowNumber < startRow || rowNumber > endRow) return rowXml

    let prepared = rowXml.replace(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g, (cell) => {
      if (/<f(?:\s|\/|>)/.test(cell)) return cell
      const reference = cell.match(/\br="([A-Z]+\d+)"/)?.[1]
      if (!reference) return cell
      const style = cell.match(/\bs="(\d+)"/)?.[1]
      return `<c r="${reference}"${style ? ` s="${style}"` : ''}/>`
    })

    const openingTag = prepared.match(/^<row\b[^>]*>/)?.[0]
    if (!openingTag) return prepared
    let nextOpeningTag = openingTag.replace(/\s+hidden="[^"]*"/, '')
    if (rowNumber > lastVisibleRow) nextOpeningTag = nextOpeningTag.replace(/>$/, ' hidden="1">')
    return prepared.replace(openingTag, nextOpeningTag)
  })
}

function lastWorksheetRow(xml) {
  const rowNumbers = [...xml.matchAll(/<row\b[^>]*\br="(\d+)"/g)].map((match) => Number(match[1]))
  return Math.max(0, ...rowNumbers)
}

function excelColumn(index) {
  let label = ''
  for (let value = index; value > 0; value = Math.floor((value - 1) / 26)) label = String.fromCharCode(65 + ((value - 1) % 26)) + label
  return label
}

function regularCellValues(item, rowNumber, daysInMonth = 31) {
  const formatPeso = (value) => {
    if (value == null || String(value).trim() === '') return ''
    const amount = Number(String(value).replace(/[^\d.-]/g, ''))
    return Number.isFinite(amount) ? `₱${amount.toFixed(2)}` : ''
  }
  const values = {
    A: item.no,
    B: item.name,
    C: item.unit,
    D: formatPeso(item.price),
    E: formatPeso(item.dpri),
    F: item.category,
    G: item.other,
    H: item.expiry,
    I: item.lot,
    J: item.beginning,
    K: deliveryDates(item.deliveries),
    L: deliveryQuantities(item.deliveries, '\n'),
  }
  for (let day = 1; day <= 31; day += 1) {
    values[excelColumn(day + 12)] = day <= daysInMonth ? item.daily?.[day] ?? '' : ''
  }
  return Object.entries(values).map(([column, value]) => [`${column}${rowNumber}`, value])
}

function stockCellValues(item, rowNumber, daysInMonth = 31) {
  const values = {
    A: item.no,
    B: item.name,
    C: item.expiry,
    D: item.lot,
    E: item.beginning,
    F: deliveryDates(item.deliveries),
    G: deliveryQuantities(item.deliveries),
    AM: item.ending,
    AN: item.monthly,
  }
  for (let day = 1; day <= 31; day += 1) values[excelColumn(day + 7)] = day <= daysInMonth ? item.daily?.[day] ?? '' : ''
  ;(item.weekly || []).slice(0, 5).forEach((qty, index) => { values[excelColumn(41 + index)] = qty })
  return Object.entries(values).map(([column, value]) => [`${column}${rowNumber}`, value])
}

function monthlyCellValues(item, rowNumber, stockMonth, consumptionYear = 2026) {
  const dpri = Number(String(item.dpri ?? '').replace(/[^\d.-]/g, '')) || 0
  const selectedYear = Number(stockMonth?.split('-')?.[0])
  const hasYearData = selectedYear === consumptionYear
  const consumption = hasYearData ? Number(item.monthly) || 0 : ''
  const values = { A: item.no ?? '', O: dpri || '' }
  const month = Number(stockMonth?.split('-')?.[1])
  const monthlyByMonth = Array.isArray(item.monthlyByMonth) ? item.monthlyByMonth : null
  for (let monthNumber = 1; monthNumber <= 12; monthNumber += 1) {
    const column = excelColumn(monthNumber + 2)
    if (!hasYearData) values[column] = ''
    else if (monthlyByMonth) values[column] = monthlyByMonth[monthNumber - 1] || ''
    else values[column] = monthNumber === month ? consumption : ''
  }
  return Object.entries(values).map(([column, value]) => [`${column}${rowNumber}`, value])
}

async function writeZip(entries) {
  const files = await Promise.all(entries.map(async (entry) => {
    const nameBytes = encoder.encode(entry.name)
    const compressedData = entry.updatedText === undefined
      ? entry.compressedData
      : await transformBytes(encoder.encode(entry.updatedText), 'deflate-raw', CompressionStream)
    const uncompressedData = entry.updatedText === undefined ? null : encoder.encode(entry.updatedText)
    return {
      nameBytes,
      compressedData,
      crc: uncompressedData ? crc32(uncompressedData) : entry.crc,
      uncompressedSize: uncompressedData?.length ?? entry.uncompressedSize,
      method: entry.updatedText === undefined ? entry.method : 8,
    }
  }))

  const chunks = []
  let offset = 0
  const push = (chunk) => { chunks.push(chunk); offset += chunk.length }
  for (const file of files) {
    const local = new Uint8Array(30 + file.nameBytes.length)
    const view = new DataView(local.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 0x0800, true)
    view.setUint16(8, file.method, true)
    view.setUint32(14, file.crc, true)
    view.setUint32(18, file.compressedData.length, true)
    view.setUint32(22, file.uncompressedSize, true)
    view.setUint16(26, file.nameBytes.length, true)
    local.set(file.nameBytes, 30)
    file.localOffset = offset
    push(local)
    push(file.compressedData)
  }

  const centralOffset = offset
  for (const file of files) {
    const central = new Uint8Array(46 + file.nameBytes.length)
    const view = new DataView(central.buffer)
    view.setUint32(0, 0x02014b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 20, true)
    view.setUint16(8, 0x0800, true)
    view.setUint16(10, file.method, true)
    view.setUint32(16, file.crc, true)
    view.setUint32(20, file.compressedData.length, true)
    view.setUint32(24, file.uncompressedSize, true)
    view.setUint16(28, file.nameBytes.length, true)
    view.setUint32(42, file.localOffset, true)
    central.set(file.nameBytes, 46)
    push(central)
  }

  const end = new Uint8Array(22)
  const view = new DataView(end.buffer)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, files.length, true)
  view.setUint16(10, files.length, true)
  view.setUint32(12, offset - centralOffset, true)
  view.setUint32(16, centralOffset, true)
  push(end)
  return new Blob(chunks, { type: XLSX_MIME })
}

export async function createEstockWorkbook({ regularRows = [], donationRows = [], mhmapRows = [], monthlyConsumptionRows, preparedBy = '', preparedByPosition = '', stockMonth = '2026-11', consumptionYear = 2026 } = {}) {
  const [stockYear, stockMonthNumber] = stockMonth.split('-').map(Number)
  const daysInMonth = new Date(stockYear, stockMonthNumber, 0).getDate()
  const entries = await getTemplateEntries()
  const calcChainIndex = entries.findIndex((candidate) => candidate.name === 'xl/calcChain.xml')
  if (calcChainIndex >= 0) entries.splice(calcChainIndex, 1)

  for (const [name, removePattern] of [
    ['xl/_rels/workbook.xml.rels', /<Relationship\b(?=[^>]*(?:Target="calcChain\.xml"|Type="[^"]*\/calcChain"))[^>]*\/>/g],
    ['[Content_Types].xml', /<Override\b(?=[^>]*PartName="\/xl\/calcChain\.xml")[^>]*\/>/g],
  ]) {
    const entry = entries.find((candidate) => candidate.name === name)
    if (!entry) continue
    entry.updatedText = (await getTemplateText(entry)).replace(removePattern, '')
  }

  const workbookEntry = entries.find((candidate) => candidate.name === 'xl/workbook.xml')
  if (workbookEntry) {
    let workbookXml = await getTemplateText(workbookEntry)
    const calcProperties = '<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>'
    if (/<calcPr\b[^>]*(?:\/>|>[\s\S]*?<\/calcPr>)/.test(workbookXml)) {
      workbookXml = workbookXml.replace(/<calcPr\b[^>]*(?:\/>|>[\s\S]*?<\/calcPr>)/, calcProperties)
    } else {
      workbookXml = workbookXml.replace('</workbook>', `${calcProperties}</workbook>`)
    }
    workbookEntry.updatedText = workbookXml
  }
  const sheets = [
    { file: 'xl/worksheets/sheet1.xml', rows: regularRows, map: (item, row) => regularCellValues(item, row, daysInMonth), monthTitleCell: 'M1', dayHeaderStartColumn: 13, weeklyHeaderStartColumn: 46, dataStartRow: 3, inventoryHelperRows: regularRows, regularEndingRows: regularRows, replaceGroupFormulas: true },
    { file: 'xl/worksheets/sheet2.xml', rows: donationRows, map: (item, row) => stockCellValues(item, row, daysInMonth), monthTitleCell: 'H1', dayHeaderStartColumn: 8, weeklyHeaderStartColumn: 41, dataStartRow: 3, inventoryHelperRows: donationRows, clearSharedFormulas: true, replaceGroupFormulas: true },
    { file: 'xl/worksheets/sheet3.xml', rows: mhmapRows, map: (item, row) => stockCellValues(item, row, daysInMonth), monthTitleCell: 'H1', dayHeaderStartColumn: 8, weeklyHeaderStartColumn: 41, dataStartRow: 3, inventoryHelperRows: mhmapRows, clearSharedFormulas: true, replaceGroupFormulas: true },
    {
      file: 'xl/worksheets/sheet5.xml',
      clearSharedFormulas: true,
      reportGroups: inventoryReportGroups(regularRows, donationRows, mhmapRows),
      reportWeekHeaderRows: [3, 1062, 2121],
      clearReferenceErrors: true,
      reportTitleCell: 'A1',
      preparedByCell: 'B3182',
      preparedByPositionCell: 'B3183',
      uppercasePreparedBy: true,
      sectionTitles: [{ cell: 'A1061', value: 'DONATION' }],
    },
    {
      file: 'xl/worksheets/sheet6.xml',
      rpciGroups: [{ startRow: 15, endRow: RPCI_SECTION_END_ROW, rows: regularRows }],
      rpciAsOfCell: 'B6',
      preparedByCell: 'C1076',
      preparedByPositionCell: 'C1077',
      notedByCell: 'G1076',
      notedByPositionCell: 'G1077',
      notedBy: 'Jeremie V. Villanueva-San Juan, RPh',
      notedByPosition: 'Pharmacist III',
      rpcIPositionTitleCase: true,
    },
    {
      file: 'xl/worksheets/sheet7.xml',
      rpciGroups: [
        { startRow: 15, endRow: RPCI_SECTION_END_ROW, rows: donationRows },
        { startRow: RPCI_MHMAP_START_ROW, endRow: RPCI_MHMAP_END_ROW, rows: mhmapRows },
      ],
      rpciAsOfCell: 'B6',
      preparedByCell: 'C2137',
      preparedByPositionCell: 'C2138',
      notedByCell: 'G2137',
      notedByPositionCell: 'G2138',
      notedBy: 'Jeremie V. Villanueva-San Juan, RPh',
      notedByPosition: 'Pharmacist III',
      rpcIPositionTitleCase: true,
    },
    {
      file: 'xl/worksheets/sheet4.xml',
      replaceGroupFormulas: true,
      groups: [
        { rows: monthlyConsumptionRows?.regular || regularRows, startRow: 4, endRow: 1060, monthlyConsumption: true },
        { rows: monthlyConsumptionRows?.donation || donationRows, startRow: 1063, endRow: 2119, monthlyConsumption: true },
        { rows: monthlyConsumptionRows?.mhmap || mhmapRows, startRow: 2122, endRow: 3178, monthlyConsumption: true },
      ],
      map: (item, row) => monthlyCellValues(item, row, stockMonth),
    },
  ]
  for (const sheet of sheets) {
    const entry = entries.find((candidate) => candidate.name === sheet.file)
    if (!entry) throw new Error(`Walang worksheet sa template: ${sheet.file}`)
    let xml = await getTemplateText(entry)
    if (sheet.file === 'xl/worksheets/sheet4.xml') {
      // Monthly values replace template formulas, so remove the shared groups
      // first and rebuild the total and average formulas for the exported rows.
      xml = clearSharedFormulaGroups(xml)
    }
    if (sheet.dataStartRow) {
      xml = prepareDataRows(xml, sheet.dataStartRow, lastWorksheetRow(xml), sheet.rows.length)
      xml = adjustInventoryReportRowHeights(xml, { rows: sheet.rows, startRow: sheet.dataStartRow })
    }
    if (sheet.groups) {
      sheet.groups.forEach((group) => {
        xml = prepareDataRows(xml, group.startRow, group.endRow, group.rows.length)
      })
    }
    if (sheet.reportGroups) {
      sheet.reportGroups.forEach((group) => {
        xml = hideUnusedReportRows(xml, group.startRow, group.endRow, group.rows.length)
        xml = adjustInventoryReportRowHeights(xml, group)
      })
    }
    if (sheet.clearReferenceErrors) xml = clearReferenceErrors(xml)
    if (sheet.clearSharedFormulas) xml = clearSharedFormulaGroups(xml)
    if (sheet.rpciGroups) {
      const updates = new Map()
      for (const group of sheet.rpciGroups) {
        xml = hideUnusedReportRows(xml, group.startRow, group.endRow, group.rows.length)
        // RPCI remarks can contain several delivery dates and quantities.
        // Grow the whole worksheet row so every line stays inside its bordered cells.
        xml = adjustInventoryReportRowHeights(xml, group)
        for (let row = group.startRow; row <= group.endRow; row += 1) {
          const item = group.rows[row - group.startRow]
          const values = rpciCellValues(item)
          Object.entries(values).forEach(([column, value]) => {
            updates.set(`${column}${row}`, value)
          })
        }
      }
      xml = widenRpciUnitValueColumn(xml)
      xml = applyCellUpdates(xml, updates, true)
    }
    if (sheet.monthTitleCell) {
      const monthLabel = new Date(stockYear, stockMonthNumber - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }).toUpperCase()
      xml = setCell(xml, sheet.monthTitleCell, `*${monthLabel}`)
      if (sheet.dayHeaderStartColumn) {
        for (let day = 1; day <= 31; day += 1) {
          xml = setCell(xml, `${excelColumn(sheet.dayHeaderStartColumn + day - 1)}2`, day <= daysInMonth ? day : '')
        }
        xml = hideOutOfMonthDayColumns(xml, sheet.dayHeaderStartColumn, daysInMonth)
      }
      if (sheet.weeklyHeaderStartColumn) {
        ;['1-7', '8-14', '15-21', '22-28', '29-31'].forEach((label, index) => {
          xml = setCell(xml, `${excelColumn(sheet.weeklyHeaderStartColumn + index)}2`, label)
        })
      }
      xml = widenQuantityDayColumns(xml, sheet.rows, sheet.dayHeaderStartColumn, daysInMonth)
    }
    if (sheet.reportTitleCell) {
      const [year, month] = stockMonth.split('-').map(Number)
      const monthLabel = new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'long' }).toUpperCase()
      const lastDay = new Date(year, month, 0).getDate()
      xml = setCell(xml, sheet.reportTitleCell, `INVENTORY REPORT ${monthLabel} ${lastDay}, ${year} 11:59PM`)
    }
    if (sheet.rpciAsOfCell) {
      const monthLabel = new Date(stockYear, stockMonthNumber - 1, 1)
        .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
      xml = setCell(xml, sheet.rpciAsOfCell, `As of ${monthLabel}`)
    }
    sheet.sectionTitles?.forEach(({ cell, value }) => {
      xml = setCell(xml, cell, value)
    })
    sheet.reportWeekHeaderRows?.forEach((row) => {
      const labels = ['1st week 1-7', '2nd week 8-14', '3rd week 15-21', '4th week 22-28', '5th week 29-31']
      labels.forEach((label, index) => { xml = setCell(xml, `${excelColumn(index + 10)}${row}`, label) })
    })
    const sheetPreparedBy = sheet.uppercasePreparedBy ? preparedBy.toLocaleUpperCase() : preparedBy
    const sheetPreparedByPosition = sheet.uppercasePreparedBy
      ? preparedByPosition.toLocaleUpperCase()
      : sheet.rpcIPositionTitleCase ? formatRpcPosition(preparedByPosition) : preparedByPosition
    if (sheet.preparedByCell) xml = setCell(xml, sheet.preparedByCell, sheetPreparedBy)
    if (sheet.preparedByPositionCell) xml = setCell(xml, sheet.preparedByPositionCell, sheetPreparedByPosition)
    if (sheet.notedByCell) xml = setCell(xml, sheet.notedByCell, sheet.notedBy)
    if (sheet.notedByPositionCell) xml = setCell(xml, sheet.notedByPositionCell, sheet.notedByPosition)
    const groups = sheet.groups || (sheet.rows ? [{ rows: sheet.rows, startRow: sheet.startRow || 3 }] : [])
    const cellUpdates = new Map()
    groups.forEach((group) => {
      group.rows.forEach((item, index) => {
        const mapRow = group.monthlyConsumption
          ? (item, rowNumber) => monthlyCellValues(item, rowNumber, stockMonth, consumptionYear)
          : sheet.map
        mapRow(item, index + group.startRow).forEach(([reference, value]) => {
          if (value !== null && value !== undefined) cellUpdates.set(reference, value)
        })
      })
    })
    sheet.reportGroups?.forEach((group) => {
      group.rows.forEach((item, index) => {
        inventoryReportCellValues(item, index + group.startRow).forEach(([reference, value]) => cellUpdates.set(reference, value))
      })
    })
    if (sheet.reportGroups) {
      // The item and delivery fields can have stale links after rows are
      // inserted, so write those directly. Keep the template's shared formulas
      // in the balance, consumption, weekly, and status columns intact.
      const directReportUpdates = new Map()
      const calculatedReportUpdates = new Map()
      cellUpdates.forEach((value, reference) => {
        if (/^(?:[A-F]|O|P)\d+$/.test(reference)) directReportUpdates.set(reference, value)
        else calculatedReportUpdates.set(reference, value)
      })
      xml = applyCellUpdates(xml, directReportUpdates, true)
      xml = applyCellUpdates(xml, calculatedReportUpdates)
    } else {
      xml = applyCellUpdates(xml, cellUpdates, Boolean(sheet.replaceGroupFormulas))
    }
    if (sheet.file === 'xl/worksheets/sheet4.xml') {
      const averageFormulaUpdates = new Map()
      groups.forEach((group) => {
        if (!group.monthlyConsumption) return
        group.rows.forEach((item, index) => {
          const rowNumber = index + group.startRow
          const monthlyByMonth = Array.isArray(item.monthlyByMonth) ? item.monthlyByMonth : null
          const total = monthlyByMonth
            ? monthlyByMonth.reduce((sum, value) => sum + (Number(value) || 0), 0)
            : Number(item.monthly) || 0
          const selectedMonth = Number(stockMonth.split('-')[1])
          const hasYearData = Number(stockMonth.slice(0, 4)) === consumptionYear
          const yearlyTotal = hasYearData ? total : 0
          averageFormulaUpdates.set(`P${rowNumber}`, {
            formula: `O${rowNumber}*Q${rowNumber}`,
            value: (Number(String(item.dpri ?? '').replace(/[^\d.-]/g, '')) || 0) * yearlyTotal,
          })
          averageFormulaUpdates.set(`Q${rowNumber}`, {
            formula: `SUM(C${rowNumber}:N${rowNumber})`,
            value: yearlyTotal,
          })
          averageFormulaUpdates.set(`R${rowNumber}`, {
            formula: `Q${rowNumber}/${selectedMonth}`,
            value: yearlyTotal / selectedMonth,
          })
        })
      })
      xml = applyFormulaUpdates(xml, averageFormulaUpdates)
    }
    if (sheet.inventoryHelperRows) {
      const helperUpdates = new Map()
      sheet.inventoryHelperRows.forEach((item, index) => {
        inventoryHelperCellValues(item, index + 3).forEach(([reference, value]) => helperUpdates.set(reference, value))
      })
      xml = applyCellUpdates(xml, helperUpdates)
      xml = hideInventoryHelperColumns(xml)
    }
    if (sheet.regularEndingRows) xml = syncRegularEndingBalanceFormula(xml, sheet.regularEndingRows)
    if (sheet.reportGroups) xml = syncInventoryReportFormulas(xml, sheet.reportGroups)
    entry.updatedText = xml
  }

  return writeZip(entries)
}
