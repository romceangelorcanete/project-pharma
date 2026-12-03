import { useEffect, useState } from "react";
import MonthlyStockCard from "../components/MonthlyStockCard.jsx";
import MDYDateInput from "../components/MDYDateInput.jsx";
import ExportEstockButton from "../components/ExportEstockButton.jsx";
import { getRegularDropdownOptions } from "./regularDropdownOptions.js";
import useInventoryRows, {
  persistInventoryRows,
} from "../hooks/useInventoryRows.js";
import { calculateInventoryTotals } from "../utils/inventoryCalculations.js";
import { reconcileStockCardEntries, timestampChangedDailyIssues } from "../utils/stockCardEntries.js";
import { requestJson } from "../services/api.js";
import { mapRegularDatabaseRows } from "./RegularInventory.jsx";
import "./RegularInventory.css";
import "./DonationInventory.css";
import "./MhmapInventory.css";

function inferUnit(name) {
  const normalized = name.toLowerCase();
  if (/\btablet\b/.test(normalized)) return "tablet";
  if (/\bcapsule\b/.test(normalized)) return "capsule";
  if (/\bsyrup\b/.test(normalized)) return "syrup";
  if (/\bbottle\b/.test(normalized)) return "bottle";
  if (/\bamp(?:ule)?\b/.test(normalized)) return "ampule";
  return "";
}

export const sampleMhmapRows = [
  {
    no: 1,
    name: "Carbamazepine 200mg tablet",
    expiry: "",
    lot: "PH21-79\n20072773",
    beginning: 0,
    deliveries: [
      { date: "7/10/2025", qty: 100, vendor: "NO PAPERS" },
      { date: "12/12/2025", qty: 100, vendor: "" },
    ],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 2,
    name: "Chlorpromazine HCl 200mg tablet",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 3,
    name: "Clozapine 100mg tablet",
    expiry: "2/1/2027",
    lot: "B344K015",
    beginning: 0,
    deliveries: [
      { date: "5/19/2025", qty: 100, vendor: "" },
      { date: "11/30/2025", qty: 550, vendor: "" },
    ],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 4,
    name: "Diphenhydramine HCl 50mg/ml, 1ml ampule",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 5,
    name: "Donepezil HCl 10mg tablet",
    expiry: "07/01/2027",
    lot: "BZ01K010",
    beginning: 100,
    deliveries: [{ date: "12/15/2025", qty: 100, vendor: "DOHCLCHD" }],
    daily: {},
    ending: 100,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 6,
    name: "Escitalopram oxalate 10mg tablet",
    expiry: "",
    lot: "",
    beginning: 73,
    deliveries: [],
    daily: {},
    ending: 73,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 7,
    name: "Fluoxetine 20mg capsule",
    expiry: "2/1/2027",
    lot: "PH-2519",
    beginning: 0,
    deliveries: [{ date: "3/10/2026", qty: 150, vendor: "DOHCLHD" }],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 8,
    name: "Fluphenazine Decanoate 25mg/ml, 1ml amp",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 9,
    name: "Haloperidol 5mg tablet",
    expiry: "11/30/2027",
    lot: "CFB24004",
    beginning: 88,
    deliveries: [{ date: "7/15/2026", qty: 100, vendor: "BPHO" }],
    daily: {},
    ending: 88,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 10,
    name: "Haloperidol 5mg/ml 1ml solution for injection ampule",
    expiry: "11/30/2027",
    lot: "243532",
    beginning: 3,
    deliveries: [{ date: "7/15/2026", qty: 3, vendor: "BPHO" }],
    daily: {},
    ending: 3,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 11,
    name: "Lamotrigine 100mg tablet",
    expiry: "12/2028",
    lot: "B662L006",
    beginning: 90,
    deliveries: [{ date: "12/15/2025", qty: 90, vendor: "DOHCLCHD" }],
    daily: {},
    ending: 90,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 12,
    name: "Lithium Carbonate 450mg tablet",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 13,
    name: "Memantine HCl 10mg tablet",
    expiry: "05/31/2027",
    lot: "BDMGL004\nHYT2402",
    beginning: 0,
    deliveries: [{ date: "12/15/2025", qty: 290, vendor: "DOHCLCHD" }],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 14,
    name: "Olanzapine HCl 10mg tablet",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 15,
    name: "Quetiapine fumarate 200mg tablet",
    expiry: "9/1/2026",
    lot: "BUX2303",
    beginning: 0,
    deliveries: [{ date: "6/5/2026", qty: 300, vendor: "NCMH" }],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 16,
    name: "Risperidone 2mg tablet",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 17,
    name: "Sertraline 50mg tablet",
    expiry: "10/2026",
    lot: "",
    beginning: 0,
    deliveries: [{ date: "7/15/2026", qty: 631, vendor: "BPHO" }],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 18,
    name: "Valproic acid 250mg tablet",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 19,
    name: "Valproic acid 500mg tablet",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
  {
    no: 20,
    name: "Valproic acid 250mg/5ml syrup, 120ml bottle",
    expiry: "",
    lot: "",
    beginning: 0,
    deliveries: [],
    daily: {},
    ending: 0,
    monthly: 0,
    weekly: [0, 0, 0, 0, 0],
  },
].map((item) => ({ ...item, unit: inferUnit(item.name) }));

const mhmapWeeklyRanges = ["1-7", "8-14", "15-21", "22-28", "29-31"];
const todayDateInput = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
};
const blankDelivery = () => ({
  date: todayDateInput(),
  qty: "",
  vendor: "",
  createdAt: "",
});
const blankForm = () => ({
  name: "",
  unit: "",
  expiryDates: [""],
  lotNumbers: [""],
  beginning: "",
  deliveries: [blankDelivery()],
  daily: {},
  stockCardEntries: [],
  ending: "",
  monthly: "",
  weekly: ["", "", "", "", ""],
});

