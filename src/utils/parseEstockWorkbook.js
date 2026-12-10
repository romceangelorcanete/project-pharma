import * as XLSX from "xlsx";

const SECTION_SHEETS = { REGULAR: "regular", DONATION: "donation", MHMAP: "mhmap" };
const CONSUMPTION_SHEET = "MONTHLY CONSUMPTION";
const MONTHS = [
  ["JANUARY", 1], ["JAN", 1], ["FEBRUARY", 2], ["FEB", 2],
  ["MARCH", 3], ["MAR", 3], ["APRIL", 4], ["APR", 4],
  ["MAY", 5], ["JUNE", 6], ["JUN", 6], ["JULY", 7], ["JUL", 7],
  ["AUGUST", 8], ["AUG", 8], ["SEPTEMBER", 9], ["SEPT", 9], ["SEP", 9],
  ["OCTOBER", 10], ["OCT", 10], ["NOVEMBER", 11], ["NOV", 11],
  ["DECEMBER", 12], ["DEC", 12],
];

function periodFromText(value) {
  const text = String(value ?? "").toUpperCase();
  // Underscores are common in the exported filename and count as a word
  // character for \b, so delimit years/months by letters and digits instead.
  const year = text.match(/(?:^|[^0-9])(20\d{2})(?=$|[^0-9])/)?.[1];
  if (!year) return null;
  for (const [name, month] of MONTHS) {
    if (new RegExp(`(?:^|[^A-Z])${name}(?=$|[^A-Z])`).test(text)) return `${year}-${String(month).padStart(2, "0")}`;
  }
  const numericMonth = text.match(/(?:^|[^0-9])(20\d{2})[-_/](0?[1-9]|1[0-2])(?=$|[^0-9])/);
  return numericMonth ? `${numericMonth[1]}-${numericMonth[2].padStart(2, "0")}` : null;
}

function splitLines(value) {
  if (value == null || value === "") return [];
  return String(value).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function splitDateValues(value) {
  if (value == null || value === "") return [];
  if (value instanceof Date || typeof value === "number") return [value];
  return splitLines(value);
}

function isValidDateParts(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)
    || year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= lastDay;
}

function dateToIso(value, expiry = false) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = value.getMonth() + 1;
    const day = value.getDate();
    return isValidDateParts(year, month, day)
      ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
      : "";
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    // Small numbers in date columns are usually shifted stock quantities or
    // blank-cell artifacts, not meaningful Excel dates (which become 1900).
    if (value < 36526 || value > 73050) return "";
    const excelDate = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    const year = excelDate.getUTCFullYear();
    const month = excelDate.getUTCMonth() + 1;
    const day = excelDate.getUTCDate();
    if (isValidDateParts(year, month, day)) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const text = String(value ?? "").trim();
  if (!text) return "";
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    const [, yearText, monthText, dayText] = match;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    return isValidDateParts(year, month, day)
      ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
      : "";
  }
  match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (match) {
    const year = Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3]);
    const month = Number(match[1]);
    const day = Number(match[2]);
    return isValidDateParts(year, month, day)
      ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
      : "";
  }
  match = text.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (match && expiry) {
    const year = Number(match[2]);
    const month = Number(match[1]);
    if (!isValidDateParts(year, month, 1)) return "";
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  }
  return "";
}

