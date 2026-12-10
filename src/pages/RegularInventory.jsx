import { useEffect, useState } from "react";
import MonthlyStockCard from "../components/MonthlyStockCard.jsx";
import MDYDateInput from "../components/MDYDateInput.jsx";
import ExportEstockButton from "../components/ExportEstockButton.jsx";
import useInventoryRows, { isCarryForwardPeriod } from "../hooks/useInventoryRows.js";
import { calculateInventoryTotals } from "../utils/inventoryCalculations.js";
import { reconcileStockCardEntries, timestampChangedDailyIssues } from "../utils/stockCardEntries.js";
import { getRegularDropdownOptions } from "./regularDropdownOptions.js";
import { requestJson } from "../services/api.js";
import { announceInventoryDataChanged, subscribeInventoryDataChanged } from "../utils/inventorySync.js";
import mapRegularDatabaseRows from "../utils/mapRegularDatabaseRows.js";
import saveDailyConsumptionCell from "../utils/saveDailyConsumptionCell.js";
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
  primaryLotId: null,
  beginning: "",
  deliveries: [blankDelivery(period)],
  displayDeliveries: [blankDelivery(period)],
  displayDeliveriesFromMovements: false,
  displayDeliveriesCarryForward: false,
  displayDeliveriesRemovedMovementIds: [],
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

