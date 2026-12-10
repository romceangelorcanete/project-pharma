import { useRef, useState } from "react";
import { requestJson } from "../services/api.js";
import { announceInventoryDataChanged } from "../utils/inventorySync.js";
import { parseEstockWorkbooks } from "../utils/parseEstockWorkbook.js";
import "./ImportEstockButton.css";

const SECTION_LABELS = { regular: "Regular", donation: "Donation", mhmap: "MHMAP" };

function workbookCoverage(workbook) {
  return Object.values(workbook.sections).reduce((coverage, items) => {
    for (const item of items) {
      coverage.lots += (item.lots || []).length;
      coverage.deliveries += (item.deliveries || []).length;
      coverage.dailyCells += Object.keys(item.daily || {}).length;
    }
    return coverage;
  }, { lots: 0, deliveries: 0, dailyCells: 0 });
}

export default function ImportEstockButton({ csrfToken = "", disabled = false, onStockMonthChange }) {
  const inputRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [workbooks, setWorkbooks] = useState([]);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  async function readFiles(fileList) {
    setError("");
    setResult("");
    setWorkbooks([]);
    try {
      const parsed = await parseEstockWorkbooks(Array.from(fileList || []));
      setWorkbooks(parsed);
    } catch (parseError) {
      setError(parseError instanceof Error ? parseError.message : "Could not read the Excel file.");
    }
  }

  async function importWorkbooks() {
    if (!workbooks.length || busy) return;
    setBusy(true);
    setError("");
    setResult("");
    let existingPeriods = [];
    const existingConsumptionYears = new Set();
    const importedPeriods = [];
    try {
      for (const workbook of workbooks) {
        setProgress(`Checking ${workbook.period}…`);
        const check = await requestJson("/api/inventory/import-excel.php", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({ action: "check", period: workbook.period }),
        });
        if (check.hasExistingData) existingPeriods.push(workbook.period);
        if (check.hasExistingConsumption) existingConsumptionYears.add(workbook.period.slice(0, 4));
      }
      if ((existingPeriods.length || existingConsumptionYears.size) && !replaceExisting) {
        const months = existingPeriods.length ? `Stock records already exist for ${existingPeriods.join(", ")}. ` : "";
        const years = existingConsumptionYears.size ? `Monthly consumption summaries already exist for ${[...existingConsumptionYears].join(", ")}. ` : "";
        setError(`${months}${years}Check “Replace existing months” to replace them with the Excel data.`);
        setProgress("");
        return;
      }
      if ((existingPeriods.length || existingConsumptionYears.size) && !window.confirm(
        `The selected Excel files will replace stock movements and beginning balances for ${existingPeriods.join(", ") || "no existing ledger months"}, and 12-month consumption summaries for ${[...existingConsumptionYears].join(", ") || "no existing summary years"}. Continue?`,
      )) {
        setProgress("");
        return;
      }

      let importedItems = 0;
      let importedMovements = 0;
      let importedConsumptionRows = 0;
      let unmatchedConsumptionRows = 0;
      for (let index = 0; index < workbooks.length; index += 1) {
        const workbook = workbooks[index];
        setProgress(`Importing ${workbook.period} (${index + 1}/${workbooks.length})…`);
        const response = await requestJson("/api/inventory/import-excel.php", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({
            action: "import",
            period: workbook.period,
            sourceName: workbook.sourceName,
            sections: workbook.sections,
            monthlyConsumption: workbook.monthlyConsumption,
            replaceExisting,
          }),
        });
        importedItems += Number(response.items) || 0;
        importedMovements += Number(response.movements) || 0;
        importedConsumptionRows += Number(response.consumptionRows) || 0;
        unmatchedConsumptionRows += Number(response.unmatchedConsumptionRows) || 0;
        importedPeriods.push(workbook.period);
      }
      announceInventoryDataChanged();
      const latestPeriod = importedPeriods.at(-1);
      if (latestPeriod) onStockMonthChange?.(latestPeriod);
      const unmatchedNote = unmatchedConsumptionRows ? ` ${unmatchedConsumptionRows} summary items did not match an inventory item and were not imported.` : "";
      setResult(`Complete: ${importedPeriods.length} month(s), ${importedItems.toLocaleString()} items, ${importedMovements.toLocaleString()} stock movements, and ${importedConsumptionRows.toLocaleString()} monthly consumption values imported.${unmatchedNote}`);
      setProgress("");
    } catch (importError) {
      if (importedPeriods.length) {
        announceInventoryDataChanged();
        onStockMonthChange?.(importedPeriods.at(-1));
      }
      const message = importError instanceof Error ? importError.message : "The Excel import did not complete.";
      const completed = importedPeriods.length
        ? ` Imported ${importedPeriods.join(", ")}; you can select the remaining files and try again.`
        : "";
      setError(`${message}${completed}`);
      setProgress("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        className="regular-export-button estock-import-trigger"
        type="button"
        onClick={() => { setOpen(true); setError(""); setResult(""); }}
        disabled={disabled || busy}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 12V3m0 0L6.5 6.5M10 3l3.5 3.5M4 11v5h12v-5" />
        </svg>
        Import Excel
      </button>
      {open && (
        <div className="estock-import-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) setOpen(false);
        }}>
          <section className="estock-import-dialog" role="dialog" aria-modal="true" aria-labelledby="estock-import-title">
            <header>
              <div>
                <span>E-STOCK / DATABASE IMPORT</span>
                <h2 id="estock-import-title">Import Excel workbooks</h2>
                <p>Select one or more monthly workbooks. They will be sorted by year and month.</p>
              </div>
              <button type="button" className="estock-import-close" onClick={() => !busy && setOpen(false)} disabled={busy} aria-label="Close">×</button>
            </header>
            <div className="estock-import-body">
              <button type="button" className="estock-import-pick" onClick={() => inputRef.current?.click()} disabled={busy}>
                Select Excel files
              </button>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls"
                multiple
                hidden
                onChange={(event) => {
                  const selectedFiles = Array.from(event.target.files || []);
                  event.target.value = "";
                  readFiles(selectedFiles);
                }}
              />
              {workbooks.length > 0 && (
                <>
                  <div className="estock-import-summary">{workbooks.length} workbook(s) · {workbooks.reduce((sum, book) => sum + book.itemCount, 0).toLocaleString()} item rows · sorted oldest to newest</div>
                  <div className="estock-import-list">
                    {workbooks.map((book) => (
                      <article key={`${book.period}-${book.sourceName}`}>
                        {(() => {
                          const coverage = workbookCoverage(book);
                          return (
                            <>
                        <strong>{book.period}</strong>
                        <span>{book.sourceName}</span>
                        <small>
                          {Object.entries(book.sections).map(([section, items]) => `${SECTION_LABELS[section]} ${items.length}`).join(" · ")}
                          {book.monthlyConsumptionSheet && ` · Monthly Consumption: ${Object.entries(book.monthlyConsumption).map(([section, items]) => `${SECTION_LABELS[section]} ${items.length}`).join(", ")}`}
                          {book.reportSheets.length ? ` · reports: ${book.reportSheets.join(", ")}` : ""}
                        </small>
                        <small>Fields read: {coverage.lots} lot/expiry rows, {coverage.deliveries} deliveries, {coverage.dailyCells} daily consumption cells.</small>
                        {(book.invalidExpiryCount > 0 || book.invalidLotCount > 0 || book.deliveryDateFallbackCount > 0) && (
                          <small className="estock-import-warning">
                            {book.invalidExpiryCount > 0 && `${book.invalidExpiryCount} invalid expiry date(s) will be left blank. `}
                            {book.invalidLotCount > 0 && `${book.invalidLotCount} lot number(s) longer than 100 characters will be left blank. `}
                            {book.deliveryDateFallbackCount > 0 && `${book.deliveryDateFallbackCount} delivery quantity line(s) had no paired date; the nearest valid date is used, or the first day of ${book.period} if no date is available. `}
                            The items will still import; review these dates after import.
                          </small>
                        )}
                            </>
                          );
                        })()}
                      </article>
                    ))}
                  </div>
                  <p className="estock-import-note">This imports REGULAR, DONATION, and MHMAP lot and expiry rows, beginning balances, deliveries, and daily consumption cells. Ending Balance, Monthly Consumption, and Weekly Consumption are recalculated from those imported values. If a MONTHLY CONSUMPTION sheet is present, its January–December values are imported too.</p>
                  <label className="estock-import-replace">
                    <input type="checkbox" checked={replaceExisting} onChange={(event) => setReplaceExisting(event.target.checked)} disabled={busy} />
                    Replace existing months and annual consumption summaries when the database already has records
                  </label>
                </>
              )}
              {progress && <p className="estock-import-progress" role="status">{progress}</p>}
              {error && <p className="estock-import-error" role="alert">{error}</p>}
              {result && <p className="estock-import-success" role="status">{result}</p>}
            </div>
            <footer>
              <button type="button" onClick={() => setOpen(false)} disabled={busy}>Close</button>
              <button type="button" onClick={importWorkbooks} disabled={!workbooks.length || busy}>
                {busy ? "Importing…" : "Import selected months"}
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
