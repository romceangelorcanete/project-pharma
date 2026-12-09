import { useRef, useState } from "react";
import MonthYearPicker from "./MonthYearPicker.jsx";
import formatDateMDY from "../utils/formatDateMDY.js";

const currentCalendarYear = new Date().getFullYear();

export default function MonthlyStockCard({
  rows,
  periodLabels,
  stockMonth,
  regular = false,
  monthLabel = "November 2026",
  onItemClick,
  onStockMonthChange,
  onDailyConsumptionChange,
}) {
  const [year, month] = (stockMonth || "2026-11").split("-").map(Number);
  const days = Array.from(
    { length: new Date(year, month, 0).getDate() },
    (_, index) => index + 1,
  );
  const columnCount = (regular ? 7 : 2) + 5 + days.length + 2 + periodLabels.length;
  return (
    <div
      className="ledger-scroll"
      role="region"
      aria-label={`${regular ? "Regular" : "Donation"} inventory monthly stock card, scroll horizontally to view all columns`}
      tabIndex="0"
    >
      <table
        className={`ledger-table ${regular ? "regular-grid-table" : "donation-grid-table"}`}
      >
        <thead>
          <tr>
            <th rowSpan="2" className="ledger-num sticky-num">
              #
            </th>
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
              <td className="ledger-num sticky-num">{item.no}</td>
              <td className="ledger-item sticky-item">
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