function normalizeDeliveryPeriod(delivery, period) {
  const date = toDateInput(delivery.date || "");
  return delivery.carryForward || (date && date.slice(0, 7) === period)
    ? { ...delivery, date }
    : { ...delivery, date: deliveryDateForPeriod(period) };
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
  const [refreshToken, setRefreshToken] = useState(0);
  const requestKey = `${stockMonth}:${refreshToken}`;
  const [loadedRequestKey, setLoadedRequestKey] = useState(null);
  const databaseLoading = loadedRequestKey !== requestKey;
  useEffect(() => {
    let active = true;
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
        if (active) setLoadedRequestKey(requestKey);
      });
    return () => { active = false; };
  }, [stockMonth, daysInMonth, setRows, refreshToken, requestKey]);
  useEffect(() => subscribeInventoryDataChanged(() => setRefreshToken((value) => value + 1)), []);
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
    () => {
      const form = savedFormDraft?.itemForm || blankItemForm(stockMonth);
      return {
        ...blankItemForm(stockMonth),
        ...form,
        deliveries: (form.deliveries || blankItemForm(stockMonth).deliveries)
          .map((delivery) => normalizeDeliveryPeriod(delivery, stockMonth)),
        displayDeliveries: (form.displayDeliveries || form.deliveries || [])
          .map((delivery) => normalizeDeliveryPeriod(delivery, stockMonth)),
      };
    },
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
      if (!updated) {
        // Returning without saving should keep the inventory's API-loaded
        // item balance instead of restoring the stale lot value that opened
        // the Stock Card.
        const currentItem = rows.find((row) => row.no === editingItemNo);
        if (!currentItem) return;
        const beginning = Number(currentItem.beginning) || 0;
        setItemForm((current) => {
          const totals = calculateInventoryTotals(
            { ...current, beginning },
            weeklyRanges,
            daysInMonth,
          );
          return { ...current, beginning, ending: totals.ending };
        });
        return;
      }
      const beginning = Number(updated.beginning) || 0;
      const formDeliveries = updated.deliveries.map((delivery) => ({
        date: toDateInput(delivery.date),
        qty: Number(delivery.qty) || 0,
        vendor: delivery.vendor || "",
        createdAt: delivery.createdAt || new Date().toISOString(),
      }));
      const displayDeliveries = [
        ...(itemForm.displayDeliveries || []).filter((delivery) => delivery.carryForward),
        ...formDeliveries.map((delivery) => ({ ...delivery, carryForward: false })),
      ];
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
      const nextForm = {
        ...itemForm,
        beginning,
        deliveries: formDeliveries,
        displayDeliveries,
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
    const primaryLot = item.lots?.find((lot) =>
      (Number(lot.beginning) || 0) !== 0 ||
      (lot.stockCardEntries || []).length > 0 ||
      (lot.deliveries || []).some((delivery) => Number(delivery.qty) > 0) ||
      Object.values(lot.daily || {}).some((quantity) => Number(quantity) > 0),
    ) || item.lots?.[0];
    const formDeliveryRows = item.deliveries ?? primaryLot?.deliveries ?? [];
    const editableDeliveries = formDeliveryRows.length
      ? formDeliveryRows.map((delivery) => normalizeDeliveryPeriod({
          ...delivery,
          date: toDateInput(delivery.date || ""),
          qty: delivery.qty ?? "",
          vendor: delivery.vendor || "",
          createdAt: delivery.createdAt || "",
          movementId: delivery.movementId ?? null,
          draftId: delivery.draftId || (delivery.movementId == null ? crypto.randomUUID() : undefined),
        }, stockMonth))
      : [{ ...blankDelivery(stockMonth), draftId: crypto.randomUUID() }];
    const visibleDeliveries = (item.displayDeliveries || []).length
      ? item.displayDeliveries.map((delivery) => normalizeDeliveryPeriod({
          ...delivery,
          date: toDateInput(delivery.date || ""),
          qty: delivery.qty ?? "",
          vendor: delivery.vendor || "",
          createdAt: delivery.createdAt || "",
          movementId: delivery.movementId ?? null,
          carryForward: Boolean(delivery.carryForward),
        }, stockMonth))
      : editableDeliveries.map((delivery) => ({ ...delivery, carryForward: false }));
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
      primaryLotId: primaryLot?.lotId ?? item.lotId ?? null,
      beginning: item.beginning ?? primaryLot?.beginning ?? "",
      deliveries: editableDeliveries,
      displayDeliveries: visibleDeliveries,
      displayDeliveriesFromMovements: Boolean(item.displayDeliveriesFromMovements),
      displayDeliveriesCarryForward: Boolean(item.displayDeliveriesCarryForward),
      displayDeliveriesRemovedMovementIds: item.displayDeliveriesRemovedMovementIds || [],
      daily: { ...(item.daily ?? primaryLot?.daily ?? {}) },
      stockCardEntries: item.stockCardEntries || primaryLot?.stockCardEntries || [],
      ending: item.ending ?? primaryLot?.ending ?? "",
      monthly: item.monthly ?? primaryLot?.monthly ?? "",
      weekly: weeklyRanges.map((_, index) => item.weekly?.[index] ?? primaryLot?.weekly?.[index] ?? 0),
    });
    setAddItemOpen(true);
  }

  function updateDelivery(index, key, value) {
    setItemForm((current) => {
      const selected = current.displayDeliveries[index];
      if (selected?.carryForward) return current;
      const updated = {
        ...selected,
        [key]: value,
        createdAt: selected.createdAt || new Date().toISOString(),
      };
      const displayDeliveries = current.displayDeliveries.map((delivery, rowIndex) => rowIndex === index ? updated : delivery);
      const deliveries = selected?.carryForward
        ? current.deliveries
        : current.deliveries.map((delivery) =>
            selected?.movementId != null
              ? Number(delivery.movementId) === Number(selected.movementId) ? { ...delivery, [key]: value } : delivery
              : selected?.draftId && delivery.draftId === selected.draftId ? { ...delivery, [key]: value } : delivery,
          );
      return {
        ...current,
        displayDeliveries,
        deliveries,
      };
    });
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

  function isLotDetailsLocked(index) {
    const lotId = Number(itemForm.lotIds?.[index]);
    if (!lotId) return false;
    const item = rows.find((row) => row.no === editingItemNo);
    const lot = item?.lots?.find((entry) => Number(entry.lotId) === lotId);
    return Boolean(lot?.startPeriod && lot.startPeriod < stockMonth);
  }

  function isOnlySavedLot(index) {
    const item = rows.find((row) => row.no === editingItemNo);
    const lotId = Number(itemForm.lotIds?.[index]);
    const hasReplacement = (itemForm.lotIds || []).some((value, rowIndex) =>
      rowIndex !== index && (Number(value) > 0
        || String(itemForm.lotNumbers?.[rowIndex] || "").trim() !== ""
        || String(itemForm.expiryDates?.[rowIndex] || "").trim() !== ""),
    );
    return editingItemNo !== null && item?.itemId != null && lotId > 0 && !hasReplacement;
  }

  function removeLotPair(index) {
    if (isOnlySavedLot(index)) {
      setDatabaseError("Keep at least one saved lot for this item. You can delete the entire item with Delete item.");
      return;
    }
    setDatabaseError("");
    const item = rows.find((row) => row.no === editingItemNo);
    const current = itemForm;
    const removedLotId = Number(current.lotIds?.[index]) || null;
    const lotNumbers = current.lotNumbers.filter((_, rowIndex) => rowIndex !== index);
    const expiryDates = current.expiryDates.filter((_, rowIndex) => rowIndex !== index);
    const lotIds = (current.lotIds || []).filter((_, rowIndex) => rowIndex !== index);
    if (!removedLotId) {
      const removingPrimary = removedLotId === Number(current.primaryLotId);
      setItemForm({
        ...current,
        lotNumbers,
        expiryDates,
        lotIds,
        primaryLotId: removingPrimary ? lotIds.find((value) => Number(value) > 0) ?? null : current.primaryLotId,
      });
      return;
    }

    const removingPrimary = removedLotId === Number(current.primaryLotId);
    const nextPrimaryId = removingPrimary
      ? lotIds.map(Number).find((lotId) => lotId > 0)
      : Number(current.primaryLotId);
    if (!nextPrimaryId) {
      setDatabaseError("Add and save a replacement lot before removing this lot.");
      return;
    }
    const survivor = item?.lots?.find((lot) => Number(lot.lotId) === nextPrimaryId);
    const removedLot = item?.lots?.find((lot) => Number(lot.lotId) === removedLotId);
    const targetLotEntries = removingPrimary
      ? survivor?.stockCardEntries || []
      : current.stockCardEntries || [];
    const removedLotEntries = removingPrimary
      ? current.stockCardEntries || []
      : removedLot?.stockCardEntries || [];
    const stockCardEntries = [...targetLotEntries, ...removedLotEntries].filter((entry, entryIndex, entries) =>
      !entry.movementId || entries.findIndex((candidate) => Number(candidate.movementId) === Number(entry.movementId)) === entryIndex,
    );
    const targetDeliveries = removingPrimary ? survivor?.deliveries || [] : current.deliveries;
    const removedLotDeliveries = removingPrimary ? current.deliveries : removedLot?.deliveries || [];
    const deliveriesToKeep = [...targetDeliveries, ...removedLotDeliveries].filter((delivery, deliveryIndex, deliveries) =>
      !delivery.movementId || deliveries.findIndex((candidate) => Number(candidate.movementId) === Number(delivery.movementId)) === deliveryIndex,
    );
    const targetDaily = removingPrimary ? survivor?.daily || {} : current.daily || {};
    const removedDaily = removingPrimary ? current.daily || {} : removedLot?.daily || {};
    const daily = { ...targetDaily };
    Object.entries(removedDaily).forEach(([day, quantity]) => {
      daily[day] = (Number(daily[day]) || 0) + (Number(quantity) || 0);
    });
    const lotRows = item?.lots || [];
    const previousEndingTotal = lotRows.reduce(
      (total, lot) => total + (Number(lot.priorEndingBalance) || 0),
      0,
    );
    const hasPreviousLotBalance = lotRows.some((lot) => lot.hasPriorBalanceSnapshot);
    const previousBalanceTotal = hasPreviousLotBalance
      ? previousEndingTotal
      : lotRows.reduce((total, lot) => total + (
          Number(lot.lotId) === Number(current.primaryLotId)
            ? Number(current.beginning) || 0
            : Number(lot.beginning) || 0
        ), 0);
    const survivorDeliveries = deliveriesToKeep.map((delivery) => ({
      date: toDateInput(delivery.date || ""), qty: delivery.qty ?? "", vendor: delivery.vendor || "",
      createdAt: delivery.createdAt || "", movementId: delivery.movementId ?? null,
      draftId: delivery.draftId || (delivery.movementId == null ? crypto.randomUUID() : undefined),
    }));
    const deliveries = survivorDeliveries.length
      ? survivorDeliveries
      : [{ ...blankDelivery(stockMonth), draftId: crypto.randomUUID() }];
    setItemForm({
      ...current,
      lotNumbers,
      expiryDates,
      lotIds,
      primaryLotId: nextPrimaryId,
      // Removing lots consolidates the prior-month closing balance into the
      // surviving lot; do not add the removed lots twice to the form value.
      beginning: previousBalanceTotal,
      deliveries,
      displayDeliveries: current.displayDeliveries || [],
      daily,
      stockCardEntries,
    });
  }

  function addLotPair() {
    setItemForm((current) => ({
      ...current,
      lotNumbers: [...current.lotNumbers, ""],
      expiryDates: [...current.expiryDates, ""],
      lotIds: [...(current.lotIds || []), null],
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
    })).filter((entry) => Number(entry.lotId) > 0 || entry.lotNumber || entry.expiryDate);
    const existingForEdit = rows.find((item) => item.no === editingItemNo);
    const primaryLotId = Number(itemForm.primaryLotId) || Number(existingForEdit?.lotId);
    const existingPrimaryLot = existingForEdit?.lots?.find((lot) => Number(lot.lotId) === primaryLotId);
    const primaryLotEntry = lotEntries.find((entry) => Number(entry.lotId) === primaryLotId);
    const removedLotIds = (existingForEdit?.lots || [])
      .map((lot) => Number(lot.lotId))
      .filter((id) => id > 0 && !lotEntries.some((entry) => Number(entry.lotId) === id));
    const movementLots = existingForEdit?.lots || [];
    const previousLotDeliveries = movementLots.flatMap((lot) => lot.deliveries || []);
    const previousLotDaily = movementLots.reduce((daily, lot) => {
      Object.entries(lot.daily || {}).forEach(([day, quantity]) => {
        daily[day] = (Number(daily[day]) || 0) + (Number(quantity) || 0);
      });
      return daily;
    }, {});
    // The form renders and edits displayDeliveries. Use that visible list as
    // the save source for current-month receipts so a new row cannot be lost
    // if the parallel stock-card delivery state is stale.
    const editableDeliveries = itemForm.deliveries;
    const normalizeDeliveries = (deliveries) => deliveries
      .filter((delivery) => Number(delivery.qty) > 0 || delivery.vendor.trim())
      .map((delivery) => `${toStockCardDate(delivery.date || "")}|${Number(delivery.qty) || 0}|${delivery.vendor.trim()}`)
      .sort();
    const normalizeDaily = (daily) => Object.entries(daily || {})
      .map(([day, quantity]) => [Number(day), Number(quantity) || 0])
      .filter(([, quantity]) => quantity > 0)
      .sort(([left], [right]) => left - right);
    const changedStockEntries = editingItemNo === null
      ? editableDeliveries.some((delivery) => Number(delivery.qty) > 0 || delivery.vendor.trim()) || Object.values(itemForm.daily).some((quantity) => Number(quantity) > 0)
      : JSON.stringify(normalizeDeliveries(editableDeliveries)) !== JSON.stringify(normalizeDeliveries(previousLotDeliveries)) ||
        JSON.stringify(normalizeDaily(itemForm.daily)) !== JSON.stringify(normalizeDaily(previousLotDaily));
    if (changedStockEntries && editingItemNo === null) {
      setDatabaseError("Save the item first, then record deliveries and daily consumption through Stock Movements or its Stock Card.");
      return;
    }
    const beginning = Number(itemForm.beginning) || 0;
    const deliveries = editableDeliveries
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
          previousLotDaily,
          previousLotDeliveries,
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
      if (editingItemNo !== null && (!existing?.itemId || !primaryLotId)) {
        setDatabaseError("This item is missing its database item/lot reference.");
        return;
      }
      const savingExisting = editingItemNo !== null;
      const normalizeStockEntries = (entries) => (entries || []).map((entry) => ({
        movementId: Number(entry.movementId) || null,
        date: String(entry.date || ""),
        receipt: Number(entry.receipt) || 0,
        issue: Number(entry.issue) || 0,
        reference: String(entry.reference || ""),
        party: String(entry.party || ""),
        office: String(entry.office || ""),
        remarks: String(entry.remarks || ""),
        days: String(entry.days || entry.daysToConsume || ""),
      }));
      const lotSignature = (entries) => entries.map((entry) => [
        Number(entry.lotId) || 0,
        String(entry.lotNumber || entry.lot || "").trim(),
        toExpiryDateInput(entry.expiryDate || entry.expiry || ""),
      ].join("|")).sort();
      const existingPrice = Number(String(existing?.price || "").replace(/[^\d.-]/g, "")) || 0;
      const existingDpri = Number(String(existing?.dpri || "").replace(/[^\d.-]/g, "")) || 0;
      const snapshotOnlyEdit = savingExisting && itemForm.displayDeliveriesCarryForward
        && !changedStockEntries
        && Number(existing?.beginning ?? existingPrimaryLot?.beginning ?? 0) === beginning
        && itemForm.name.trim() === (existing?.name || "")
        && itemForm.unit.trim() === (existing?.unit || "")
        && (Number(itemForm.price) || 0) === existingPrice
        && (Number(itemForm.dpri) || 0) === existingDpri
        && itemForm.category.trim() === (existing?.category || "")
        && itemForm.other.trim() === (existing?.other || "")
        && JSON.stringify(lotSignature(lotEntries)) === JSON.stringify(lotSignature(existing?.lots || []))
        && JSON.stringify(normalizeStockEntries(newItem.stockCardEntries)) === JSON.stringify(normalizeStockEntries(existingPrimaryLot?.stockCardEntries || existing?.stockCardEntries || []));
      const payload = {
        section: "regular",
        month: stockMonth,
        name: newItem.name,
        unit: newItem.unit,
        unitPrice: Number(itemForm.price) || 0,
        dpriPrice: Number(itemForm.dpri) || 0,
        beginningBalance: beginning,
        category: newItem.category,
        otherCategory: newItem.other,
      };
      if (savingExisting) {
        Object.assign(payload, {
          itemId: existing.itemId,
          lotId: primaryLotId,
          beginningBalanceScope: "item",
          lotNumber: primaryLotEntry?.lotNumber || "",
          expiryDate: primaryLotEntry?.expiryDate || "",
          beginningBalance: beginning,
          item: {
            name: newItem.name,
            unit: newItem.unit,
            unitPrice: Number(itemForm.price) || 0,
            dpriPrice: Number(itemForm.dpri) || 0,
            category: newItem.category,
            otherCategory: newItem.other,
            lotNumber: primaryLotEntry?.lotNumber || "",
            expiryDate: primaryLotEntry?.expiryDate || "",
          },
          additionalLots: lotEntries.filter((entry) => Number(entry.lotId) !== primaryLotId),
          removedLotIds,
          knownMovementIds: movementLots.flatMap((lot) => lot.stockCardEntries || [])
            .map((entry) => Number(entry.movementId))
            .filter((id, index, ids) => Number.isInteger(id) && id > 0 && ids.indexOf(id) === index),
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
            lotId: entry.lotId ?? primaryLotId,
          })),
        });
      } else {
        Object.assign(payload, {
          lots: lotEntries.map((entry, index) => ({ lotNumber: entry.lotNumber, expiryDate: entry.expiryDate, beginningBalance: index === 0 ? beginning : 0 })),
        });
      }
      if (!snapshotOnlyEdit) {
        await requestJson(savingExisting ? "/api/inventory/save-stock-card.php" : "/api/inventory/create.php", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify(payload),
        });
      }
      if (savingExisting && itemForm.displayDeliveriesCarryForward) {
        await requestJson("/api/inventory/monthly-deliveries.php", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({
            section: "regular",
            itemId: existing.itemId,
            month: stockMonth,
            removedMovementIds: itemForm.displayDeliveriesRemovedMovementIds,
            deliveries: itemForm.displayDeliveries.filter((delivery) => delivery.carryForward).map((delivery) => ({
              // Date inputs use ISO format; keep it ISO for the snapshot API.
              movementId: delivery.movementId ?? null,
              date: delivery.date || "",
              qty: Number(delivery.qty) || 0,
              vendor: (delivery.vendor || "").trim(),
            })),
          }),
        });
      }
      const refreshed = await requestJson(
        `/api/inventory/index.php?section=regular&month=${encodeURIComponent(stockMonth)}`,
      );
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
      announceInventoryDataChanged();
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
    if (!window.confirm(`Permanently delete ${item.name}, including its lots, balances, stock movements, and monthly-consumption rows? Only this Regular item will be affected. This cannot be undone.`)) return;
    try {
      await requestJson("/api/inventory/delete.php", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ section: "regular", itemId: item.itemId }),
      });
      const refreshed = await requestJson(`/api/inventory/index.php?section=regular&month=${encodeURIComponent(stockMonth)}`);
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
      announceInventoryDataChanged();
      setAddItemOpen(false);
      setEditingItemNo(null);
    } catch (error) {
      setDatabaseError(error.message);
    }
  }

  async function saveDailyConsumption(item, day, quantity) {
    setDatabaseError("");
    try {
      const refreshedRows = await saveDailyConsumptionCell({
        section: "regular", month: stockMonth, csrfToken, item, day, quantity,
      });
      setRows(refreshedRows);
      announceInventoryDataChanged();
      return true;
    } catch (error) {
      setDatabaseError(error.message);
      return false;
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
              csrfToken={csrfToken}
              onStockMonthChange={onStockMonthChange}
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
          <span>↔</span> Type daily consumption directly in a day cell; clear
          it to reverse that stock out. Swipe or scroll to see all columns.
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
            allRows={rows}
            periodLabels={weeklyRanges}
            stockMonth={stockMonth}
            regular
            section="regular"
            csrfToken={csrfToken}
            monthLabel={monthLabel}
            onItemClick={beginEditItem}
            onStockMonthChange={onStockMonthChange}
            onDailyConsumptionChange={saveDailyConsumption}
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
                          disabled={isLotDetailsLocked(index)}
                          title={isLotDetailsLocked(index) ? "Lot details can only be edited in the month the lot was first recorded." : undefined}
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
                          disabled={isLotDetailsLocked(index)}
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
                {itemForm.displayDeliveries.map((delivery, index) => (
                  <div className="regular-delivery-fields" key={index}>
                    <label>
                      Delivery Date
                      <MDYDateInput
                        value={delivery.date}
                        disabled={delivery.carryForward}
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
                        disabled={delivery.carryForward}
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
                        disabled={delivery.carryForward}
                        onChange={(event) =>
                          updateDelivery(index, "vendor", event.target.value)
                        }
                        placeholder="Supplier name"
                      />
                    </label>
                    <button
                      type="button"
                      className="regular-remove-delivery"
                      onClick={() =>
                        setItemForm((current) => ({
                          ...current,
                          displayDeliveries: current.displayDeliveries.filter(
                            (_, rowIndex) => rowIndex !== index,
                          ),
                          displayDeliveriesRemovedMovementIds: current.displayDeliveries[index]?.carryForward
                            && Number(current.displayDeliveries[index]?.movementId) > 0
                            ? [...new Set([
                                ...current.displayDeliveriesRemovedMovementIds,
                                Number(current.displayDeliveries[index].movementId),
                              ])]
                            : current.displayDeliveriesRemovedMovementIds,
                          deliveries: current.displayDeliveries[index]?.carryForward
                            ? current.deliveries
                            : current.deliveries.filter((delivery) => current.displayDeliveries[index]?.movementId != null
                              ? Number(delivery.movementId) !== Number(current.displayDeliveries[index].movementId)
                              : delivery.draftId !== current.displayDeliveries[index]?.draftId),
                        }))
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="regular-add-delivery"
                  onClick={() =>
                    setItemForm((current) => ({
                      ...current,
                      ...(() => {
                        const draftId = crypto.randomUUID();
                        const delivery = { ...blankDelivery(stockMonth), draftId };
                        return {
                          displayDeliveries: [
                            ...current.displayDeliveries,
                            { ...delivery, carryForward: false },
                          ],
                          deliveries: [...current.deliveries, delivery],
                        };
                      })(),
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
                    const selectedLot = saved.lots?.find((lot) =>
                      Number(lot.lotId) === Number(itemForm.primaryLotId),
                    ) || saved.lots?.[0];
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
                    const selectedLotEntries = reconcileStockCardEntries(
                      { ...itemForm, deliveries, daily },
                      stockMonth,
                      saved.daily ?? null,
                      saved.deliveries ?? null,
                    );
                    const cardEntries = selectedLotEntries.map((entry) => ({
                      ...entry,
                      lotId: entry.lotId ?? selectedLot?.lotId ?? saved.lotId,
                    }));
                    const selected = {
                      ...saved,
                      lotId: selectedLot?.lotId ?? saved.lotId,
                      no: editingItemNo ?? saved.no,
                      name: itemForm.name,
                      unit: itemForm.unit,
                      category: itemForm.category,
                      other: itemForm.other,
                      beginning: Number(itemForm.beginning) || 0,
                      deliveries,
                      daily,
                      stockCardEntries: cardEntries,
                      ending: calculatedTotals.ending,
                      monthly: calculatedTotals.monthly,
                      weekly: calculatedTotals.weekly,
                    };
                    const updateDraft = (updated) => {
                      setItemForm((current) => ({
                        ...current,
                        beginning: updated.beginning ?? current.beginning,
                        deliveries: (updated.deliveries || []).map((delivery) => ({
                          date: toDateInput(delivery.date),
                          qty: delivery.qty,
                          vendor: delivery.vendor,
                        })),
                        daily: updated.daily ?? current.daily,
                        stockCardEntries: updated.stockCardEntries ?? current.stockCardEntries,
                      }));
                    };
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