function amount(value) {
  const parsed = Number(String(value ?? "").replace(/[₱,\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function deliveryQuantity(value) {
  const match = String(value ?? "").trim().match(/^(-?[\d,]+(?:\.\d+)?)(?:\s+(.+))?$/);
  return match ? { qty: amount(match[1]), vendor: String(match[2] || "").trim() } : { qty: 0, vendor: "" };
}

function headerIndex(header, pattern) {
  return header.findIndex((cell) => pattern.test(String(cell ?? "").replace(/\s+/g, " ").trim().toUpperCase()));
}

function parseSectionSheet(sheet, section, workbookPeriod) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
  const headerRowIndex = matrix.findIndex((row) => row.some((cell) => String(cell ?? "").trim().toUpperCase() === "ITEMS"));
  if (headerRowIndex < 0) throw new Error(`Hindi makita ang ITEMS header sa ${section.toUpperCase()} sheet.`);
  const header = matrix[headerRowIndex];
  const itemColumn = headerIndex(header, /^ITEMS$/);
  const unitColumn = headerIndex(header, /UNIT OF MEASURE/);
  const priceColumn = headerIndex(header, /^UNIT PRICE$/);
  const dpriColumn = headerIndex(header, /DPRI PRICE/);
  const categoryColumn = headerIndex(header, /^CATEGORY$/);
  const otherCategoryColumn = headerIndex(header, /OTHER CATEGORY/);
  const expiryColumn = headerIndex(header, /EXPIRY DATE|EXPIRATION.*DATE/);
  const lotColumn = headerIndex(header, /LOT\s*NUMBER/);
  const beginningColumn = headerIndex(header, /BEGINNING BALANCE/);
  const deliveryDateColumn = headerIndex(header, /DELIVERY DATE/);
  const deliveryQtyColumn = headerIndex(header, /QTY DELIVERED/);
  if (itemColumn < 0 || beginningColumn < 0) throw new Error(`Kulang ang kinakailangang columns sa ${section.toUpperCase()} sheet.`);

  const dayHeader = matrix[headerRowIndex + 1] || [];
  const dayColumns = dayHeader.map((value, column) => ({ day: Number(value), column }))
    .filter(({ day }) => Number.isInteger(day) && day >= 1 && day <= 31);
  const periods = [];
  for (const row of matrix.slice(0, headerRowIndex + 1)) {
    for (const cell of row) {
      const found = periodFromText(cell);
      if (found) periods.push(found);
    }
  }
  const period = periods[0] || workbookPeriod;
  if (!period) throw new Error(`Hindi matukoy ang buwan at taon para sa ${section.toUpperCase()} sheet.`);

  const items = [];
  let deliveryDateFallbackCount = 0;
  for (const row of matrix.slice(headerRowIndex + 2)) {
    const name = String(row[itemColumn] ?? "").trim();
    if (!name || /^NO RECORDS?$/i.test(name)) continue;
    // Some E-STOCK sheets repeat the day-number header in the printable area
    // at the bottom. It has numeric values across the row and no item text.
    if (/^\d+$/.test(name) && !String(row[0] ?? "").trim()
      && row.filter((cell) => cell != null && String(cell).trim() !== "")
        .every((cell) => /^\d+(?:\.\d+)?$/.test(String(cell).trim()))) continue;
    const expiryOnly = splitDateValues(row[expiryColumn]);
    const invalidExpiryCount = expiryOnly.filter((expiry) => expiry !== "" && !dateToIso(expiry, true)).length;
    const rawLotLines = splitLines(row[lotColumn]);
    const invalidLotCount = rawLotLines.filter((lotNumber) => [...lotNumber].length > 100).length;
    const lotLines = rawLotLines.map((lotNumber) => [...lotNumber].length > 100 ? "" : lotNumber);
    const beginningLines = splitLines(row[beginningColumn]);
    const lotCount = Math.max(lotLines.length, expiryOnly.length, beginningLines.length, 1);
    const lots = Array.from({ length: lotCount }, (_, index) => ({
      lotNumber: lotLines[index] || "",
      expiryDate: dateToIso(expiryOnly[index], true),
      beginningBalance: amount(beginningLines[index] ?? (index === 0 ? row[beginningColumn] : 0)),
    }));

    const dateLines = splitDateValues(row[deliveryDateColumn]);
    const quantityLines = splitLines(row[deliveryQtyColumn]);
    const deliveries = Array.from({ length: Math.max(dateLines.length, quantityLines.length) }, (_, index) => {
      const directDate = dateToIso(dateLines[index]);
      const previousDate = dateLines.slice(0, index).reverse().map((dateLine) => dateToIso(dateLine)).find(Boolean);
      const nextDate = dateLines.slice(index + 1).map((dateLine) => dateToIso(dateLine)).find(Boolean);
      const parsedQty = deliveryQuantity(quantityLines[index]);
      const parsedDate = directDate || previousDate || nextDate || `${period}-01`;
      if (parsedQty.qty > 0 && !directDate) deliveryDateFallbackCount += 1;
      return { date: parsedDate, qty: parsedQty.qty, vendor: parsedQty.vendor, lotIndex: Math.min(index, lots.length - 1) };
    }).filter((delivery) => delivery.date && delivery.qty > 0);
    const daily = {};
    for (const { day, column } of dayColumns) {
      const qty = amount(row[column]);
      if (qty !== 0) daily[day] = qty;
    }

    items.push({
      stockNo: String(row[0] ?? "").trim(),
      name,
      unit: String(row[unitColumn] ?? "").trim(),
      unitPrice: amount(row[priceColumn]),
      dpriPrice: amount(row[dpriColumn]),
      category: String(row[categoryColumn] ?? "").trim(),
      otherCategory: String(row[otherCategoryColumn] ?? "").trim(),
      beginningBalance: lots.reduce((sum, lot) => sum + lot.beginningBalance, 0),
      lots,
      invalidExpiryCount,
      invalidLotCount,
      deliveries,
      daily,
    });
  }
  return {
    period,
    items,
    invalidExpiryCount: items.reduce((total, item) => total + item.invalidExpiryCount, 0),
    invalidLotCount: items.reduce((total, item) => total + item.invalidLotCount, 0),
    deliveryDateFallbackCount,
  };
}

function monthColumnName(value) {
  return String(value ?? "").trim().toUpperCase().replace(/[^A-Z]/g, "");
}

function parseMonthlyConsumptionSheet(sheet, year) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
  const monthByName = new Map(MONTHS.map(([name, month]) => [name, month]));
  const results = { regular: [], donation: [], mhmap: [] };
  let activeSection = null;
  let activeHeader = null;

  for (const row of matrix) {
    const nonEmptyCells = row.map((cell) => String(cell ?? "").trim().toUpperCase()).filter(Boolean);
    const rowText = nonEmptyCells.join(" ");
    const isSectionBanner = nonEmptyCells.length === 1;
    if (isSectionBanner && (/\bMHMAP\b|MENTAL HEALTH MEDICINES ACCESS PROGRAM/.test(rowText))) {
      activeSection = "mhmap";
      activeHeader = null;
      continue;
    } else if (isSectionBanner && /\bDONATION\b/.test(rowText)) {
      activeSection = "donation";
      activeHeader = null;
      continue;
    } else if (isSectionBanner && /\bREGULAR(?: STOCKS?)?\b/.test(rowText)) {
      activeSection = "regular";
      activeHeader = null;
      continue;
    }

    const itemColumn = headerIndex(row, /^ITEMS?$/);
    if (itemColumn >= 0 && activeSection) {
      const monthColumns = row.map((value, column) => ({
        month: monthByName.get(monthColumnName(value)),
        column,
      })).filter(({ month }) => Number.isInteger(month));
      if (monthColumns.length >= 10) {
        activeHeader = { itemColumn, monthColumns, dpriColumn: headerIndex(row, /DPRI/) };
        continue;
      }
    }
    if (!activeHeader || !activeSection) continue;
    const name = String(row[activeHeader.itemColumn] ?? "").trim();
    if (!name || /^NO RECORDS?$/i.test(name)) continue;
    const monthlyByMonth = Array(12).fill(0);
    for (const { month, column } of activeHeader.monthColumns) monthlyByMonth[month - 1] = amount(row[column]);
    results[activeSection].push({
      stockNo: String(row[0] ?? "").trim(),
      name,
      dpri: activeHeader.dpriColumn < 0 ? 0 : amount(row[activeHeader.dpriColumn]),
      year,
      monthlyByMonth,
    });
  }

  return results;
}

export async function parseEstockWorkbooks(files) {
  const parsed = [];
  for (const file of files) {
    const filePeriod = periodFromText(file.name);
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    const sourceSheets = [];
    const sections = {};
    let monthlyConsumption = {};
    let monthlyConsumptionSheet = null;
    let workbookPeriod = filePeriod;
    let invalidExpiryCount = 0;
    let invalidLotCount = 0;
    let deliveryDateFallbackCount = 0;
    for (const sheetName of workbook.SheetNames) {
      const normalizedName = sheetName.trim().toUpperCase().replace(/\s+/g, " ");
      const section = SECTION_SHEETS[normalizedName];
      if (section) {
        sourceSheets.push(sheetName);
        const result = parseSectionSheet(workbook.Sheets[sheetName], section, workbookPeriod);
        workbookPeriod ||= result.period;
        if (result.period !== workbookPeriod) throw new Error(`${file.name}: magkaiba ang buwan/taon ng inventory sheets.`);
        sections[section] = result.items;
        invalidExpiryCount += result.invalidExpiryCount;
        invalidLotCount += result.invalidLotCount;
        deliveryDateFallbackCount += result.deliveryDateFallbackCount;
      } else if (normalizedName === CONSUMPTION_SHEET) {
        monthlyConsumptionSheet = sheetName;
      }
    }
    if (!sourceSheets.length) throw new Error(`${file.name}: walang REGULAR, DONATION, o MHMAP sheet.`);
    if (monthlyConsumptionSheet) {
      const year = Number((workbookPeriod || filePeriod || "").slice(0, 4));
      if (!year) throw new Error(`${file.name}: hindi matukoy ang taon ng MONTHLY CONSUMPTION sheet.`);
      monthlyConsumption = parseMonthlyConsumptionSheet(workbook.Sheets[monthlyConsumptionSheet], year);
      for (const section of Object.keys(monthlyConsumption)) {
        const inventoryNames = new Set((sections[section] || []).map((item) =>
          String(item.name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase(),
        ));
        monthlyConsumption[section] = monthlyConsumption[section].filter((item) =>
          inventoryNames.has(String(item.name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase())
          // Donation and MHMAP annual sheets may use the section label itself
          // as their single report item, even when the monthly inventory sheet
          // has a different item name or no matching row.
          || (section === "donation" && String(item.name || "").trim().toLocaleLowerCase() === "donation")
          || (section === "mhmap" && String(item.name || "").trim().toLocaleLowerCase() === "mhmap"),
        );
      }
    }
    const reportSheets = workbook.SheetNames.filter((name) => {
      const normalizedName = name.trim().toUpperCase().replace(/\s+/g, " ");
      return !SECTION_SHEETS[normalizedName] && normalizedName !== CONSUMPTION_SHEET;
    });
    parsed.push({
      period: workbookPeriod,
      sourceName: file.name,
      sourceSheets,
      monthlyConsumptionSheet,
      monthlyConsumption,
      reportSheets,
      sections,
      invalidExpiryCount,
      invalidLotCount,
      deliveryDateFallbackCount,
      itemCount: Object.values(sections).reduce((total, items) => total + items.length, 0),
    });
  }
  const periods = parsed.map((workbook) => workbook.period);
  if (new Set(periods).size !== periods.length) throw new Error("May higit sa isang Excel file para sa parehong buwan. Pumili ng iisang file kada buwan.");
  return parsed.sort((left, right) => left.period.localeCompare(right.period));
}
