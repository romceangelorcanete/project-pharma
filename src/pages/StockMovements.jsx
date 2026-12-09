import { useEffect, useMemo, useState } from "react";
import MDYDateInput from "../components/MDYDateInput.jsx";
import MonthYearPicker from "../components/MonthYearPicker.jsx";
import useInventoryRows from "../hooks/useInventoryRows.js";
import { calculateInventoryTotals } from "../utils/inventoryCalculations.js";
import { reconcileStockCardEntries } from "../utils/stockCardEntries.js";
import formatDateMDY from "../utils/formatDateMDY.js";
import { requestJson } from "../services/api.js";
import mapRegularDatabaseRows from "../utils/mapRegularDatabaseRows.js";
import { announceInventoryDataChanged, subscribeInventoryDataChanged } from "../utils/inventorySync.js";
import "./StockMovements.css";

const weeks = ["1-7", "8-14", "15-21", "22-28", "29-31"];
const sections = [
  { id: "regular", label: "Regular Stocks" },
  { id: "donation", label: "Donation" },
  { id: "mhmap", label: "MHMAP" },
];

function idFor(item) {
  return `${item.no}::${item.name}`;
}

function createMovementId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
}

function currentTimestamp() {
  return new Date().toISOString();
}

function dateForMonth(period) {
  const [year, month] = period.split("-").map(Number);
  const day = Math.min(
    new Date().getDate(),
    new Date(year, month, 0).getDate(),
  );
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function toISODate(value = "") {
  const date = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const match = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return match
    ? `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`
    : "";
}

function updateItemWithMovement(item, period, transaction) {
  const priorEntries = item.stockCardEntries?.length
    ? item.stockCardEntries
        .map((entry) => ({ ...entry, date: toISODate(entry.date) }))
        .filter((entry) => entry.date.startsWith(`${period}-`))
    : reconcileStockCardEntries(item, period);
  const movementEntry =
    transaction.type === "in"
      ? {
          date: transaction.date,
          reference: transaction.reference || "",
          party: transaction.party || "",
          receipt: transaction.quantity,
          issue: 0,
          office: "",
          days: "",
          createdAt: transaction.createdAt,
        }
      : {
          date: transaction.date,
          reference: transaction.reference,
          party: "",
          receipt: 0,
          issue: transaction.quantity,
          office: transaction.party,
          days: "",
          createdAt: transaction.createdAt,
        };
  const stockCardEntries = [...priorEntries, movementEntry].sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  let balance = Number(item.beginning) || 0;
  for (const entry of stockCardEntries) {
    balance += (Number(entry.receipt) || 0) - (Number(entry.issue) || 0);
    if (balance < 0)
      throw new Error(
        `Not enough stock on ${formatDateMDY(entry.date)}. The balance cannot go below zero.`,
      );
  }

  const deliveries = stockCardEntries
    .filter(
      (entry) =>
        Number(entry.receipt) > 0 ||
        (entry.reference && Number(entry.issue) === 0),
    )
    .map((entry) => ({
      date: entry.date,
      qty: Number(entry.receipt) || 0,
      vendor: entry.party || "",
      createdAt: entry.createdAt || "",
    }));
  const daily = stockCardEntries.reduce((byDay, entry) => {
    if (Number(entry.issue) > 0) {
      const day = Number(entry.date.slice(-2));
      byDay[day] = (Number(byDay[day]) || 0) + Number(entry.issue);
    }
    return byDay;
  }, {});
  const daysInMonth = new Date(
    Number(period.slice(0, 4)),
    Number(period.slice(5, 7)),
    0,
  ).getDate();
  const totals = calculateInventoryTotals(
    { ...item, deliveries, daily },
    weeks,
    daysInMonth,
  );
  return { ...item, deliveries, daily, stockCardEntries, ...totals };
}

export default function StockMovements({ csrfToken, stockMonth, onStockMonthChange }) {
  const [regular, setRegular] = useInventoryRows("regular", stockMonth);
  const [donation, setDonation] = useInventoryRows("donation", stockMonth);
  const [mhmap, setMhmap] = useInventoryRows("mhmap", stockMonth);
  const inventories = {
    regular: { rows: regular, setRows: setRegular },
    donation: { rows: donation, setRows: setDonation },
    mhmap: { rows: mhmap, setRows: setMhmap },
  };
  const [movements, setMovements] = useState([]);
  const [form, setForm] = useState(() => ({
    section: "regular",
    item: "",
    type: "in",
    date: dateForMonth(stockMonth),
    quantity: "",
    party: "",
    reference: "",
    remarks: "",
  }));
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [editingRemarkId, setEditingRemarkId] = useState(null);
  const [remarkDraft, setRemarkDraft] = useState("");
  const [savingRemark, setSavingRemark] = useState(false);
  const [loadedRequestKey, setLoadedRequestKey] = useState(null);
  const [databaseLoaded, setDatabaseLoaded] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const requestKey = `${stockMonth}:${refreshToken}`;
  const loading = loadedRequestKey !== requestKey;
  const activeInventory = inventories[form.section];
  const selectedItem =
    activeInventory.rows.find((item) => idFor(item) === form.item) ||
    activeInventory.rows[0];
  const movementDate = form.date.startsWith(`${stockMonth}-`)
    ? form.date
    : dateForMonth(stockMonth);
  const monthlyMovements = useMemo(
    () =>
      movements
        .filter((movement) => movement.date?.startsWith(`${stockMonth}-`))
        .filter((movement) =>
          `${movement.itemName} ${movement.party} ${movement.reference} ${movement.remarks}`
            .toLowerCase()
            .includes(search.trim().toLowerCase()),
        )
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            String(b.createdAt).localeCompare(String(a.createdAt)),
        ),
    [movements, search, stockMonth],
  );

  useEffect(() => {
    let active = true;
    Promise.all([
      ...sections.map((section) => requestJson(
        `/api/inventory/index.php?section=${section.id}&month=${encodeURIComponent(stockMonth)}`,
      )),
      ...sections.map((section) => requestJson(
        `/api/inventory/movements.php?section=${section.id}&month=${encodeURIComponent(stockMonth)}`,
      )),
    ])
      .then((results) => {
        if (!active) return;
        const inventoryResults = results.slice(0, sections.length);
        const setRowsBySection = { regular: setRegular, donation: setDonation, mhmap: setMhmap };
        sections.forEach((section, index) => {
          const databaseRows = mapRegularDatabaseRows(inventoryResults[index].rows, stockMonth);
          setRowsBySection[section.id](databaseRows);
        });
        setMovements(results.slice(sections.length).flatMap((result) => result.rows));
        setDatabaseLoaded(true);
        setError("");
      })
      .catch((cause) => {
        if (active) {
          setDatabaseLoaded(false);
          setError(cause.message);
        }
      })
      .finally(() => {
        if (active) setLoadedRequestKey(requestKey);
      });
    return () => { active = false; };
  }, [stockMonth, setRegular, setDonation, setMhmap, refreshToken, requestKey]);
  useEffect(() => subscribeInventoryDataChanged(() => setRefreshToken((value) => value + 1)), []);
  function changeField(field, value) {
    setError("");
    setForm((current) => ({
      ...current,
      [field]: value,
      ...(field === "section" ? { item: "" } : {}),
    }));
  }

  async function saveMovement(event) {
    event.preventDefault();
    setError("");
    const quantity = Number(form.quantity);
    if (
      !selectedItem ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      !movementDate.startsWith(`${stockMonth}-`)
    ) {
      setError(
        "Select an item, a date in the selected month, and a quantity greater than zero.",
      );
      return;
    }
    if (!form.party.trim()) {
      setError(
        form.type === "in"
          ? "Enter the supplier or source."
          : "Enter the receiving office or person.",
      );
      return;
    }
    const transaction = {
      id: createMovementId(),
      section: form.section,
      type: form.type,
      itemNo: selectedItem.no,
      itemName: selectedItem.name,
      date: movementDate,
      quantity,
      party: form.party.trim(),
      reference: form.reference.trim(),
      remarks: form.remarks.trim(),
      createdAt: currentTimestamp(),
    };

    try {
      updateItemWithMovement(
        selectedItem,
        stockMonth,
        transaction,
      );
    } catch (cause) {
      setError(cause.message);
      return;
    }
    if (!selectedItem.lotId) {
      setError("This item has no saved lot in the database yet. Add it through Regular Inventory first.");
      return;
    }
    try {
      await requestJson("/api/inventory/movements.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
          section: form.section,
          lotId: selectedItem.lotId,
          type: form.type,
          date: movementDate,
          quantity,
          party: form.party.trim(),
          reference: form.reference.trim(),
          remarks: form.remarks.trim(),
        }),
      });
      const [inventoryResult, movementResult] = await Promise.all([
        requestJson(`/api/inventory/index.php?section=${form.section}&month=${encodeURIComponent(stockMonth)}`),
        requestJson(`/api/inventory/movements.php?section=${form.section}&month=${encodeURIComponent(stockMonth)}`),
      ]);
      inventories[form.section].setRows(mapRegularDatabaseRows(inventoryResult.rows, stockMonth));
      setMovements((current) => [
        ...current.filter((movement) => movement.section !== form.section),
        ...movementResult.rows,
      ]);
      announceInventoryDataChanged();
    } catch (cause) {
      setError(cause.message);
      return;
    }
    setForm((current) => ({
      ...current,
      quantity: "",
      reference: "",
      remarks: "",
    }));
  }

  async function reverseMovement(movement) {
    const reason = window.prompt(
      `Reason for voiding this ${movement.type === "in" ? "stock-in" : "stock-out"} of ${movement.quantity} for ${movement.itemName}:`,
    );
    if (reason === null) return;
    if (!reason.trim()) {
      setError("Enter a reason before reversing a movement.");
      return;
    }
    setError("");
    try {
      await requestJson("/api/inventory/void-movement.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ id: movement.id, reason: reason.trim() }),
      });
      const [inventoryResult, ...movementResults] = await Promise.all([
        requestJson(`/api/inventory/index.php?section=${movement.section}&month=${encodeURIComponent(stockMonth)}`),
        ...sections.map((section) => requestJson(
          `/api/inventory/movements.php?section=${section.id}&month=${encodeURIComponent(stockMonth)}`,
        )),
      ]);
      inventories[movement.section].setRows(mapRegularDatabaseRows(inventoryResult.rows, stockMonth));
      setMovements(movementResults.flatMap((result) => result.rows));
      announceInventoryDataChanged();
    } catch (cause) {
      setError(cause.message);
    }
  }

  function beginEditRemark(movement) {
    setError("");
    setEditingRemarkId(movement.id);
    setRemarkDraft(movement.remarks || "");
  }

  async function saveMovementRemark(movement) {
    if (savingRemark) return;
    setSavingRemark(true);
    setError("");
    try {
      const result = await requestJson("/api/inventory/update-movement-remarks.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ id: movement.id, remarks: remarkDraft.trim() }),
      });
      setMovements((current) => current.map((entry) =>
        entry.id === movement.id ? { ...entry, remarks: result.remarks } : entry,
      ));
      setEditingRemarkId(null);
      setRemarkDraft("");
      announceInventoryDataChanged();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSavingRemark(false);
    }
  }

  return (
    <div className="section-page-content stock-movements-page">
      <section
        className="dashboard-card stock-movements-card"
        aria-labelledby="stock-movements-title"
      >
        <header className="stock-movements-heading">
          <div>
            <span className="ledger-kicker">E-STOCK / TRANSACTIONS</span>
            <h2 id="stock-movements-title">Stock Movements</h2>
            <p>
              {loading
                ? "Loading database movements…"
                : "Record stock received or issued and update the matching inventory and Stock Card."}
            </p>
          </div>
          <label className="stock-movements-period">
            <span>Month</span>
            <MonthYearPicker value={stockMonth} onChange={onStockMonthChange} />
          </label>
        </header>
        <form className="stock-movement-form" onSubmit={saveMovement}>
          <label>
            Inventory Section
            <select
              value={form.section}
              onChange={(event) => changeField("section", event.target.value)}
            >
              {sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Movement Type
            <select
              value={form.type}
              onChange={(event) => changeField("type", event.target.value)}
            >
              <option value="in">Stock In</option>
              <option value="out">Stock Out</option>
            </select>
          </label>
          <label>
            Item
            <select
              value={selectedItem ? idFor(selectedItem) : ""}
              onChange={(event) => changeField("item", event.target.value)}
              required
            >
              {activeInventory.rows.map((item) => (
                <option key={idFor(item)} value={idFor(item)}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <MDYDateInput
              value={movementDate}
              onChange={(value) => changeField("date", value)}
            />
          </label>
          <label>
            Quantity
            <input
              type="number"
              min="1"
              step="1"
              value={form.quantity}
              onChange={(event) => changeField("quantity", event.target.value)}
              placeholder="0"
              required
            />
          </label>
          <label>
            {form.type === "in" ? "Supplier / Source" : "Receiving Office"}
            <input
              value={form.party}
              onChange={(event) => changeField("party", event.target.value)}
              placeholder={
                form.type === "in" ? "Supplier name" : "Office or person"
              }
              required
            />
          </label>
          <label>
            Reference
            <input
              value={form.reference}
              onChange={(event) => changeField("reference", event.target.value)}
              placeholder="Optional reference"
            />
          </label>
          <label>
            Remarks
            <input
              value={form.remarks}
              onChange={(event) => changeField("remarks", event.target.value)}
              placeholder="Optional notes"
            />
          </label>
          <div className="stock-movement-actions">
            {error && <p role="alert">{error}</p>}
            <button className="regular-add-item-button" type="submit">
              Save Movement
            </button>
          </div>
        </form>
        <div className="stock-movements-history-heading">
          <div>
            <h3>Transaction History</h3>
            <p>{monthlyMovements.length} movements</p>
          </div>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search movements"
            aria-label="Search movements"
          />
        </div>
        <div className="stock-movements-table-scroll">
          <table className="stock-movements-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Section</th>
                <th>Item</th>
                <th>Type</th>
                <th>Quantity</th>
                <th>Supplier / Office</th>
                <th>Reference</th>
                <th>Remarks</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {monthlyMovements.length ? (
                monthlyMovements.map((movement) => (
                  <tr key={movement.id}>
                    <td>{formatDateMDY(movement.date)}</td>
                    <td>
                      {sections.find(
                        (section) => section.id === movement.section,
                      )?.label || movement.section}
                    </td>
                    <td>{movement.itemName}</td>
                    <td>
                      <span
                        className={`stock-movement-badge stock-movement-badge-${movement.type}`}
                      >
                        {movement.type === "in" ? "Stock In" : "Stock Out"}
                      </span>
                    </td>
                    <td>{movement.quantity}</td>
                    <td>{movement.party}</td>
                    <td>{movement.reference || "—"}</td>
                    <td>
                      {editingRemarkId === movement.id ? (
                        <div className="stock-movement-remark-editor">
                          <input
                            autoFocus
                            aria-label={`Remarks for ${movement.itemName}`}
                            value={remarkDraft}
                            maxLength={5000}
                            disabled={savingRemark}
                            placeholder="Optional notes"
                            onChange={(event) => setRemarkDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                saveMovementRemark(movement);
                              }
                              if (event.key === "Escape") {
                                setEditingRemarkId(null);
                                setRemarkDraft("");
                              }
                            }}
                          />
                        </div>
                      ) : (
                        movement.remarks === "Entered directly in inventory table"
                          ? "—"
                          : movement.remarks || "—"
                      )}
                    </td>
                    <td>
                      {editingRemarkId === movement.id ? (
                        <div className="stock-movement-action-editor">
                          <button
                            className="stock-movement-save-remark-button"
                            type="button"
                            disabled={savingRemark}
                            onClick={() => saveMovementRemark(movement)}
                          >
                            {savingRemark ? "Saving…" : "Save"}
                          </button>
                          <button
                            className="stock-movement-cancel-remark-button"
                            type="button"
                            disabled={savingRemark}
                            onClick={() => {
                              setEditingRemarkId(null);
                              setRemarkDraft("");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            className="stock-movement-edit-remark-button"
                            type="button"
                            onClick={() => beginEditRemark(movement)}
                          >
                            Edit remarks
                          </button>
                          <button
                            className="stock-movement-reverse-button"
                            type="button"
                            onClick={() => reverseMovement(movement)}
                          >
                            Void movement
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="stock-movements-empty" colSpan="9">
                    No stock movements for this month.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="stock-movements-footer">
          {loading
            ? "Loading inventory and movement history from MySQL…"
            : databaseLoaded
              ? "Live data · inventory and movement history loaded from MySQL."
              : "Database data could not be loaded. Check the connection and try again."}
        </footer>
      </section>
    </div>
  );
}
