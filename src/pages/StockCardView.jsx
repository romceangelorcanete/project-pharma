import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { isCarryForwardPeriod } from "../hooks/useInventoryRows.js";
import { requestJson } from "../services/api.js";
import mapRegularDatabaseRows from "../utils/mapRegularDatabaseRows.js";
import { announceInventoryDataChanged } from "../utils/inventorySync.js";
import "./StockCardView.css";

function toISODate(value = "") {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match)
    return `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  return "";
}

function displayDate(value) {
  const iso = toISODate(value);
  if (!iso) return "";
  const [year, month, day] = iso.split("-");
  return `${month}/${day}/${year}`;
}

function isDateInStockMonth(value, stockMonth) {
  const iso = toISODate(value);
  return iso ? iso.slice(0, 7) === stockMonth : false;
}

function normalizeReceiptRow(row) {
  if (Number(row.receipt) <= 0 || row.party || !row.reference) return row;
  // Older Stock Card saves placed the receipt supplier in Reference.
  return { ...row, party: row.reference, reference: "" };
}

function openingDateForPeriod(period) {
  return `${period}-01`;
}

function openingDateForItem(period, item) {
  const createdDate = String(item.createdAt || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(createdDate) && createdDate.startsWith(`${period}-`)) {
    return createdDate;
  }
  const now = new Date();
  const currentPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  // The Stock Card can be opened from an unsaved Add Item form. In that case
  // there is no database createdAt yet, so use today's date for this month's
  // opening balance row.
  return period === currentPeriod ? todayISO(period, true) : openingDateForPeriod(period);
}

function todayISO(stockMonth, useSelectedMonth = false) {
  const today = new Date();
  const [selectedYear, selectedMonth] = stockMonth.split("-").map(Number);
  const year = useSelectedMonth ? selectedYear : today.getFullYear();
  const month = useSelectedMonth ? selectedMonth : today.getMonth() + 1;
  const day = Math.min(today.getDate(), new Date(year, month, 0).getDate());
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function defaultEntryDate(stockMonth, useSelectedMonth = false) {
  if (!useSelectedMonth) return todayISO(stockMonth);
  const [year, month] = stockMonth.split("-").map(Number);
  const day = Math.min(new Date().getDate(), new Date(year, month, 0).getDate());
  return `${stockMonth}-${String(day).padStart(2, "0")}`;
}

function getInitialRows(item, stockMonth) {
  const [year, month] = stockMonth.split("-").map(Number);
  const rows = item.stockCardEntries?.length
    ? item.stockCardEntries
        .filter((row) => isDateInStockMonth(row.date, stockMonth))
        .map((row) => ({ ...row, date: toISODate(row.date) }))
        .sort((left, right) => left.date.localeCompare(right.date))
    : [
        ...(item.deliveries || [])
          .filter((delivery) => isDateInStockMonth(delivery.date, stockMonth))
          .map((delivery) => ({
            date: toISODate(delivery.date),
            reference: "",
            party: delivery.vendor || "",
            receipt: Number(delivery.qty) || 0,
            issue: 0,
            office: "",
            days: "",
            createdAt: delivery.createdAt || "",
          })),
        ...Object.entries(item.daily || {})
          .filter(([day, qty]) => day !== "return" && Number(qty) > 0)
          .map(([day, qty]) => ({
            date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
            reference: "",
            receipt: 0,
            issue: Number(qty) || 0,
            office: "",
            days: "",
          })),
      ].sort((left, right) => left.date.localeCompare(right.date));

  return [
    ...rows.map(normalizeReceiptRow),
    ...Array.from({ length: Math.max(0, 20 - rows.length) }, () => ({
      date: "",
      reference: "",
      receipt: "",
      issue: "",
      office: "",
      days: "",
    })),
  ];
}

function hasEntry(row) {
  return Boolean(
    row.reference ||
    row.office ||
    row.days ||
    (row.receipt !== "" && Number(row.receipt) !== 0) ||
    (row.issue !== "" && Number(row.issue) !== 0),
  );
}

export default function StockCardView({
  csrfToken,
  item,
  stockMonth,
  returnSection,
  onBack,
  registerStockCardActions,
  backLabel = "Back to inventory",
  preparedBy = "",
  preparedByPosition = "",
}) {
  const useSelectedMonth = ["regular", "donation", "mhmap"].includes(
    returnSection,
  );
  // Ignore pre-aggregation drafts: they contain only one lot's movements and
  // can display an opening balance that disagrees with the item total.
  const draftStorageKey = `pharma-stock-card-draft:v2:${returnSection}:${item.no}:${stockMonth}`;
  const [savedCardDraft] = useState(() => {
    try {
      const draft = JSON.parse(
        window.sessionStorage.getItem(draftStorageKey) || "null",
      );
      return draft?.itemName === item.name ? draft : null;
    } catch {
      return null;
    }
  });
  const [rows, setRows] = useState(
    () => (savedCardDraft?.rows || getInitialRows(item, stockMonth)).map((row) => {
      const date = toISODate(row.date);
      const hasQuantity = Number(row.receipt) > 0 || Number(row.issue) > 0;
      return normalizeReceiptRow({
        ...row,
        date: hasQuantity && (!date || date.slice(0, 7) !== stockMonth)
          ? defaultEntryDate(stockMonth, useSelectedMonth)
          : date,
      });
    }),
  );
  const [beginningBalance, setBeginningBalance] = useState(
    () => Number(savedCardDraft?.beginningBalance ?? item.beginning) || 0,
  );
  const historicalPeriods = useMemo(
    () =>
      Array.isArray(item.stockCardHistory) ? item.stockCardHistory : [],
    [item.stockCardHistory],
  );
  const [isDirty, setIsDirty] = useState(() =>
    Boolean(savedCardDraft?.isDirty),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const sheetRows = useMemo(
    () =>
      rows.reduce(
        (result, row) => {
          const hasTransaction = hasEntry(row);
          const previousBalance = result.balance;
          const balance = hasTransaction
            ? previousBalance +
              (Number(row.receipt) || 0) -
              (Number(row.issue) || 0)
            : previousBalance;
          result.rows.push({ ...row, balance: hasTransaction ? balance : "" });
          return { balance, rows: result.rows };
        },
        { balance: beginningBalance, rows: [] },
      ).rows,
    [beginningBalance, rows],
  );

  useEffect(() => {
    try {
      if (isDirty)
        window.sessionStorage.setItem(
          draftStorageKey,
          JSON.stringify({
            itemName: item.name,
            rows,
            beginningBalance,
            isDirty,
          }),
        );
      else window.sessionStorage.removeItem(draftStorageKey);
    } catch {
      /* Keep the stock card usable when browser storage is unavailable. */
    }
  }, [draftStorageKey, item.name, rows, beginningBalance, isDirty]);

  const getUpdatedItem = useCallback(() => {
    const entries = rows
      .filter((row) => hasEntry(row))
      .map((row) => normalizeReceiptRow({
        ...row,
        date: row.date || defaultEntryDate(stockMonth, useSelectedMonth),
      }))
      .sort((left, right) =>
        toISODate(left.date).localeCompare(toISODate(right.date)),
      );
    const deliveries = entries
      .filter(
        (row) =>
          Number(row.receipt) > 0 || (row.reference && Number(row.issue) === 0),
      )
      .map((row) => ({
        date: row.date,
        qty: Number(row.receipt) || 0,
        vendor: row.party || "",
        createdAt: row.createdAt || "",
      }));
    const daily = entries.reduce((result, row) => {
      if (Number(row.issue) > 0) {
        const day = Number(row.date.slice(8, 10));
        if (day) result[day] = (Number(result[day]) || 0) + Number(row.issue);
      }
      return result;
    }, {});
    return {
      ...item,
      beginning: beginningBalance,
      deliveries,
      daily,
      stockCardEntries: entries,
    };
  }, [rows, stockMonth, useSelectedMonth, item, beginningBalance]);

  const clearDraft = useCallback(() => {
    try {
      window.sessionStorage.removeItem(draftStorageKey);
    } catch {
      /* Ignore unavailable storage. */
    }
    setIsDirty(false);
  }, [draftStorageKey]);

  const saveChanges = useCallback(async () => {
    if (!item.itemId || !item.lotId) {
      throw new Error("Save this item and lot to the database before editing its Stock Card.");
    }
    if (isSaving) throw new Error("The Stock Card is already being saved.");
    setIsSaving(true);
    setSaveMessage("");
    try {
      const updatedItem = getUpdatedItem();
      await requestJson("/api/inventory/save-stock-card.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
          section: returnSection,
          itemId: item.itemId,
          lotId: item.lotId,
          month: stockMonth,
          beginningBalanceScope: "item",
          beginningBalance,
          knownMovementIds: rows
            .map((row) => Number(row.movementId))
            .filter((id) => Number.isInteger(id) && id > 0),
          entries: updatedItem.stockCardEntries.map((row) => ({
            movementId: row.movementId || null,
            lotId: Number(row.lotId) || Number(item.lotId),
            date: toISODate(row.date),
            receipt: Number(row.receipt) || 0,
            issue: Number(row.issue) || 0,
            reference: row.reference || "",
            party: row.party || "",
            office: row.office || "",
            remarks: row.remarks || "",
            days: row.days || row.daysToConsume || "",
          })),
        }),
      });
      let freshItem = updatedItem;
      try {
        const refreshed = await requestJson(
          `/api/inventory/index.php?section=${returnSection}&month=${encodeURIComponent(stockMonth)}`,
        );
        freshItem = mapRegularDatabaseRows(refreshed.rows, stockMonth).find(
          (row) => Number(row.itemId) === Number(item.itemId),
        ) || updatedItem;
      } catch {
        setSaveMessage("Stock Card saved, but the refreshed inventory could not be loaded yet.");
      }
      setRows(getInitialRows(freshItem, stockMonth));
      setBeginningBalance(Number(freshItem.beginning) || 0);
      setIsDirty(false);
      clearDraft();
      setSaveMessage("Stock Card saved to MySQL.");
      announceInventoryDataChanged();
      return freshItem;
    } finally {
      setIsSaving(false);
    }
  }, [csrfToken, getUpdatedItem, returnSection, item.itemId, item.lotId, stockMonth, beginningBalance, rows, clearDraft, isSaving]);

  useEffect(() => {
    if (!registerStockCardActions) return undefined;
    registerStockCardActions({ isDirty, getUpdatedItem, clearDraft, saveChanges });
    return () => registerStockCardActions(null);
  }, [registerStockCardActions, isDirty, getUpdatedItem, clearDraft, saveChanges]);

  function updateCell(index, key, value) {
    setSaveMessage("");
    setIsDirty(true);
    setRows((current) => {
      const next = current.map((row, rowIndex) =>
        rowIndex === index
          ? {
              ...row,
              date:
                row.date || value !== ""
                  ? row.date || defaultEntryDate(stockMonth, useSelectedMonth)
                  : "",
              createdAt: new Date().toISOString(),
              [key]: value,
              ...(key === "issue" && Number(row.issue) > 0 && (value === "" || Number(value) === 0)
                ? { reference: "", office: "", party: "", remarks: "", days: "" }
                : {}),
              ...(key === "receipt" && Number(row.receipt) > 0 && (value === "" || Number(value) === 0)
                ? { reference: "", party: "", office: "", remarks: "", days: "" }
                : {}),
            }
          : row,
      );
      if (index === next.length - 1 && hasEntry(next[index]))
        next.push({
          date: "",
          reference: "",
          receipt: "",
          issue: "",
          office: "",
          days: "",
        });
      return next;
    });
  }

  async function returnToInventory() {
    try {
      // Persist edits for saved items before returning so the inventory form
      // and Stock Card both reopen from the same database balances. Unsaved
      // items still return their draft to the item form, where they can be
      // created together with the item.
      const canSaveToDatabase = Boolean(item.itemId && item.lotId);
      const updatedItem = isDirty
        ? canSaveToDatabase
          ? await saveChanges()
          : getUpdatedItem()
        : null;
      if (isDirty && !canSaveToDatabase) clearDraft();
      onBack(updatedItem);
    } catch (cause) {
      const message = cause.message || "Could not save this Stock Card.";
      setSaveMessage(message);
    }
  }

  return (
    <div className="section-page-content stock-card-page">
      <div className="stock-card-view-actions">
        <button
          className="stock-card-back-button"
          type="button"
          onClick={returnToInventory}
          disabled={isSaving}
        >
          ← {backLabel}
        </button>
        <button
          className="stock-card-print-button"
          type="button"
          onClick={() => window.print()}
        >
          Print card
        </button>
      </div>
      <section
        className="dashboard-card stock-card-sheet"
        aria-label="Editable stock card"
      >
        <div className="stock-card-sheet-heading">
          <div className="stock-card-main-title">STOCK CARD</div>
          <div className="stock-card-stock-no">
            <span>Stock No.:</span>
            <strong>{item.no}</strong>
          </div>
          <div className="stock-card-item-name">{item.name}</div>
          <div className="stock-card-description">
            <span>Description:</span>
            <strong>{item.category || item.other || ""}</strong>
          </div>
          <div className="stock-card-reorder">
            <span>Re-order Point</span>
            <strong>—</strong>
          </div>
          <div className="stock-card-unit-measure">
            <span>Unit of Measurement:</span>
            <strong>{item.unit || ""}</strong>
          </div>
        </div>
        <div className="stock-card-table-scroll">
          <table className="stock-card-table">
            <colgroup>
              <col className="stock-card-col-date" />
              <col className="stock-card-col-reference" />
              <col className="stock-card-col-receipt" />
              <col className="stock-card-col-issue" />
              <col className="stock-card-col-office" />
              <col className="stock-card-col-balance" />
              <col className="stock-card-col-days" />
            </colgroup>
            <thead>
              <tr className="stock-card-groups">
                <th rowSpan="2">Date</th>
                <th rowSpan="2">Reference</th>
                <th colSpan="1">Receipt</th>
                <th colSpan="2">Issuance</th>
                <th colSpan="1">Balance</th>
                <th rowSpan="2">No. of Days to Consume</th>
              </tr>
              <tr>
                <th>Qty.</th>
                <th>Qty.</th>
                <th>Office</th>
                <th>Qty.</th>
              </tr>
            </thead>
            <tbody>
              {historicalPeriods.map(({ period, beginning, entries }) => {
                let balance = beginning;
                return (
                  <Fragment key={period}>
                    <tr className="stock-card-history-opening-row">
                      <td>
                        {beginning > 0
                          ? displayDate(openingDateForPeriod(period))
                          : ""}
                      </td>
                      <td>Beginning balance</td>
                      <td></td>
                      <td></td>
                      <td></td>
                      <td>{beginning || ""}</td>
                      <td></td>
                    </tr>
                    {entries.map((entry, index) => {
                      const receipt = Number(entry.receipt) || 0;
                      const issue = Number(entry.issue) || 0;
                      if (hasEntry({ ...entry, receipt, issue }))
                        balance += receipt - issue;
                      return (
                        <tr
                          className="stock-card-history-row"
                          key={`${period}-${index}`}
                        >
                          <td>{displayDate(entry.date)}</td>
                          <td>
                            {Number(entry.issue) > 0
                              ? entry.reference || ""
                              : Number(entry.receipt) > 0
                                ? entry.party || entry.reference || ""
                                : entry.reference || ""}
                          </td>
                          <td>{receipt || ""}</td>
                          <td>{issue || ""}</td>
                          <td>{Number(entry.issue) > 0 ? entry.office || "" : ""}</td>
                          <td>
                            {hasEntry({ ...entry, receipt, issue })
                              ? balance
                              : ""}
                          </td>
                          <td>{entry.days || ""}</td>
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
              <tr className="stock-card-opening-row">
                <td>
                  {beginningBalance > 0
                    ? displayDate(openingDateForItem(stockMonth, item))
                    : ""}
                </td>
                <td>Beginning balance</td>
                <td></td>
                <td></td>
                <td></td>
                <td>
                  {isCarryForwardPeriod(stockMonth) ? (
                    beginningBalance
                  ) : (
                    <input
                      aria-label="Beginning balance"
                      type="number"
                      min="0"
                      value={beginningBalance}
                      onChange={(event) => {
                        setSaveMessage("");
                        setBeginningBalance(Number(event.target.value) || 0);
                        setIsDirty(true);
                      }}
                    />
                  )}
                </td>
                <td></td>
              </tr>
              {sheetRows.map((row, index) => (
                <tr key={index}>
                  <td>{displayDate(row.date)}</td>
                  <td>
                    <input
                      aria-label={`Row ${index + 1} ${Number(row.receipt) > 0 ? "supplier" : "reference"}`}
                      value={Number(row.receipt) > 0 ? row.party || row.reference || "" : row.reference ?? ""}
                      onChange={(event) =>
                        updateCell(
                          index,
                          Number(row.receipt) > 0 ? "party" : "reference",
                          event.target.value,
                        )
                      }
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Row ${index + 1} receipt quantity`}
                      type="number"
                      min="0"
                      value={row.receipt ?? ""}
                      onChange={(event) =>
                        updateCell(index, "receipt", event.target.value)
                      }
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Row ${index + 1} issuance quantity`}
                      type="number"
                      min="0"
                      value={row.issue ?? ""}
                      onChange={(event) =>
                        updateCell(index, "issue", event.target.value)
                      }
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Row ${index + 1} office`}
                      value={Number(row.issue) > 0 ? row.office ?? "" : ""}
                      onChange={(event) =>
                        updateCell(index, "office", event.target.value)
                      }
                    />
                  </td>
                  <td>{row.balance}</td>
                  <td>
                    <input
                      aria-label={`Row ${index + 1} days to consume`}
                      value={row.days ?? ""}
                      onChange={(event) =>
                        updateCell(index, "days", event.target.value)
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer className="stock-card-sheet-footer">
          <span className="stock-card-save-status" role="status">{saveMessage}</span>
          <span className="stock-card-prepared-by">
            Prepared by: <strong>{preparedBy}</strong>
            {preparedByPosition && <b>{preparedByPosition}</b>}
          </span>
        </footer>
      </section>
    </div>
  );
}
