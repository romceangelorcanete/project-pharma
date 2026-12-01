import { useEffect, useState } from "react";
import { createEstockWorkbook } from "../utils/xlsxTemplateExport.js";
import { preloadEstockTemplate } from "../utils/xlsxTemplateExport.js";
import { readInventoryRows } from "../hooks/useInventoryRows.js";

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
  consumptionYear = 2026,
}) {
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    preloadEstockTemplate().catch(() => {});
  }, []);

  async function downloadWorkbook() {
    if (exporting) return;
    setExporting(true);
    try {
      const resolveRows = (providedRows, section) => {
        if (providedRows !== undefined && providedRows !== null)
          return providedRows;
        if (activeSheet === section && rows !== undefined) return rows;
        return readInventoryRows(section, [], stockMonth);
      };
      const workbookRows = {
        regularRows: resolveRows(regularRows, "regular"),
        donationRows: resolveRows(donationRows, "donation"),
        mhmapRows: resolveRows(mhmapRows, "mhmap"),
        preparedBy,
        preparedByPosition,
        stockMonth,
        consumptionYear,
        monthlyConsumptionRows,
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
    <button
      className="regular-export-button"
      type="button"
      onClick={downloadWorkbook}
      disabled={exporting}
      aria-busy={exporting}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 3v9m0 0 3.5-3.5M10 12 6.5 8.5M4 13v3h12v-3" />
      </svg>
      {exporting ? "Preparing..." : "Export Excel"}
    </button>
  );
}
