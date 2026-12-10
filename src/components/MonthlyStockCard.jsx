import { useRef, useState } from "react";
import MonthYearPicker from "./MonthYearPicker.jsx";
import formatDateMDY from "../utils/formatDateMDY.js";
import { requestJson } from "../services/api.js";
import { announceInventoryDataChanged } from "../utils/inventorySync.js";

const currentCalendarYear = new Date().getFullYear();

export default function MonthlyStockCard({
  rows,
  allRows = rows,
  periodLabels,
  stockMonth,
  regular = false,
  monthLabel = "November 2026",
  onItemClick,
  onStockMonthChange,
  onDailyConsumptionChange,
  section,
  csrfToken = "",
}) {
  const [selectedItemIds, setSelectedItemIds] = useState(() => new Set());
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [selectionMessage, setSelectionMessage] = useState("");
  const [year, month] = (stockMonth || "2026-11").split("-").map(Number);
  const days = Array.from(
    { length: new Date(year, month, 0).getDate() },
    (_, index) => index + 1,
  );
  const columnCount = (regular ? 7 : 2) + 5 + days.length + 2 + periodLabels.length;
  const selectableRows = rows.filter((item) => Number(item.itemId) > 0);
  const selectedRows = allRows.filter((item) => Number(item.itemId) > 0 && selectedItemIds.has(Number(item.itemId)));
  const allVisibleSelected = selectableRows.length > 0 && selectableRows.every((item) => selectedItemIds.has(Number(item.itemId)));
  function setVisibleSelection(selected) {
    const visibleIds = selectableRows.map((item) => Number(item.itemId));
    setSelectedItemIds((current) => {
      const next = new Set(current);
      visibleIds.forEach((id) => selected ? next.add(id) : next.delete(id));
      return next;
    });
    setSelectionMessage("");
  }

  function toggleItemSelection(item) {
    const id = Number(item.itemId);
    if (!id) return;
    setSelectedItemIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSelectionMessage("");
  }

  async function deleteSelectedItems() {
    if (!section || !selectedRows.length || deletingSelected) return;
    const label = section === "mhmap" ? "MHMAP" : section === "donation" ? "Donation" : "Regular";
    const confirmed = window.confirm(
      `Permanently delete ${selectedRows.length} selected ${label} item(s), including their lots, balances, stock movements, and monthly-consumption rows? This cannot be undone.`,
    );
    if (!confirmed) return;

    setDeletingSelected(true);
    setSelectionMessage("");
    let deleted = 0;
    try {
      for (const item of selectedRows) {
        await requestJson("/api/inventory/delete.php", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({ section, itemId: item.itemId }),
        });
        deleted += 1;
      }
      setSelectedItemIds(new Set());
      setSelectionMessage(`${deleted} item(s) and their related database records were deleted.`);
      announceInventoryDataChanged();
    } catch (error) {
      if (deleted) announceInventoryDataChanged();
      setSelectionMessage(`${deleted} item(s) deleted. ${error instanceof Error ? error.message : "Could not delete the remaining items."}`);
    } finally {
      setDeletingSelected(false);
    }
  }

  return (
    <div
      className="ledger-scroll"
      role="region"
      aria-label={`${regular ? "Regular" : "Donation"} inventory monthly stock card, scroll horizontally to view all columns`}
      tabIndex="0"
    >
      {section && (
        <div className="ledger-selection-toolbar">
          <div>
            <button type="button" onClick={() => setVisibleSelection(true)} disabled={!selectableRows.length || deletingSelected}>Select all</button>
            <button type="button" onClick={() => { setSelectedItemIds(new Set()); setSelectionMessage(""); }} disabled={!selectedItemIds.size || deletingSelected}>Deselect all</button>
            <button type="button" className="ledger-delete-selected" onClick={deleteSelectedItems} disabled={!selectedRows.length || deletingSelected}>
              {deletingSelected ? "Deleting…" : `Delete selected${selectedRows.length ? ` (${selectedRows.length})` : ""}`}
            </button>
          </div>
          {selectionMessage && <span role="status">{selectionMessage}</span>}
        </div>
      )}
      <table
        className={`ledger-table ${regular ? "regular-grid-table" : "donation-grid-table"}`}
      >
        <thead>
          <tr>
            {section && (
              <th rowSpan="2" className="ledger-select sticky-select">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={(event) => setVisibleSelection(event.target.checked)}
                  disabled={!selectableRows.length || deletingSelected}
                  aria-label="Select or deselect all visible items"
                />
              </th>
            )}
            <th rowSpan="2" className="ledger-item sticky-item">
              ITEMS
            </th>
            {regular && (
              <>
                <th rowSpan="2" className="ledger-unit">
                  UNIT OF
                  <br />
                  MEASURE
                </th>
                <th rowSpan="2" className="ledger-price">
                  UNIT
                  <br />
                  PRICE
                </th>
                <th rowSpan="2" className="ledger-price">
                  DPRI
                  <br />
                  PRICE
                </th>
                <th rowSpan="2" className="ledger-category">
                  CATEGORY
                </th>
                <th rowSpan="2" className="ledger-other">
                  OTHER CATEGORY
                  <br />
                  (MOBCHA, YAKAP)
                </th>
              </>
            )}
            <th rowSpan="2" className="ledger-expiry">
              EXPIRY
              <br />
              DATE
            </th>
            <th rowSpan="2" className="ledger-lot">
              LOT
              <br />
              NUMBER
            </th>
            <th rowSpan="2" className="ledger-beginning">
              BEGINNING
              <br />
              BALANCE
            </th>
            <th rowSpan="2" className="ledger-delivery">
              DELIVERY
              <br />
              DATE
            </th>
            <th rowSpan="2" className="ledger-qty">
              QTY
              <br />
              DELIVERED
            </th>
            <th colSpan={days.length} className="ledger-month">
              {onStockMonthChange ? (
                <MonthYearPicker
                  value={stockMonth}
                  onChange={onStockMonthChange}
                  compact
                />
              ) : (
                monthLabel.toUpperCase()
              )}
            </th>
            <th rowSpan="2" className="ledger-ending">
              ENDING
              <br />
              BALANCE
            </th>
            <th rowSpan="2" className="ledger-month-total">
              MONTHLY
              <br />
              CONSUMPTION
            </th>
            <th colSpan={periodLabels.length} className="ledger-week-group">
              WEEKLY CONSUMPTION
            </th>
          </tr>
          <tr>
            {days.map((day) => (
              <th className="ledger-day" key={day}>
                {day}
              </th>
            ))}
            {periodLabels.map((range) => (
              <th className="ledger-week" key={range}>
                {range}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td className="ledger-no-record" colSpan={columnCount}>No Record</td>
            </tr>
          )}
          {rows.map((item) => (
            <tr key={item.no}>
              {section && (
                <td className="ledger-select sticky-select">
                  <input
                    type="checkbox"
                    checked={selectedItemIds.has(Number(item.itemId))}
                    onChange={() => toggleItemSelection(item)}
                    disabled={!Number(item.itemId) || deletingSelected}
                    aria-label={`Select ${item.name}`}
                  />
                </td>
              )}
              <td className="ledger-item sticky-item">
                <span className="ledger-item-selection">
                  {onItemClick ? (
                    <button
                      className="ledger-item-edit-trigger"
                      type="button"
                      onClick={() => onItemClick(item)}
                    >
                      {item.name}
                    </button>
                  ) : (
                    item.name
                  )}
                </span>
              </td>
              {regular && (
                <>
                  <td className="ledger-unit">{item.unit}</td>
                  <td className="ledger-price">{item.price}</td>
                  <td className="ledger-price">{item.dpri}</td>
                  <td className="ledger-category">{item.category}</td>
                  <td className="ledger-other">{item.other}</td>
                </>
              )}
              <td className="ledger-expiry ledger-expiry-colored">
                {String(item.expiry || "")
                  .split("\n")
                  .map((expiry, index) => {
                        const yearMatch = expiry.match(/(\d{4})\s*$/);
                        const expiryYear = yearMatch
                          ? Number(yearMatch[1])
                          : null;
                        const yearClass =
                          expiryYear === currentCalendarYear
                            ? "expiry-current-year"
                            : expiryYear === currentCalendarYear + 1
                              ? "expiry-next-year"
                              : "expiry-normal-year";
                        return (
                          <span
                            className={`ledger-expiry-date ${yearClass}`}
                            key={`${expiry}-${index}`}
                          >
                            {expiry}
                          </span>
                        );
                  })}
              </td>
              <td className="ledger-lot ledger-lot-stacked">
                {String(item.lot || "")
                  .split("\n")
                  .map((lot, index) => (
                    <span className="ledger-lot-number" key={`${lot}-${index}`}>
                      {lot}
                    </span>
                  ))}
              </td>
              <td className="ledger-beginning">{item.beginning}</td>
              <td className="ledger-delivery ledger-multiline">
                {(item.displayDeliveries || item.deliveries).map((entry, index) => (
                  <span key={`${entry.date}-${index}`}>
                    {formatDateMDY(entry.date)}
                  </span>
                ))}
              </td>
              <td className="ledger-qty ledger-multiline">
                {(item.displayDeliveries || item.deliveries).map((entry, index) => (
                  <span key={`${entry.date}-${index}`}>
                    {entry.qty}
                    <small>{entry.vendor}</small>
                  </span>
                ))}
              </td>
              {days.map((day) => (
                <td className="ledger-day" key={day}>
                  {onDailyConsumptionChange ? (
                    <DailyConsumptionCell
                      key={`${item.itemId}-${day}-${item.daily[day] || 0}`}
                      item={item}
                      day={day}
                      value={item.daily[day] || ""}
                      onSave={onDailyConsumptionChange}
                    />
                  ) : (item.daily[day] || "")}
                </td>
              ))}
              <td
                className={`ledger-ending ${item.ending < 0 ? "ledger-negative" : ""}`}
              >
                {item.ending}
              </td>
              <td className="ledger-month-total">{item.monthly}</td>
              {item.weekly.map((count, index) => (
                <td className="ledger-week" key={periodLabels[index]}>
                  {count}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DailyConsumptionCell({ item, day, value, onSave }) {
  const displayValue = value === "" || Number(value) === 0 ? "" : String(value);
  const [draft, setDraft] = useState(displayValue);
  const [saving, setSaving] = useState(false);
  const skipBlurSave = useRef(false);

  async function commit() {
    if (skipBlurSave.current) {
      skipBlurSave.current = false;
      return;
    }
    if (saving) return;
    const text = draft.trim();
    const normalized = text === "" ? 0 : Number(text);
    if (
      (text !== "" && !/^\d+(\.\d{1,3})?$/.test(text)) ||
      !Number.isFinite(normalized) ||
      normalized < 0
    ) {
      setDraft(displayValue);
      return;
    }
    if (normalized === (Number(value) || 0)) {
      setDraft(displayValue);
      return;
    }
    setSaving(true);
    try {
      const saved = await onSave(item, day, normalized);
      setDraft(saved ? (normalized === 0 ? "" : String(normalized)) : displayValue);
    } catch {
      setDraft(displayValue);
    } finally {
      setSaving(false);
    }
  }

  return (
    <input
      className="ledger-day-input"
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-label={`${item.name} consumption on day ${day}`}
      title="Type consumption and press Enter or click outside to save. Clear the cell to reverse the stock out."
      value={draft}
      disabled={saving}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          skipBlurSave.current = true;
          setDraft(displayValue);
          event.currentTarget.blur();
        }
      }}
    />
  );
}
