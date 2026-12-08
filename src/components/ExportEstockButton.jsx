import { useEffect, useState } from "react";
import { createEstockWorkbook } from "../utils/xlsxTemplateExport.js";
import { preloadEstockTemplate } from "../utils/xlsxTemplateExport.js";
import ImportEstockButton from "./ImportEstockButton.jsx";
import { requestJson } from "../services/api.js";
import formatDateMDY from "../utils/formatDateMDY.js";
import groupInventoryLots from "../utils/groupInventoryLots.js";

const weeklyRanges = [[1, 7], [8, 14], [15, 21], [22, 28], [29, 31]];

async function buildAnnualRows(section, selectedRows, selectedPeriod, year) {
  const itemsById = new Map();
  const rowsByMonth = await Promise.all(Array.from({ length: 12 }, async (_, monthIndex) => {
    const period = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    if (period === selectedPeriod) return selectedRows;
    try {
      const result = await requestJson(
        `/api/inventory/index.php?section=${section}&month=${encodeURIComponent(period)}`,
      );
      return result.rows || [];
    } catch {
      return [];
    }
  }));
  for (let monthIndex = 0; monthIndex < 12; monthIndex += 1) {
    const period = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    const monthRows = rowsByMonth[monthIndex];
    for (const item of monthRows) {
      const id = String(item.itemId ?? item.stockNo ?? item.no ?? item.id ?? item.name);
      const current = itemsById.get(id) || {
        ...item,
        monthlyByMonth: Array(12).fill(0),
      };
      // Preserve the selected month's current item metadata for the workbook row.
      if (period === selectedPeriod) Object.assign(current, item);
      current.monthlyByMonth[monthIndex] += Number(item.monthly) || 0;
      if (item.annualDpri !== undefined && item.annualDpri !== null) current.annualDpri = item.annualDpri;
      if (item.dpri) current.dpri = item.dpri;
      itemsById.set(id, current);
    }
  }
  return [...itemsById.values()];
}

function mapExportRows(rows, stockMonth) {
  const [year, month] = stockMonth.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  return groupInventoryLots(rows.map((row) => {
    const daily = row.daily || {};
    const weekly = weeklyRanges.map(([start, configuredEnd]) => {
      const end = Math.min(configuredEnd, daysInMonth);
      let total = 0;
      for (let day = start; day <= end; day += 1) total += Number(daily[day]) || 0;
      return total;
    });
    return {
      ...row,
      no: row.stockNo ?? row.no ?? row.id,
      stockNumber: row.stockNo ?? "",
      expiry: formatDateMDY(row.expiry || ""),
      deliveries: (row.deliveries || []).map((delivery) => ({
        ...delivery,
        date: formatDateMDY(delivery.date || ""),
      })),
      daily,
      weekly,
    };
  }));
}

export default function ExportEstockButton({
  rows,
  regularRows,
  donationRows,
  mhmapRows,
  monthlyConsumptionRows,
  preparedBy = "",
  preparedByPosition = "",
  activeSheet = "regular",
  stockMonth = "2026-11",
  consumptionYear,
  disabled = false,
  csrfToken = "",
  onStockMonthChange,
}) {
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    preloadEstockTemplate().catch(() => {});
  }, []);

  async function downloadWorkbook() {
    if (exporting) return;
    setExporting(true);
    try {
      const resolveRows = async (providedRows, section) => {
        try {
          const result = await requestJson(
            `/api/inventory/index.php?section=${section}&month=${encodeURIComponent(stockMonth)}`,
          );
          return mapExportRows(result.rows || [], stockMonth);
        } catch {
          if (providedRows !== undefined && providedRows !== null) return providedRows;
          if (activeSheet === section && rows !== undefined) return rows;
          return [];
        }
      };
      const [resolvedRegularRows, resolvedDonationRows, resolvedMhmapRows] =
        await Promise.all([
          resolveRows(regularRows, "regular"),
          resolveRows(donationRows, "donation"),
          resolveRows(mhmapRows, "mhmap"),
        ]);
      const selectedYear = Number(stockMonth.slice(0, 4));
      const resolvedMonthlyConsumptionRows = monthlyConsumptionRows || Object.fromEntries(
        await Promise.all([
          ["regular", resolvedRegularRows],
          ["donation", resolvedDonationRows],
          ["mhmap", resolvedMhmapRows],
        ].map(async ([section, sectionRows]) => [
          section,
          await buildAnnualRows(section, sectionRows, stockMonth, selectedYear),
        ])),
      );
      const workbookRows = {
        regularRows: resolvedRegularRows,
        donationRows: resolvedDonationRows,
        mhmapRows: resolvedMhmapRows,
        preparedBy,
        preparedByPosition,
        stockMonth,
        consumptionYear: consumptionYear ?? selectedYear,
        monthlyConsumptionRows: resolvedMonthlyConsumptionRows,
      };
      const workbook = await createEstockWorkbook(workbookRows);
      const url = URL.createObjectURL(workbook);
      const link = document.createElement("a");
      link.href = url;
      const [year, month] = stockMonth.split("-").map(Number);
      const monthName = new Date(year, month - 1, 1)
        .toLocaleDateString("en-US", { month: "long" })
        .toUpperCase();
      link.download = `E-STOCK_${monthName}_${year}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : "Hindi ma-download ang E-STOCK workbook. Pakisubukan ulit.",
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <ImportEstockButton
        csrfToken={csrfToken}
        disabled={disabled}
        onStockMonthChange={onStockMonthChange}
      />
      <button
        className="regular-export-button"
        type="button"
        onClick={downloadWorkbook}
        disabled={exporting || disabled}
        aria-busy={exporting}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 3v9m0 0 3.5-3.5M10 12 6.5 8.5M4 13v3h12v-3" />
        </svg>
        {exporting ? "Preparing..." : "Export Excel"}
      </button>
    </>
  );
}