function dateToInput(value = "") {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return match
    ? `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`
    : value;
}

function dateToStockValue(value = "") {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${Number(match[2])}/${Number(match[3])}/${match[1]}` : value;
}

function expiryToInput(value = "") {
  const match = value.match(/^(\d{1,2})\/(\d{4})$/);
  if (match) return `${match[2]}-${match[1].padStart(2, "0")}-01`;
  return dateToInput(value);
}

function expiryToStock(value = "") {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  return match[3] === "01"
    ? `${match[2]}/${match[1]}`
    : `${Number(match[2])}/${Number(match[3])}/${match[1]}`;
}

export default function MhmapInventory({
  csrfToken,
  stockMonth,
  onStockMonthChange,
  monthLabel,
  onOpenStockCard,
  registerStockCardReturnUpdater,
  preparedBy,
  preparedByPosition,
}) {
  const inventoryType = "mhmap";
  const initialRows = sampleMhmapRows;
  const weeklyRanges = mhmapWeeklyRanges;
  const daysInMonth = new Date(
    Number(stockMonth.slice(0, 4)),
    Number(stockMonth.slice(5, 7)),
    0,
  ).getDate();
  const pageLabel = "MHMAP";
  const pageClass = "mhmap-inventory-page";
  const sectionId = "mhmap";
  const [rows, setRows] = useInventoryRows(sectionId, initialRows, stockMonth);
  const [databaseError, setDatabaseError] = useState("");
  const [databaseLoading, setDatabaseLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setDatabaseLoading(true);
    requestJson(`/api/inventory/index.php?section=${sectionId}&month=${encodeURIComponent(stockMonth)}`)
      .then((result) => {
        if (!active) return;
        setRows(mapRegularDatabaseRows(result.rows, stockMonth));
        setDatabaseError("");
      })
      .catch((error) => { if (active) setDatabaseError(error.message); })
      .finally(() => { if (active) setDatabaseLoading(false); });
    return () => { active = false; };
  }, [sectionId, stockMonth, setRows]);
  const draftStorageKey = `pharma-inventory-form-draft:${sectionId}:${stockMonth}`;
  const [savedFormDraft] = useState(() => {
    try {
      return JSON.parse(
        window.sessionStorage.getItem(draftStorageKey) || "null",
      );
    } catch {
      return null;
    }
  });
  const [search, setSearch] = useState("");
  const [unitFilter, setUnitFilter] = useState("all");
  const [sort, setSort] = useState("default");
  const [itemFormOpen, setItemFormOpen] = useState(() =>
    Boolean(savedFormDraft?.open),
  );
  const [editingNo, setEditingNo] = useState(
    () => savedFormDraft?.editingNo ?? null,
  );
  const [itemForm, setItemForm] = useState(
    () => savedFormDraft?.itemForm || blankForm(),
  );
  const calculatedTotals = calculateInventoryTotals(
    itemForm,
    weeklyRanges,
    daysInMonth,
  );
  useEffect(() => {
    try {
      if (itemFormOpen)
        window.sessionStorage.setItem(
          draftStorageKey,
          JSON.stringify({ open: true, editingNo, itemForm }),
        );
      else window.sessionStorage.removeItem(draftStorageKey);
    } catch {
      /* Keep the form usable when browser storage is unavailable. */
    }
  }, [draftStorageKey, itemFormOpen, editingNo, itemForm]);
  useEffect(() => {
    if (!registerStockCardReturnUpdater) return undefined;
    const updateDraft = (updated) => {
      const beginning = Number(updated.beginning) || 0;
      const formDeliveries = updated.deliveries.map((delivery) => ({
        date: dateToInput(delivery.date),
        qty: Number(delivery.qty) || 0,
        vendor: delivery.vendor || "",
        createdAt: delivery.createdAt || "",
      }));
      const deliveries = formDeliveries.map((delivery) => ({
        ...delivery,
        date: dateToStockValue(delivery.date),
      }));
      const daily = Object.fromEntries(
        Object.entries(updated.daily || {}).map(([day, qty]) => [
          day,
          Number(qty) || 0,
        ]),
      );
      const totals = calculateInventoryTotals(
        { ...itemForm, beginning, deliveries: formDeliveries, daily },
        weeklyRanges,
        daysInMonth,
      );
      const savedItem = {
        no:
          editingNo ??
          Math.max(0, ...rows.map((row) => Number(row.no) || 0)) + 1,
        name: itemForm.name.trim(),
        unit: itemForm.unit,
        expiry: itemForm.expiryDates
          .map((date) => expiryToStock(date))
          .filter(Boolean)
          .join("\n"),
        lot: itemForm.lotNumbers
          .map((lot) => lot.trim())
          .filter(Boolean)
          .join("\n"),
        beginning,
        deliveries,
        daily,
        stockCardEntries: updated.stockCardEntries,
        ending: totals.ending,
        monthly: totals.monthly,
        weekly: totals.weekly,
      };
      if (savedItem.name && editingNo !== null) {
        const nextRows =
          editingNo === null
            ? [...rows, savedItem]
            : rows.map((row) => (row.no === editingNo ? savedItem : row));
        persistInventoryRows(sectionId, stockMonth, nextRows);
        setRows(nextRows);
      }
      const nextForm = {
        ...itemForm,
        beginning,
        deliveries: formDeliveries,
        daily,
        stockCardEntries: updated.stockCardEntries,
        ending: totals.ending,
        monthly: totals.monthly,
        weekly: totals.weekly,
      };
      try {
        window.sessionStorage.setItem(
          draftStorageKey,
          JSON.stringify({ open: true, editingNo, itemForm: nextForm }),
        );
      } catch {
        /* Keep the edited form available for this session. */
      }
      setItemForm(nextForm);
    };
    registerStockCardReturnUpdater(updateDraft);
    return () => registerStockCardReturnUpdater(null);
  }, [
    registerStockCardReturnUpdater,
    setRows,
    draftStorageKey,
    itemForm,
    editingNo,
    rows,
    stockMonth,
    weeklyRanges,
    sectionId,
    daysInMonth,
  ]);
  const [dropdownOptions] = useState(getRegularDropdownOptions);
  const visibleRows = rows
    .filter((item) =>
      item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    )
    .filter((item) => unitFilter === "all" || item.unit === unitFilter)
    .sort((a, b) =>
      sort === "default"
        ? (Number(a.no) || 0) - (Number(b.no) || 0)
        : sort === "az"
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name),
    );

  function beginAddItem() {
    setEditingNo(null);
    setItemForm(blankForm());
    setItemFormOpen(true);
  }

  function beginEditItem(item) {
    setEditingNo(item.no);
    const expiryDates = String(item.expiry || "")
      .split("\n")
      .filter(Boolean)
      .map(expiryToInput);
    setItemForm({
      name: item.name || "",
      unit: item.unit || "",
      expiryDates: expiryDates.length ? expiryDates : [""],
      lotNumbers: String(item.lot || "")
        .split("\n")
        .filter(Boolean).length
        ? String(item.lot || "")
            .split("\n")
            .filter(Boolean)
        : [""],
      beginning: item.beginning ?? "",
      deliveries: item.deliveries?.length
        ? item.deliveries.map((delivery) => ({
            date: dateToInput(delivery.date || ""),
            qty: delivery.qty ?? "",
            vendor: delivery.vendor || "",
          createdAt: delivery.createdAt || "",
          }))
        : [blankDelivery()],
      daily: { ...(item.daily || {}) },
      stockCardEntries: item.stockCardEntries || [],
      ending: item.ending ?? "",
      monthly: item.monthly ?? "",
      weekly: weeklyRanges.map((_, index) => item.weekly?.[index] ?? 0),
    });
    setItemFormOpen(true);
  }

  function updateForm(key, value) {
    setItemForm((current) => ({ ...current, [key]: value }));
  }

  function updateLotNumber(index, value) {
    setItemForm((current) => ({
      ...current,
      lotNumbers: current.lotNumbers.map((lot, rowIndex) =>
        rowIndex === index ? value : lot,
      ),
    }));
  }

  async function saveItem(event) {
    event.preventDefault();
    setDatabaseError("");
    const lotNumbers = itemForm.lotNumbers.map((lot) => lot.trim()).filter(Boolean);
    const expiryDates = itemForm.expiryDates.map((date) => date.trim()).filter(Boolean);
    if (lotNumbers.length > 1 || expiryDates.length > 1) {
      setDatabaseError("For this first database test, enter one lot and one expiry date per item.");
      return;
    }
    const existingForEdit = rows.find((item) => item.no === editingNo);
    const normalizeDeliveries = (entries) => entries
      .filter((delivery) => Number(delivery.qty) > 0 || delivery.vendor.trim())
      .map((delivery) => `${dateToStockValue(delivery.date || "")}|${Number(delivery.qty) || 0}|${delivery.vendor.trim()}`)
      .sort();
    const normalizeDaily = (entries) => Object.entries(entries || {})
      .map(([day, quantity]) => [Number(day), Number(quantity) || 0])
      .filter(([, quantity]) => quantity > 0)
      .sort(([left], [right]) => left - right);
    const changedStockEntries = editingNo === null
      ? itemForm.deliveries.some((delivery) => Number(delivery.qty) > 0 || delivery.vendor.trim()) || Object.values(itemForm.daily).some((quantity) => Number(quantity) > 0)
      : JSON.stringify(normalizeDeliveries(itemForm.deliveries)) !== JSON.stringify(normalizeDeliveries(existingForEdit?.deliveries || [])) ||
        JSON.stringify(normalizeDaily(itemForm.daily)) !== JSON.stringify(normalizeDaily(existingForEdit?.daily || {}));
    if (changedStockEntries) {
      setDatabaseError("Change deliveries and daily consumption through Stock Movements so the ledger stays accurate.");
      return;
    }
    const beginning = Number(itemForm.beginning) || 0;
    const deliveries = itemForm.deliveries
      .filter(
        (delivery) =>
          (delivery.qty !== "" && delivery.qty != null) ||
          delivery.vendor.trim(),
      )
      .map((delivery) => ({
        date: dateToStockValue(delivery.date),
        qty: Number(delivery.qty) || 0,
        vendor: delivery.vendor.trim(),
        createdAt: delivery.createdAt || new Date().toISOString(),
      }));
    const daily = Object.fromEntries(
      Object.entries(itemForm.daily).map(([day, amount]) => [
        day,
        Number(amount) || 0,
      ]),
    );
    const calculatedTotals = calculateInventoryTotals(
      { ...itemForm, beginning, deliveries, daily },
      weeklyRanges,
      daysInMonth,
    );
    const newItem = {
      no:
        editingNo ??
        Math.max(0, ...rows.map((item) => Number(item.no) || 0)) + 1,
      name: itemForm.name.trim(),
      unit: itemForm.unit,
      expiry: itemForm.expiryDates
        .map((date) => expiryToStock(date))
        .filter(Boolean)
        .join("\n"),
      lot: itemForm.lotNumbers
        .map((lot) => lot.trim())
        .filter(Boolean)
        .join("\n"),
      beginning,
      deliveries,
      daily,
      stockCardEntries: timestampChangedDailyIssues(
        reconcileStockCardEntries(
          { ...itemForm, beginning, deliveries, daily },
          stockMonth,
        ),
        rows.find((item) => item.no === editingNo)?.daily,
        daily,
        stockMonth,
      ),
      ending: calculatedTotals.ending,
      monthly: calculatedTotals.monthly,
      weekly: calculatedTotals.weekly,
    };
    try {
      const existing = rows.find((item) => item.no === editingNo);
      if (editingNo !== null && (!existing?.itemId || !existing?.lotId)) {
        setDatabaseError("This item is missing its database item/lot reference.");
        return;
      }
      const savingExisting = editingNo !== null;
      const payload = {
        section: sectionId,
        month: stockMonth,
        name: newItem.name,
        unit: newItem.unit,
      };
      if (savingExisting) {
        Object.assign(payload, {
          itemId: existing.itemId,
          lotId: existing.lotId,
          lotNumber: lotNumbers[0] || "",
          expiryDate: expiryDates[0] || "",
          beginningBalance: beginning,
        });
      } else {
        Object.assign(payload, {
          lots: [{ lotNumber: lotNumbers[0] || "", expiryDate: expiryDates[0] || "", beginningBalance: beginning }],
        });
      }
      await requestJson(savingExisting ? "/api/inventory/update.php" : "/api/inventory/create.php", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify(payload),
      });
      const refreshed = await requestJson(`/api/inventory/index.php?section=${sectionId}&month=${encodeURIComponent(stockMonth)}`);
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
    } catch (error) {
      setDatabaseError(error.message);
      return;
    }
    setSearch("");
    setUnitFilter("all");
    setSort("default");
    setItemFormOpen(false);
    setEditingNo(null);
  }

  async function deleteItem() {
    const item = rows.find((row) => row.no === editingNo);
    if (!item?.itemId || !item?.lotId) {
      setDatabaseError("This item is missing its database item/lot reference.");
      return;
    }
    if (!window.confirm(`Permanently delete ${item.name}, all its lots, and its stock movement history? This cannot be undone.`)) return;
    try {
      await requestJson("/api/inventory/delete.php", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ section: sectionId, itemId: item.itemId }),
      });
      const refreshed = await requestJson(`/api/inventory/index.php?section=${sectionId}&month=${encodeURIComponent(stockMonth)}`);
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
      window.dispatchEvent(new CustomEvent("inventory:data-changed"));
      setItemFormOpen(false);
      setEditingNo(null);
    } catch (error) {
      setDatabaseError(error.message);
    }
  }

  function updateDelivery(index, key, value) {
    setItemForm((current) => ({
      ...current,
      deliveries: current.deliveries.map((delivery, rowIndex) =>
        rowIndex === index
          ? {
              ...delivery,
              [key]: value,
              createdAt: delivery.createdAt || new Date().toISOString(),
            }
          : delivery,
      ),
    }));
  }

  return (
    <div className={`section-page-content ${pageClass}`}>
      <section className="dashboard-card regular-ledger-card" id={sectionId}>
        <div className="ledger-heading">
          <div>
            <span className="ledger-kicker">
              E-STOCK / {pageLabel.toUpperCase()}
            </span>
            <h2>{pageLabel} Inventory</h2>
            <p>Monthly stock card · {monthLabel}</p>
          </div>
          <div className="ledger-actions">
            <span className="sample-indicator">
              <i /> {databaseLoading ? "Loading database" : databaseError ? "Database unavailable" : "Database"}
            </span>
          </div>
        </div>
        <div className="regular-inventory-actions">
          <span>{pageLabel} inventory · loaded from MySQL</span>
          <div className="regular-toolbar-actions">
            <ExportEstockButton
              rows={rows}
              preparedBy={preparedBy}
              preparedByPosition={preparedByPosition}
              activeSheet={inventoryType}
              stockMonth={stockMonth}
              disabled={databaseLoading}
            />
            <button
              className="regular-add-item-button"
              type="button"
              onClick={beginAddItem}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 4v12M4 10h12" />
              </svg>
              Add item
            </button>
          </div>
        </div>
        <div
          className="regular-tools"
          role="search"
          aria-label={`Filter ${pageLabel} inventory items`}
        >
          <label className="regular-search">
            <span className="sr-only">Search Items</span>
            <SearchIcon />
            <input
              type="search"
              placeholder="Search Items"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className="regular-select">
            <span>Unit of Measure</span>
            <select
              value={unitFilter}
              onChange={(event) => setUnitFilter(event.target.value)}
            >
              <option value="all">All units</option>
              {dropdownOptions.units.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
          </label>
          <div className="regular-sort">
            <span>Sort items</span>
            <div>
              <button
                type="button"
                className={sort === "az" ? "active" : ""}
                aria-pressed={sort === "az"}
                onClick={() => setSort("az")}
              >
                A to Z
              </button>
              <button
                type="button"
                className={sort === "za" ? "active" : ""}
                aria-pressed={sort === "za"}
                onClick={() => setSort("za")}
              >
                Z to A
              </button>
            </div>
          </div>
        </div>
        <div className="ledger-hint">
          <span>↔</span> Swipe or scroll horizontally to view all stock-card
          columns
        </div>
        {!databaseLoading && visibleRows.length === 0 && (
          <p className="regular-empty-results">
            No items match your search or filters.
          </p>
        )}
        {databaseLoading ? (
          <p className="regular-empty-results" role="status">Loading database…</p>
        ) : (
          <MonthlyStockCard
            rows={visibleRows}
            periodLabels={weeklyRanges}
            stockMonth={stockMonth}
            monthLabel={monthLabel}
            onItemClick={beginEditItem}
            onStockMonthChange={onStockMonthChange}
          />
        )}
      </section>

      {itemFormOpen && (
        <div
          className="regular-item-modal-backdrop"
          role="presentation"
        >
          <section
            className="regular-item-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mhmap-item-title"
          >
            <div className="regular-item-modal-heading">
              <div>
                <span className="ledger-kicker">
                  E-STOCK / {pageLabel.toUpperCase()} · DATABASE
                </span>
                <h2 id="mhmap-item-title">
                  {editingNo === null
                    ? `Add ${pageLabel.toLowerCase()} item`
                    : `Edit ${pageLabel.toLowerCase()} item`}
                </h2>
                <p>New items save to MySQL. For this first connection, enter one lot and leave delivery and consumption blank.</p>
              </div>
            </div>
            {databaseError && <p role="alert" style={{ color: "#b42318", fontSize: 12, margin: "12px 0 0" }}>{databaseError}</p>}
            <form className="regular-item-form" onSubmit={saveItem}>
              <label className="regular-item-name-field">
                Item Name
                <input
                  value={itemForm.name}
                  onChange={(event) => updateForm("name", event.target.value)}
                  placeholder="Medicine Name"
                  required
                  autoFocus
                />
              </label>
              <label>
                Unit of Measure
                <select
                  value={itemForm.unit}
                  onChange={(event) => updateForm("unit", event.target.value)}
                >
                  <option value="">Select a unit</option>
                  {itemForm.unit &&
                    !dropdownOptions.units.includes(itemForm.unit) && (
                      <option value={itemForm.unit}>{itemForm.unit}</option>
                    )}
                  {dropdownOptions.units.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Beginning Balance
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={itemForm.beginning}
                  onChange={(event) =>
                    updateForm("beginning", event.target.value)
                  }
                  placeholder="0"
                />
              </label>
              <fieldset className="regular-lots-fieldset">
                <legend>Lot Numbers</legend>
                <div className="regular-lots-list">
                  {itemForm.lotNumbers.map((lot, index) => (
                    <div className="regular-lot-fields" key={index}>
                      <label>
                        <span>
                          {index === 0
                            ? "Lot Number"
                            : `Lot Number ${index + 1}`}
                        </span>
                        <input
                          value={lot}
                          onChange={(event) =>
                            updateLotNumber(index, event.target.value)
                          }
                          placeholder="Lot number"
                        />
                      </label>
                      {itemForm.lotNumbers.length > 1 && (
                        <button
                          type="button"
                          className="regular-remove-delivery"
                          aria-label={`Remove lot number ${index + 1}`}
                          onClick={() =>
                            setItemForm((current) => ({
                              ...current,
                              lotNumbers: current.lotNumbers.filter(
                                (_, rowIndex) => rowIndex !== index,
                              ),
                            }))
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="regular-add-delivery"
                    onClick={() =>
                      setItemForm((current) => ({
                        ...current,
                        lotNumbers: [...current.lotNumbers, ""],
                      }))
                    }
                  >
                    + Add lot number
                  </button>
                </div>
              </fieldset>
              <fieldset className="regular-expiries-fieldset">
                <legend>Expiry Dates</legend>
                <div className="regular-expiries-list">
                  {itemForm.expiryDates.map((expiry, index) => (
                    <div className="regular-expiry-fields" key={index}>
                      <label>
                        <span>
                          {index === 0
                            ? "Expiry Date"
                            : `Expiry Date ${index + 1}`}
                        </span>
                        <MDYDateInput
                          value={expiry}
                          onChange={(value) =>
                            setItemForm((current) => ({
                              ...current,
                              expiryDates: current.expiryDates.map(
                                (date, rowIndex) =>
                                  rowIndex === index ? value : date,
                              ),
                            }))
                          }
                        />
                      </label>
                      {itemForm.expiryDates.length > 1 && (
                        <button
                          type="button"
                          className="regular-remove-delivery"
                          onClick={() =>
                            setItemForm((current) => ({
                              ...current,
                              expiryDates: current.expiryDates.filter(
                                (_, rowIndex) => rowIndex !== index,
                              ),
                            }))
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="regular-add-delivery"
                    onClick={() =>
                      setItemForm((current) => ({
                        ...current,
                        expiryDates: [...current.expiryDates, ""],
                      }))
                    }
                  >
                    + Add expiry date
                  </button>
                </div>
              </fieldset>
              <fieldset className="regular-deliveries-fieldset">
                <legend>Deliveries</legend>
                {itemForm.deliveries.map((delivery, index) => (
                  <div className="regular-delivery-fields" key={index}>
                    <label>
                      Delivery Date
                      <MDYDateInput
                        value={delivery.date}
                        onChange={(value) =>
                          updateDelivery(index, "date", value)
                        }
                      />
                    </label>
                    <label>
                      Quantity Delivered
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={delivery.qty}
                        onChange={(event) =>
                          updateDelivery(index, "qty", event.target.value)
                        }
                        placeholder="0"
                      />
                    </label>
                    <label>
                      Supplier
                      <input
                        value={delivery.vendor}
                        onChange={(event) =>
                          updateDelivery(index, "vendor", event.target.value)
                        }
                        placeholder="Supplier name"
                      />
                    </label>
                    {itemForm.deliveries.length > 1 && (
                      <button
                        type="button"
                        className="regular-remove-delivery"
                        onClick={() =>
                          setItemForm((current) => ({
                            ...current,
                            deliveries: current.deliveries.filter(
                              (_, rowIndex) => rowIndex !== index,
                            ),
                          }))
                        }
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="regular-add-delivery"
                  onClick={() =>
                    setItemForm((current) => ({
                      ...current,
                      deliveries: [
                        ...current.deliveries,
                        { ...blankDelivery(), date: todayDateInput() },
                      ],
                    }))
                  }
                >
                  + Add delivery
                </button>
              </fieldset>
              <label className="regular-calculated-field">
                Ending Balance<output>{calculatedTotals.ending}</output>
              </label>
              <label className="regular-calculated-field">
                Monthly Consumption<output>{calculatedTotals.monthly}</output>
              </label>
              <fieldset className="regular-daily-fieldset">
                <legend>Daily Consumption · days 1–{daysInMonth}</legend>
                <div className="regular-daily-grid">
                  {Array.from(
                    { length: daysInMonth },
                    (_, index) => index + 1,
                  ).map((day) => (
                    <label key={day}>
                      <span>{day}</span>
                      <input
                        aria-label={`Day ${day} consumption`}
                        type="number"
                        min="0"
                        step="1"
                        value={itemForm.daily[day] ?? ""}
                        onChange={(event) =>
                          setItemForm((current) => ({
                            ...current,
                            daily: {
                              ...current.daily,
                              [day]: event.target.value,
                            },
                          }))
                        }
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="regular-weekly-fieldset">
                <legend>Weekly Consumption</legend>
                <div>
                  {weeklyRanges.map((range, index) => (
                    <label key={range}>
                      {range}
                      <output>{calculatedTotals.weekly[index]}</output>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="regular-item-form-actions">
                <button
                  type="button"
                  className="regular-stockcards-button"
                  onClick={() => {
                    const saved =
                      rows.find((item) => item.no === editingNo) ||
                      rows[0] ||
                      {};
                    const deliveries = itemForm.deliveries
                      .filter(
                        (delivery) =>
                          (delivery.qty !== "" && delivery.qty != null) ||
                          delivery.vendor.trim(),
                      )
                      .map((delivery) => ({
                        date: delivery.date,
                        qty: Number(delivery.qty) || 0,
                        vendor: delivery.vendor.trim(),
                      }));
                    const daily = Object.fromEntries(
                      Object.entries(itemForm.daily).map(([day, amount]) => [
                        day,
                        Number(amount) || 0,
                      ]),
                    );
                    const selected = {
                      ...saved,
                      no: editingNo ?? saved.no,
                      name: itemForm.name,
                      unit: itemForm.unit,
                      beginning: Number(itemForm.beginning) || 0,
                      deliveries,
                      daily,
                      stockCardEntries: reconcileStockCardEntries(
                        { ...itemForm, deliveries, daily },
                        stockMonth,
                      ),
                      ending: calculatedTotals.ending,
                      monthly: calculatedTotals.monthly,
                      weekly: calculatedTotals.weekly,
                    };
                    const updateDraft = (updated) =>
                      setItemForm((current) => ({
                        ...current,
                        beginning: updated.beginning,
                        deliveries: updated.deliveries.map((delivery) => ({
                          date: dateToInput(delivery.date),
                          qty: delivery.qty,
                          vendor: delivery.vendor,
                        })),
                        daily: updated.daily,
                        stockCardEntries: updated.stockCardEntries,
                      }));
                    onOpenStockCard?.(
                      selected,
                      stockMonth,
                      inventoryType,
                      updateDraft,
                    );
                  }}
                >
                  Stock Cards
                </button>
                {editingNo !== null && (
                  <button
                    type="button"
                    className="regular-remove-delivery donation-delete-button"
                    onClick={deleteItem}
                  >
                    Delete item
                  </button>
                )}
                <button
                  type="button"
                  className="regular-item-cancel"
                  onClick={() => {
                    setItemFormOpen(false);
                    setEditingNo(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="regular-add-item-button">
                  {editingNo === null
                    ? "Save item to database"
                    : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="8.7" cy="8.7" r="5.7" />
      <path d="m13 13 4 4" />
    </svg>
  );
}
