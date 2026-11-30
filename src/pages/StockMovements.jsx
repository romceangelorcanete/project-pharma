import { useEffect, useMemo, useState } from "react";
import MDYDateInput from "../components/MDYDateInput.jsx";
import MonthYearPicker from "../components/MonthYearPicker.jsx";
import useInventoryRows, {
  persistInventoryRows,
} from "../hooks/useInventoryRows.js";
import { calculateInventoryTotals } from "../utils/inventoryCalculations.js";
import { reconcileStockCardEntries } from "../utils/stockCardEntries.js";
import formatDateMDY from "../utils/formatDateMDY.js";
import {
  readSampleStockMovements,
  sampleStockMovementsEvent,
  sampleStockMovementsKey,
} from "../utils/sampleStockMovements.js";
import { sampleRegularRows } from "./RegularInventory.jsx";
import { sampleDonationRows } from "./DonationInventory.jsx";
import { sampleMhmapRows } from "./MhmapInventory.jsx";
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
          reference: transaction.party,
          receipt: transaction.quantity,
          issue: 0,
          office: "",
          days: "",
          createdAt: transaction.createdAt,
        }
      : {
          date: transaction.date,
          reference: transaction.reference,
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
      vendor: entry.reference || "",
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

export default function StockMovements({ stockMonth, onStockMonthChange }) {
  const [regular, setRegular] = useInventoryRows(
    "regular",
    sampleRegularRows,
    stockMonth,
  );
  const [donation, setDonation] = useInventoryRows(
    "donation",
    sampleDonationRows,
    stockMonth,
  );
  const [mhmap, setMhmap] = useInventoryRows(
    "mhmap",
    sampleMhmapRows,
    stockMonth,
  );
  const inventories = {
    regular: { rows: regular, setRows: setRegular },
    donation: { rows: donation, setRows: setDonation },
    mhmap: { rows: mhmap, setRows: setMhmap },
  };
  const [movements, setMovements] = useState(readSampleStockMovements);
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
  const activeInventory = inventories[form.section];
  const selectedItem =
    activeInventory.rows.find((item) => idFor(item) === form.item) ||
    activeInventory.rows[0];
  const monthlyMovements = useMemo(
    () =>
      movements
        .filter((movement) => movement.date?.startsWith(`${stockMonth}-`))
        .filter((movement) =>
          `${movement.itemName} ${movement.party} ${movement.reference}`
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
    if (selectedItem && form.item !== idFor(selectedItem))
      setForm((current) => ({ ...current, item: idFor(selectedItem) }));
  }, [selectedItem, form.item]);
  useEffect(
    () =>
      setForm((current) => ({ ...current, date: dateForMonth(stockMonth) })),
    [stockMonth],
  );
  useEffect(() => {
    const sync = () => setMovements(readSampleStockMovements());
    window.addEventListener("storage", sync);
    window.addEventListener(sampleStockMovementsEvent, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(sampleStockMovementsEvent, sync);
    };
  }, []);
  function changeField(field, value) {
    setError("");
    setForm((current) => ({
      ...current,
      [field]: value,
      ...(field === "section" ? { item: "" } : {}),
    }));
  }

  function saveMovement(event) {
    event.preventDefault();
    setError("");
    const quantity = Number(form.quantity);
    if (
      !selectedItem ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      !form.date.startsWith(`${stockMonth}-`)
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
      date: form.date,
      quantity,
      party: form.party.trim(),
      reference: form.reference.trim(),
      remarks: form.remarks.trim(),
      createdAt: currentTimestamp(),
    };

    let updatedItem;
    try {
      updatedItem = updateItemWithMovement(
        selectedItem,
        stockMonth,
        transaction,
      );
    } catch (cause) {
      setError(cause.message);
      return;
    }

    const inventory = inventories[form.section];
    const updatedRows = inventory.rows.map((item) =>
      idFor(item) === idFor(selectedItem) ? updatedItem : item,
    );
    inventory.setRows(updatedRows);
    persistInventoryRows(form.section, stockMonth, updatedRows);

    const nextMovements = [transaction, ...movements];
    setMovements(nextMovements);
    try {
      window.localStorage.setItem(
        sampleStockMovementsKey,
        JSON.stringify(nextMovements),
      );
    } catch {
      /* Keep the updated inventory usable if storage is full. */
    }
    window.dispatchEvent(new CustomEvent(sampleStockMovementsEvent));
    setForm((current) => ({
      ...current,
      quantity: "",
      reference: "",
      remarks: "",
    }));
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
              Record stock received or issued and update the matching inventory
              and Stock Card.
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
              value={form.date}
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
                    <td>{movement.remarks || "—"}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="stock-movements-empty" colSpan="8">
                    No stock movements for this month.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="stock-movements-footer">
          Sample data is saved in this browser and is not connected to a
          database.
        </footer>
      </section>
    </div>
  );
}
