import { useRef, useState } from "react";
import { requestJson } from "../services/api.js";
import { announceInventoryDataChanged } from "../utils/inventorySync.js";
import { parseEstockWorkbooks } from "../utils/parseEstockWorkbook.js";
import "./ImportEstockButton.css";

const SECTION_LABELS = { regular: "Regular", donation: "Donation", mhmap: "MHMAP" };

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
      setError(parseError instanceof Error ? parseError.message : "Hindi mabasa ang Excel file.");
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
        setProgress(`Sinusuri ang ${workbook.period}…`);
        const check = await requestJson("/api/inventory/import-excel.php", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({ action: "check", period: workbook.period }),
        });
        if (check.hasExistingData) existingPeriods.push(workbook.period);
        if (check.hasExistingConsumption) existingConsumptionYears.add(workbook.period.slice(0, 4));
      }
      if ((existingPeriods.length || existingConsumptionYears.size) && !replaceExisting) {
        const months = existingPeriods.length ? `May stock records na sa ${existingPeriods.join(", ")}. ` : "";
        const years = existingConsumptionYears.size ? `May monthly-consumption summary na sa ${[...existingConsumptionYears].join(", ")}. ` : "";
        setError(`${months}${years}I-check ang Replace existing months kung papalitan ng Excel data ang mga iyon.`);
        setProgress("");
        return;
      }
      if ((existingPeriods.length || existingConsumptionYears.size) && !window.confirm(
        `Papaltan ng Excel files ang stock movements/beginning balances para sa ${existingPeriods.join(", ") || "walang existing ledger month"} at ang 12-month consumption summary para sa ${[...existingConsumptionYears].join(", ") || "walang existing summary year"}. Magpapatuloy ba?`,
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
        setProgress(`Ini-import ang ${workbook.period} (${index + 1}/${workbooks.length})…`);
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
      const unmatchedNote = unmatchedConsumptionRows ? ` ${unmatchedConsumptionRows} summary items ang walang katugmang inventory item kaya hindi na-import.` : "";
      setResult(`Tapos na: ${importedPeriods.length} buwan, ${importedItems.toLocaleString()} items, ${importedMovements.toLocaleString()} stock movements, at ${importedConsumptionRows.toLocaleString()} monthly-consumption values.${unmatchedNote}`);
      setProgress("");
    } catch (importError) {
      if (importedPeriods.length) {
        announceInventoryDataChanged();
        onStockMonthChange?.(importedPeriods.at(-1));
      }
      const message = importError instanceof Error ? importError.message : "Hindi natapos ang Excel import.";
      const completed = importedPeriods.length
        ? ` Na-import na ang ${importedPeriods.join(", ")}; puwede mong ulitin ang natitirang files.`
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
                <p>Pumili ng isa o maraming buwan. Aayusin sila ayon sa taon at buwan.</p>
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
                        <strong>{book.period}</strong>
                        <span>{book.sourceName}</span>
                        <small>
                          {Object.entries(book.sections).map(([section, items]) => `${SECTION_LABELS[section]} ${items.length}`).join(" · ")}
                          {book.monthlyConsumptionSheet && ` · Monthly Consumption: ${Object.entries(book.monthlyConsumption).map(([section, items]) => `${SECTION_LABELS[section]} ${items.length}`).join(", ")}`}
                          {book.reportSheets.length ? ` · reports: ${book.reportSheets.join(", ")}` : ""}
                        </small>
                      </article>
                    ))}
                  </div>
                  <p className="estock-import-note">Ini-import ang REGULAR, DONATION, at MHMAP para sa stock balances at movements. Kung may MONTHLY CONSUMPTION sheet, ini-import din nito ang January–December values. Ang Inventory at RPCI ay mula sa live inventory records.</p>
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
