import { useEffect, useState } from "react";
import MonthlyStockCard from "../components/MonthlyStockCard.jsx";
import MDYDateInput from "../components/MDYDateInput.jsx";
import ExportEstockButton from "../components/ExportEstockButton.jsx";
import useInventoryRows, { isCarryForwardPeriod } from "../hooks/useInventoryRows.js";
import { calculateInventoryTotals } from "../utils/inventoryCalculations.js";
import groupInventoryLots from "../utils/groupInventoryLots.js";
import { reconcileStockCardEntries, timestampChangedDailyIssues } from "../utils/stockCardEntries.js";
import { getRegularDropdownOptions } from "./regularDropdownOptions.js";
import { requestJson } from "../services/api.js";
import "./RegularInventory.css";

const weeklyRanges = ["1-7", "8-14", "15-21", "22-28", "29-31"];
const otherCategoryOptions = ["MOBCHA", "YAKAP", "OR", "HIGH ALERT", "NONE"];
const deliveryDateForPeriod = (period) => {
  const [year, month] = period.split("-").map(Number);
  const day = Math.min(
    new Date().getDate(),
    new Date(year, month, 0).getDate(),
  );
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};
const blankDelivery = (period) => ({
  date: deliveryDateForPeriod(period),
  qty: "",
  vendor: "",
});
const blankItemForm = (period) => ({
  name: "",
  unit: "",
  price: "",
  dpri: "",
  category: "",
  other: "",
  expiryDates: [""],
  lotNumbers: [""],
  lotIds: [null],
  beginning: "",
  deliveries: [blankDelivery(period)],
  daily: {},
  stockCardEntries: [],
  ending: "",
  monthly: "",
  weekly: ["", "", "", "", ""],
});

function toDateInput(value = "") {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return match
    ? `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`
    : value;
}

function toStockCardDate(value = "") {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${Number(match[2])}/${Number(match[3])}/${match[1]}` : value;
}

function toExpiryDateInput(value = "") {
  const fullDate = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (fullDate)
    return `${fullDate[3]}-${fullDate[1].padStart(2, "0")}-${fullDate[2].padStart(2, "0")}`;
  const monthYear = value.match(/^(\d{1,2})\/(\d{4})$/);
  if (monthYear) return `${monthYear[2]}-${monthYear[1].padStart(2, "0")}-01`;
  return value.match(/^\d{4}-\d{2}-\d{2}$/) ? value : "";
}

function toExpiryStockValue(value = "") {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  return match[3] === "01"
    ? `${match[2]}/${match[1]}`
    : `${Number(match[2])}/${Number(match[3])}/${match[1]}`;
}

function regularProductKey(item) {
  return [item.name, item.unit, item.expiry, item.lot]
    .map((value) =>
      String(value ?? "")
        .trim()
        .toLocaleLowerCase(),
    )
    .join("|");
}

export function mapRegularDatabaseRows(rows, period) {
  const [year, month] = period.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const mappedRows = rows.map((row) => {
    const expiry = row.expiry ? new Date(row.expiry + "T00:00:00").toLocaleDateString("en-US") : "";
    const deliveries = (row.deliveries || []).map((delivery) => ({ ...delivery, date: toStockCardDate(delivery.date || "") }));
    const item = {
      no: row.stockNo ?? row.id, stockNo: row.stockNo ?? "", itemId: row.itemId, lotId: row.lotId,
      name: row.name, unit: row.unit || "",
      price: String.fromCharCode(8369) + Number(row.price || 0).toFixed(2),
      dpri: String.fromCharCode(8369) + Number(row.dpri || 0).toFixed(2),
      category: row.category || "", other: row.other || "", expiry, lot: row.lot || "",
      beginning: Number(row.beginning) || 0, deliveries, daily: row.daily || {},
      stockCardEntries: row.stockCardEntries || [], stockCardHistory: row.stockCardHistory || [],
    };
    const totals = calculateInventoryTotals(item, weeklyRanges, daysInMonth);
    return { ...item, ending: totals.ending, monthly: totals.monthly, weekly: totals.weekly };
  });
  return groupInventoryLots(mappedRows);
}

export default function RegularInventory({
  csrfToken,
  stockMonth,
  onStockMonthChange,
  onOpenStockCard,
  registerStockCardReturnUpdater,
  preparedBy,
  preparedByPosition,
}) {
  const daysInMonth = new Date(
    Number(stockMonth.slice(0, 4)),
    Number(stockMonth.slice(5, 7)),
    0,
  ).getDate();
  const [rows, setRows] = useInventoryRows("regular", stockMonth);
  const [databaseError, setDatabaseError] = useState("");
  const [databaseLoading, setDatabaseLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setDatabaseLoading(true);
    requestJson(`/api/inventory/index.php?section=regular&month=${encodeURIComponent(stockMonth)}`)
      .then((result) => {
        if (!active) return;
        setRows(mapRegularDatabaseRows(result.rows, stockMonth));
        setDatabaseError("");
      })
      .catch((error) => {
        if (active) setDatabaseError(error.message);
      })
      .finally(() => {
        if (active) setDatabaseLoading(false);
      });
    return () => { active = false; };
  }, [stockMonth, daysInMonth, setRows]);
  const draftStorageKey = `pharma-inventory-form-draft:regular:${stockMonth}`;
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
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sort, setSort] = useState("default");
  const [addItemOpen, setAddItemOpen] = useState(() =>
    Boolean(savedFormDraft?.open),
  );
  const [editingItemNo, setEditingItemNo] = useState(
    () => savedFormDraft?.editingNo ?? null,
  );
  const [itemForm, setItemForm] = useState(
    () => savedFormDraft?.itemForm || blankItemForm(stockMonth),
  );
  const [dropdownOptions] = useState(getRegularDropdownOptions);
  const calculatedTotals = calculateInventoryTotals(
    itemForm,
    weeklyRanges,
    daysInMonth,
  );
  useEffect(() => {
    try {
      if (addItemOpen)
        window.sessionStorage.setItem(
          draftStorageKey,
          JSON.stringify({ open: true, editingNo: editingItemNo, itemForm }),
        );
      else window.sessionStorage.removeItem(draftStorageKey);
    } catch {
      /* Keep the form usable when browser storage is unavailable. */
    }
  }, [draftStorageKey, addItemOpen, editingItemNo, itemForm]);
  useEffect(() => {
    if (!registerStockCardReturnUpdater) return undefined;
    const updateDraft = (updated) => {
      const beginning = Number(updated.beginning) || 0;
      const formDeliveries = updated.deliveries.map((delivery) => ({
        date: toDateInput(delivery.date),
        qty: Number(delivery.qty) || 0,
        vendor: delivery.vendor || "",
        createdAt: delivery.createdAt || new Date().toISOString(),
      }));
      const deliveries = formDeliveries.map((delivery) => ({
        ...delivery,
        date: toStockCardDate(delivery.date),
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
          editingItemNo ??
          Math.max(0, ...rows.map((row) => Number(row.no) || 0)) + 1,
        name: itemForm.name.trim(),
        unit: itemForm.unit.trim(),
        price: itemForm.price ? `₱${Number(itemForm.price).toFixed(2)}` : "",
        dpri: itemForm.dpri ? `₱${Number(itemForm.dpri).toFixed(2)}` : "",
        category: itemForm.category.trim(),
        other: itemForm.other.trim(),
        expiry: itemForm.expiryDates
          .map((expiry) => toExpiryStockValue(expiry.trim()))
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
      if (savedItem.name && editingItemNo !== null) {
        const nextRows =
          editingItemNo === null
            ? [...rows, savedItem]
            : rows.map((row) => (row.no === editingItemNo ? savedItem : row));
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
          JSON.stringify({
            open: true,
            editingNo: editingItemNo,
            itemForm: nextForm,
          }),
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
    editingItemNo,
    rows,
    stockMonth,
    daysInMonth,
  ]);
  const [year, monthNumber] = stockMonth.split("-").map(Number);
  const monthLabel = new Date(year, monthNumber - 1, 1).toLocaleDateString(
    "en-US",
    { month: "long", year: "numeric" },
  );
  const visibleRows = rows
    .filter((item) =>
      item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    )
    .filter((item) => unitFilter === "all" || item.unit === unitFilter)
    .filter(
      (item) => categoryFilter === "all" || item.category === categoryFilter,
    )
    .sort((a, b) =>
      sort === "default"
        ? (Number(a.no) || 0) - (Number(b.no) || 0)
        : sort === "az"
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name),
    );

  function updateItemForm(event) {
    const { name, value } = event.target;
    setItemForm((current) => ({ ...current, [name]: value }));
  }

  function beginAddItem() {
    setEditingItemNo(null);
    setItemForm(blankItemForm(stockMonth));
    setAddItemOpen(true);
  }

  function beginEditItem(item) {
    setEditingItemNo(item.no);
    setItemForm({
      name: item.name || "",
      unit: item.unit || "",
      price: item.price ? item.price.replace(/[^0-9.]/g, "") : "",
      dpri: item.dpri ? item.dpri.replace(/[^0-9.]/g, "") : "",
      category: item.category || "",
      other: item.other || "",
      expiryDates: item.lots?.length ? item.lots.map((lot) => toExpiryDateInput(lot.expiry || "")) : [String(item.expiry || "").split("\n").filter(Boolean).map(toExpiryDateInput)].flat(),
      lotNumbers: item.lots?.length ? item.lots.map((lot) => lot.lot || "") : String(item.lot || "").split("\n").filter(Boolean).length ? String(item.lot || "").split("\n").filter(Boolean) : [""],
      lotIds: item.lots?.length ? item.lots.map((lot) => lot.lotId ?? null) : [item.lotId ?? null],
      beginning: item.lots?.[0]?.beginning ?? item.beginning ?? "",
      deliveries: (item.lots?.[0]?.deliveries ?? item.deliveries)?.length
        ? (item.lots?.[0]?.deliveries ?? item.deliveries).map((delivery) => ({
            date: toDateInput(delivery.date || ""),
            qty: delivery.qty ?? "",
            vendor: delivery.vendor || "",
            createdAt: delivery.createdAt || "",
          }))
        : [blankDelivery(stockMonth)],
      daily: { ...(item.lots?.[0]?.daily ?? item.daily ?? {}) },
      stockCardEntries: item.lots?.[0]?.stockCardEntries || item.stockCardEntries || [],
      ending: item.lots?.[0]?.ending ?? item.ending ?? "",
      monthly: item.lots?.[0]?.monthly ?? item.monthly ?? "",
      weekly: weeklyRanges.map((_, index) => item.lots?.[0]?.weekly?.[index] ?? item.weekly?.[index] ?? 0),
    });
    setAddItemOpen(true);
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

  function updateExpiryDate(index, value) {
    setItemForm((current) => ({
      ...current,
      expiryDates: current.expiryDates.map((expiry, rowIndex) =>
        rowIndex === index ? value : expiry,
      ),
    }));
  }

  function updateLotNumber(index, value) {
    setItemForm((current) => ({
      ...current,
      lotNumbers: current.lotNumbers.map((lot, rowIndex) =>
        rowIndex === index ? value : lot,
      ),
    }));
  }

  function isOnlySavedLot(index) {
    const item = rows.find((row) => row.no === editingItemNo);
    const lotId = Number(itemForm.lotIds?.[index]);
    const savedLots = (itemForm.lotIds || []).filter((value) => Number(value) > 0);
    return editingItemNo !== null && item?.itemId != null && lotId > 0 && savedLots.length <= 1;
  }

  function removeLotPair(index) {
    if (isOnlySavedLot(index)) {
      setDatabaseError("Keep at least one saved lot for this item. You can delete the entire item with Delete item.");
      return;
    }
    setDatabaseError("");
    setItemForm((current) => ({
      ...current,
      lotNumbers: current.lotNumbers.filter((_, rowIndex) => rowIndex !== index),
      expiryDates: current.expiryDates.filter((_, rowIndex) => rowIndex !== index),
      lotIds: (current.lotIds || []).filter((_, rowIndex) => rowIndex !== index),
    }));
  }

  function addLotPair() {
    setItemForm((current) => ({
      ...current,
      lotNumbers: [...current.lotNumbers, ""],
      expiryDates: [...current.expiryDates, ""],
      lotIds: [...(current.lotIds || []), null],
    }));
  }

  function updateDaily(day, value) {
    setItemForm((current) => ({
      ...current,
      daily: { ...current.daily, [day]: value },
    }));
  }

  async function addSampleItem(event) {
    event.preventDefault();
    setDatabaseError("");
    const candidateKey = regularProductKey({
      name: itemForm.name.trim(),
      unit: itemForm.unit.trim(),
      expiry: itemForm.expiryDates
        .map((expiry) => toExpiryStockValue(expiry.trim()))
        .filter(Boolean)
        .join("\n"),
      lot: itemForm.lotNumbers
        .map((lot) => lot.trim())
        .filter(Boolean)
        .join("\n"),
    });
    const duplicate = rows.find(
      (item) =>
        item.no !== editingItemNo && regularProductKey(item) === candidateKey,
    );
    if (duplicate) {
      window.alert(
        `${itemForm.name.trim()} already exists in the item list. Edit the existing item instead.`,
      );
      return;
    }
    const lotEntries = itemForm.lotNumbers.map((lot, index) => ({
      lotId: itemForm.lotIds?.[index] ?? null,
      lotNumber: lot.trim(),
      // Date inputs already provide ISO YYYY-MM-DD, which the API requires.
      expiryDate: itemForm.expiryDates[index]?.trim() || "",
    })).filter((entry) => entry.lotNumber || entry.expiryDate);
    const existingForEdit = rows.find((item) => item.no === editingItemNo);
    const normalizeDeliveries = (deliveries) => deliveries
      .filter((delivery) => Number(delivery.qty) > 0 || delivery.vendor.trim())
      .map((delivery) => `${toStockCardDate(delivery.date || "")}|${Number(delivery.qty) || 0}|${delivery.vendor.trim()}`)
      .sort();
    const normalizeDaily = (daily) => Object.entries(daily || {})
      .map(([day, quantity]) => [Number(day), Number(quantity) || 0])
      .filter(([, quantity]) => quantity > 0)
      .sort(([left], [right]) => left - right);
    const changedStockEntries = editingItemNo === null
      ? itemForm.deliveries.some((delivery) => Number(delivery.qty) > 0 || delivery.vendor.trim()) || Object.values(itemForm.daily).some((quantity) => Number(quantity) > 0)
      : JSON.stringify(normalizeDeliveries(itemForm.deliveries)) !== JSON.stringify(normalizeDeliveries(existingForEdit?.deliveries || [])) ||
        JSON.stringify(normalizeDaily(itemForm.daily)) !== JSON.stringify(normalizeDaily(existingForEdit?.daily || {}));
    if (changedStockEntries && editingItemNo === null) {
      setDatabaseError("Save the item first, then record deliveries and daily consumption through Stock Movements or its Stock Card.");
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
        date: toStockCardDate(delivery.date),
        qty: Number(delivery.qty) || 0,
        vendor: delivery.vendor.trim(),
        createdAt: delivery.createdAt || new Date().toISOString(),
      }));
    const calculatedTotals = calculateInventoryTotals(
      { ...itemForm, beginning, deliveries },
      weeklyRanges,
      daysInMonth,
    );
    const newItem = {
      no:
        editingItemNo ??
        Math.max(0, ...rows.map((item) => Number(item.no) || 0)) + 1,
      name: itemForm.name.trim(),
      unit: itemForm.unit.trim(),
      price: itemForm.price ? `\u20B1${Number(itemForm.price).toFixed(2)}` : "",
      dpri: itemForm.dpri ? `\u20B1${Number(itemForm.dpri).toFixed(2)}` : "",
      category: itemForm.category.trim(),
      other: itemForm.other.trim(),
      expiry: lotEntries.map((entry) => entry.expiryDate).join("\n"),
      lot: lotEntries.map((entry) => entry.lotNumber).join("\n"),
      beginning,
      deliveries,
      daily: {
        ...Object.fromEntries(
          Object.entries(itemForm.daily).map(([day, qty]) => [
            day,
            Number(qty) || 0,
          ]),
        ),
      },
      stockCardEntries: timestampChangedDailyIssues(
        reconcileStockCardEntries(
          { ...itemForm, beginning, deliveries, daily: itemForm.daily },
          stockMonth,
        ),
        rows.find((item) => item.no === editingItemNo)?.daily,
        itemForm.daily,
        stockMonth,
      ),
      ending: calculatedTotals.ending,
      monthly: calculatedTotals.monthly,
      weekly: calculatedTotals.weekly,
    };
    try {
      const existing = rows.find((item) => item.no === editingItemNo);
      if (editingItemNo !== null && (!existing?.itemId || !existing?.lotId)) {
        setDatabaseError("This item is missing its database item/lot reference.");
        return;
      }
      const savingExisting = editingItemNo !== null;
      const payload = {
        section: "regular",
        month: stockMonth,
        name: newItem.name,
        unit: newItem.unit,
        unitPrice: Number(itemForm.price) || 0,
        dpriPrice: Number(itemForm.dpri) || 0,
        category: newItem.category,
        otherCategory: newItem.other,
      };
      if (savingExisting) {
        Object.assign(payload, {
          itemId: existing.itemId,
          lotId: existing.lotId,
          lotNumber: lotEntries.find((entry) => Number(entry.lotId) === Number(existing.lotId))?.lotNumber || "",
          expiryDate: lotEntries.find((entry) => Number(entry.lotId) === Number(existing.lotId))?.expiryDate || "",
          beginningBalance: beginning,
          item: {
            name: newItem.name,
            unit: newItem.unit,
            unitPrice: Number(itemForm.price) || 0,
            dpriPrice: Number(itemForm.dpri) || 0,
            category: newItem.category,
            otherCategory: newItem.other,
            lotNumber: lotEntries.find((entry) => Number(entry.lotId) === Number(existing.lotId))?.lotNumber || "",
            expiryDate: lotEntries.find((entry) => Number(entry.lotId) === Number(existing.lotId))?.expiryDate || "",
          },
          additionalLots: lotEntries.filter((entry) => Number(entry.lotId) !== Number(existing.lotId)),
          removedLotIds: (existing.lots || [])
            .map((lot) => Number(lot.lotId))
            .filter((id) => id > 0 && !lotEntries.some((entry) => Number(entry.lotId) === id)),
          knownMovementIds: (existing.stockCardEntries || [])
            .map((entry) => Number(entry.movementId))
            .filter((id) => Number.isInteger(id) && id > 0),
          entries: newItem.stockCardEntries.map((entry) => ({
            movementId: entry.movementId || null,
            date: entry.date,
            receipt: Number(entry.receipt) || 0,
            issue: Number(entry.issue) || 0,
            reference: entry.reference || "",
            party: entry.party || "",
            office: entry.office || "",
            remarks: entry.remarks || "",
            days: entry.days || entry.daysToConsume || "",
          })),
        });
      } else {
        Object.assign(payload, {
          lots: lotEntries.map((entry, index) => ({ lotNumber: entry.lotNumber, expiryDate: entry.expiryDate, beginningBalance: index === 0 ? beginning : 0 })),
        });
      }
      await requestJson(savingExisting ? "/api/inventory/save-stock-card.php" : "/api/inventory/create.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify(payload),
      });
      const refreshed = await requestJson(
        `/api/inventory/index.php?section=regular&month=${encodeURIComponent(stockMonth)}`,
      );
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
      window.dispatchEvent(new CustomEvent("inventory:data-changed"));
    } catch (error) {
      setDatabaseError(error.message);
      return;
    }
    setSearch("");
    setUnitFilter("all");
    setCategoryFilter("all");
    setSort("default");
    setItemForm(blankItemForm(stockMonth));
    setEditingItemNo(null);
    setAddItemOpen(false);
  }

  async function deleteSampleItem() {
    const item = rows.find((row) => row.no === editingItemNo);
    if (!item?.itemId || !item?.lotId) {
      setDatabaseError("This item is missing its database item/lot reference.");
      return;
    }
    if (!window.confirm(`Permanently delete ${item.name}, all its lots, and its stock movement history? This cannot be undone.`)) return;
    try {
      await requestJson("/api/inventory/delete.php", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ section: "regular", itemId: item.itemId }),
      });
      const refreshed = await requestJson(`/api/inventory/index.php?section=regular&month=${encodeURIComponent(stockMonth)}`);
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
      window.dispatchEvent(new CustomEvent("inventory:data-changed"));
      setAddItemOpen(false);
      setEditingItemNo(null);
    } catch (error) {
      setDatabaseError(error.message);
    }
  }

  return (
    <div className="section-page-content">
      <section className="dashboard-card regular-ledger-card" id="regular">
        <div className="ledger-heading">
          <div>
            <span className="ledger-kicker">E-STOCK / REGULAR</span>
            <h2>Regular Inventory</h2>
            <p>Monthly stock card · {monthLabel}</p>
          </div>
          <div className="ledger-actions">
            <span className="sample-indicator">
              <i /> {databaseLoading ? "Loading database" : databaseError ? "Database unavailable" : "Database"}
            </span>
          </div>
        </div>
        <div className="regular-inventory-actions">
          <span>Regular inventory · loaded from MySQL</span>
          <div className="regular-toolbar-actions">
            <ExportEstockButton
              rows={rows}
              preparedBy={preparedBy}
              preparedByPosition={preparedByPosition}
              activeSheet="regular"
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
          aria-label="Filter Regular inventory items"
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
          <label className="regular-select">
            <span>Category</span>
            <select
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
            >
              <option value="all">All categories</option>
              {dropdownOptions.categories.map((category) => (
                <option key={category} value={category}>
                  {category}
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
            regular
            monthLabel={monthLabel}
            onItemClick={beginEditItem}
            onStockMonthChange={onStockMonthChange}
          />
        )}
      </section>
      {addItemOpen && (
        <div className="regular-item-modal-backdrop" role="presentation">
          <section
            className="regular-item-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="regular-add-item-title"
          >
            <div className="regular-item-modal-heading">
              <div>
                <span className="ledger-kicker">
                  E-STOCK / REGULAR · DATABASE
                </span>
                <h2 id="regular-add-item-title">
                  {editingItemNo === null ? "Add item" : "Edit item"}
                </h2>
                <p>New items save to MySQL. Add a matching lot number and expiry date for each lot. Beginning balance applies to the first lot; use Stock Movements to add stock to other lots.</p>
              </div>
            </div>
            {databaseError && (
              <p role="alert" style={{ color: "#b42318", fontSize: 12, margin: "12px 0 0" }}>
                {databaseError}
              </p>
            )}
            <form className="regular-item-form" onSubmit={addSampleItem}>
              <label className="regular-item-name-field">
                Item Name
                <input
                  name="name"
                  value={itemForm.name}
                  onChange={updateItemForm}
                  placeholder="Medicine Name"
                  required
                  autoFocus
                />
              </label>
              <label>
                Unit of Measure
                <select
                  name="unit"
                  value={itemForm.unit}
                  onChange={updateItemForm}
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
                Unit Price
                <span className="regular-currency-input">
                  <span aria-hidden="true">₱</span>
                  <input
                    name="price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={itemForm.price}
                    onChange={updateItemForm}
                    placeholder="0.00"
                  />
                </span>
              </label>
              <label>
                DPRI Price
                <span className="regular-currency-input">
                  <span aria-hidden="true">₱</span>
                  <input
                    name="dpri"
                    type="number"
                    min="0"
                    step="0.01"
                    value={itemForm.dpri}
                    onChange={updateItemForm}
                    placeholder="0.00"
                  />
                </span>
              </label>
              <label>
                Category
                <select
                  name="category"
                  value={itemForm.category}
                  onChange={updateItemForm}
                >
                  <option value="">Select a category</option>
                  {itemForm.category &&
                    !dropdownOptions.categories.includes(itemForm.category) && (
                      <option value={itemForm.category}>
                        {itemForm.category}
                      </option>
                    )}
                  {dropdownOptions.categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Other Category
                <select
                  name="other"
                  value={itemForm.other}
                  onChange={updateItemForm}
                >
                  <option value="">Select other category</option>
                  {itemForm.other &&
                    !otherCategoryOptions.includes(itemForm.other) && (
                      <option value={itemForm.other}>{itemForm.other}</option>
                    )}
                  {otherCategoryOptions.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </label>
              {editingItemNo !== null && isCarryForwardPeriod(stockMonth) ? (
                <label className="regular-calculated-field">
                  Beginning Balance<output>{itemForm.beginning}</output>
                </label>
              ) : (
                <label>
                  Beginning Balance
                  <input
                    name="beginning"
                    type="number"
                    min="0"
                    step="1"
                    value={itemForm.beginning}
                    onChange={updateItemForm}
                    placeholder="0"
                  />
                </label>
              )}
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
                          disabled={isOnlySavedLot(index)}
                          title={isOnlySavedLot(index) ? "Keep at least one saved lot for this item." : "Remove this lot and its matching expiry date."}
                          onClick={() => removeLotPair(index)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="regular-add-delivery"
                    onClick={addLotPair}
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
                          onChange={(value) => updateExpiryDate(index, value)}
                        />
                      </label>
                      {itemForm.expiryDates.length > 1 && (
                        <button
                          type="button"
                          className="regular-remove-delivery"
                          aria-label={`Remove expiry date ${index + 1}`}
                          disabled={isOnlySavedLot(index)}
                          title={isOnlySavedLot(index) ? "Keep at least one saved lot for this item." : "Remove this expiry and its matching lot number."}
                          onClick={() => removeLotPair(index)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="regular-add-delivery"
                    onClick={addLotPair}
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
                        blankDelivery(stockMonth),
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
                          updateDaily(day, event.target.value)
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
                      rows.find((item) => item.no === editingItemNo) ||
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
                      no: editingItemNo ?? saved.no,
                      name: itemForm.name,
                      unit: itemForm.unit,
                      category: itemForm.category,
                      other: itemForm.other,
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
                          date: toDateInput(delivery.date),
                          qty: delivery.qty,
                          vendor: delivery.vendor,
                        })),
                        daily: updated.daily,
                        stockCardEntries: updated.stockCardEntries,
                      }));
                    onOpenStockCard?.(
                      selected,
                      stockMonth,
                      "regular",
                      updateDraft,
                    );
                  }}
                >
                  Stock Cards
                </button>
                {editingItemNo !== null && (
                  <button
                    type="button"
                    className="regular-remove-delivery regular-delete-item-button"
                    onClick={deleteSampleItem}
                  >
                    Delete item
                  </button>
                )}
                <button
                  type="button"
                  className="regular-item-cancel"
                  onClick={() => {
                    setAddItemOpen(false);
                    setEditingItemNo(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="regular-add-item-button">
                  {editingItemNo === null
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
