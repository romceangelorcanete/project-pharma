import { useEffect, useState } from "react";
import MonthlyStockCard from "../components/MonthlyStockCard.jsx";
import MDYDateInput from "../components/MDYDateInput.jsx";
import ExportEstockButton from "../components/ExportEstockButton.jsx";
import { getRegularDropdownOptions } from "./regularDropdownOptions.js";
import useInventoryRows from "../hooks/useInventoryRows.js";
import { calculateInventoryTotals } from "../utils/inventoryCalculations.js";
import { reconcileStockCardEntries, timestampChangedDailyIssues } from "../utils/stockCardEntries.js";
import { requestJson } from "../services/api.js";
import mapRegularDatabaseRows from "../utils/mapRegularDatabaseRows.js";
import saveDailyConsumptionCell from "../utils/saveDailyConsumptionCell.js";
import { announceInventoryDataChanged, subscribeInventoryDataChanged } from "../utils/inventorySync.js";
import "./RegularInventory.css";
import "./DonationInventory.css";
import "./MhmapInventory.css";

const donationWeeklyRanges = ["1-7", "8-14", "15-21", "22-28", "29-31"];
const deliveryDateForPeriod = (period) => {
  const [year, month] = period.split("-").map(Number);
  const day = Math.min(new Date().getDate(), new Date(year, month, 0).getDate());
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};
const blankDelivery = (period) => ({
  date: deliveryDateForPeriod(period),
  qty: "",
  vendor: "",
  createdAt: "",
});
const normalizeDeliveryPeriod = (delivery, period) => {
  const date = dateToInput(delivery.date || "");
  return delivery.carryForward || (date && date.slice(0, 7) === period)
    ? { ...delivery, date }
    : { ...delivery, date: deliveryDateForPeriod(period) };
};
const blankForm = (period) => ({
  name: "",
  unit: "",
  expiryDates: [""],
  lotNumbers: [""],
  lotIds: [null],
  primaryLotId: null,
  beginning: "",
  deliveries: [blankDelivery(period)],
  displayDeliveries: [{ ...blankDelivery(period), carryForward: false }],
  displayDeliveriesCarryForward: false,
  displayDeliveriesRemovedMovementIds: [],
  daily: {},
  stockCardEntries: [],
  ending: "",
  monthly: "",
  weekly: ["", "", "", "", ""],
});

function isGeneratedTransfer(row) {
  const label = row.vendor || row.party || row.reference || "";
  return /^TRANSFER FROM\b/i.test(String(label).trim());
}

function removeGeneratedTransferRows(form) {
  const deliveries = Array.isArray(form.deliveries) ? form.deliveries : [];
  const transferDeliveries = deliveries.filter(isGeneratedTransfer);
  const transferQuantity = transferDeliveries.length
    ? transferDeliveries.reduce((total, delivery) => total + (Number(delivery.qty) || 0), 0)
    : (form.stockCardEntries || []).filter((entry) => Number(entry.receipt) > 0 && isGeneratedTransfer(entry))
        .reduce((total, entry) => total + (Number(entry.receipt) || 0), 0);
  if (transferQuantity <= 0) return form;
  return {
    ...form,
    beginning: (Number(form.beginning) || 0) + transferQuantity,
    deliveries: deliveries.filter((delivery) => !isGeneratedTransfer(delivery)),
    displayDeliveries: (form.displayDeliveries || []).filter((delivery) => !isGeneratedTransfer(delivery)),
    stockCardEntries: (form.stockCardEntries || []).filter((entry) => !isGeneratedTransfer(entry)),
  };
}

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

export default function DonationInventory({
  csrfToken,
  stockMonth,
  onStockMonthChange,
  monthLabel,
  onOpenStockCard,
  registerStockCardReturnUpdater,
  preparedBy,
  preparedByPosition,
  inventoryType = "donation",
  weeklyRanges = donationWeeklyRanges,
}) {
  const daysInMonth = new Date(
    Number(stockMonth.slice(0, 4)),
    Number(stockMonth.slice(5, 7)),
    0,
  ).getDate();
  const isMhmap = inventoryType === "mhmap";
  const pageLabel = isMhmap ? "MHMAP" : "Donation";
  const pageClass = isMhmap
    ? "mhmap-inventory-page"
    : "donation-inventory-page";
  const sectionId = isMhmap ? "mhmap" : "donation";
  const [rows, setRows] = useInventoryRows(sectionId, stockMonth);
  const [databaseError, setDatabaseError] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const requestKey = `${stockMonth}:${refreshToken}`;
  const [loadedRequestKey, setLoadedRequestKey] = useState(null);
  const databaseLoading = loadedRequestKey !== requestKey;
  useEffect(() => {
    let active = true;
    requestJson(`/api/inventory/index.php?section=${sectionId}&month=${encodeURIComponent(stockMonth)}`)
      .then((result) => {
        if (!active) return;
        setRows(mapRegularDatabaseRows(result.rows, stockMonth));
        setDatabaseError("");
      })
      .catch((error) => { if (active) setDatabaseError(error.message); })
      .finally(() => { if (active) setLoadedRequestKey(requestKey); });
    return () => { active = false; };
  }, [sectionId, stockMonth, setRows, refreshToken, requestKey]);
  useEffect(() => subscribeInventoryDataChanged(() => setRefreshToken((value) => value + 1)), []);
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
    () => {
      const form = removeGeneratedTransferRows(savedFormDraft?.itemForm || blankForm(stockMonth));
      return {
        ...blankForm(stockMonth),
        ...form,
        deliveries: (form.deliveries || blankForm(stockMonth).deliveries).map((delivery) => normalizeDeliveryPeriod(delivery, stockMonth)),
        displayDeliveries: (form.displayDeliveries || (form.deliveries || []).map((delivery) => ({ ...delivery, carryForward: false }))).map((delivery) => normalizeDeliveryPeriod(delivery, stockMonth)),
        displayDeliveriesRemovedMovementIds: form.displayDeliveriesRemovedMovementIds || [],
      };
    },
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
      if (!updated) {
        // The inventory rows stay mounted while the Stock Card is open. Keep
        // the edit form aligned with that latest API-loaded balance when the
        // user returns without saving Stock Card changes.
        const currentItem = rows.find((row) => row.no === editingNo);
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
        date: dateToInput(delivery.date),
        qty: Number(delivery.qty) || 0,
        vendor: delivery.vendor || "",
        createdAt: delivery.createdAt || "",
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
    setItemForm(blankForm(stockMonth));
    setItemFormOpen(true);
  }

  function beginEditItem(item) {
    setEditingNo(item.no);
    const primaryLot = item.lots?.find((lot) =>
      (Number(lot.beginning) || 0) !== 0 ||
      (lot.stockCardEntries || []).length > 0 ||
      (lot.deliveries || []).some((delivery) => Number(delivery.qty) > 0) ||
      Object.values(lot.daily || {}).some((quantity) => Number(quantity) > 0),
    ) || item.lots?.[0];
    const expiryDates = item.lots?.length ? item.lots.map((lot) => expiryToInput(lot.expiry || "")) : String(item.expiry || "").split("\n").filter(Boolean).map(expiryToInput);
    const sourceDeliveries = item.deliveries ?? primaryLot?.deliveries ?? [];
    const transferDeliveries = sourceDeliveries.filter(isGeneratedTransfer);
    const sourceStockCardEntries = item.stockCardEntries || primaryLot?.stockCardEntries || [];
    const transferQuantity = transferDeliveries.length
      ? transferDeliveries.reduce((total, delivery) => total + (Number(delivery.qty) || 0), 0)
      : sourceStockCardEntries.filter((entry) => Number(entry.receipt) > 0 && isGeneratedTransfer(entry))
          .reduce((total, entry) => total + (Number(entry.receipt) || 0), 0);
    const deliveries = sourceDeliveries.filter((delivery) => !isGeneratedTransfer(delivery)).length
      ? sourceDeliveries.filter((delivery) => !isGeneratedTransfer(delivery)).map((delivery) => normalizeDeliveryPeriod({
          ...delivery,
          date: dateToInput(delivery.date || ""), qty: delivery.qty ?? "", vendor: delivery.vendor || "",
          createdAt: delivery.createdAt || "", movementId: delivery.movementId ?? null,
          draftId: delivery.draftId || (delivery.movementId == null ? crypto.randomUUID() : undefined),
        }, stockMonth))
      : [{ ...blankDelivery(stockMonth), draftId: crypto.randomUUID() }];
    const sourceDisplayDeliveries = (item.displayDeliveries || []).filter((delivery) => !isGeneratedTransfer(delivery));
    const displayDeliveries = sourceDisplayDeliveries.length
      ? sourceDisplayDeliveries.map((delivery) => normalizeDeliveryPeriod({
          ...delivery,
          date: dateToInput(delivery.date || ""), qty: delivery.qty ?? "", vendor: delivery.vendor || "",
          createdAt: delivery.createdAt || "", movementId: delivery.movementId ?? null,
          carryForward: Boolean(delivery.carryForward),
        }, stockMonth))
      : deliveries.map((delivery) => ({ ...delivery, carryForward: false }));
    setItemForm({
      name: item.name || "",
      unit: item.unit || "",
      expiryDates: expiryDates.length ? expiryDates : [""],
      lotNumbers: item.lots?.length ? item.lots.map((lot) => lot.lot || "") : String(item.lot || "").split("\n").filter(Boolean).length ? String(item.lot || "").split("\n").filter(Boolean) : [""],
      lotIds: item.lots?.length ? item.lots.map((lot) => lot.lotId ?? null) : [item.lotId ?? null],
      primaryLotId: primaryLot?.lotId ?? item.lotId ?? null,
      beginning: (Number(item.beginning ?? primaryLot?.beginning) || 0) + transferQuantity,
      deliveries,
      displayDeliveries,
      displayDeliveriesCarryForward: Boolean(item.displayDeliveriesCarryForward),
      displayDeliveriesRemovedMovementIds: item.displayDeliveriesRemovedMovementIds || [],
      daily: { ...(item.daily ?? primaryLot?.daily ?? {}) },
      stockCardEntries: sourceStockCardEntries.filter((entry) => !isGeneratedTransfer(entry)),
      ending: item.ending ?? primaryLot?.ending ?? "",
      monthly: item.monthly ?? primaryLot?.monthly ?? "",
      weekly: weeklyRanges.map((_, index) => item.weekly?.[index] ?? primaryLot?.weekly?.[index] ?? 0),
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

  function isLotDetailsLocked(index) {
    const lotId = Number(itemForm.lotIds?.[index]);
    if (!lotId) return false;
    const item = rows.find((row) => row.no === editingNo);
    const lot = item?.lots?.find((entry) => Number(entry.lotId) === lotId);
    return Boolean(lot?.startPeriod && lot.startPeriod < stockMonth);
  }

  function isOnlySavedLot(index) {
    const item = rows.find((row) => row.no === editingNo);
    const lotId = Number(itemForm.lotIds?.[index]);
    const hasReplacement = (itemForm.lotIds || []).some((value, rowIndex) =>
      rowIndex !== index && (Number(value) > 0
        || String(itemForm.lotNumbers?.[rowIndex] || "").trim() !== ""
        || String(itemForm.expiryDates?.[rowIndex] || "").trim() !== ""),
    );
    return editingNo !== null && item?.itemId != null && lotId > 0 && !hasReplacement;
  }

  function removeLotPair(index) {
    if (isOnlySavedLot(index)) {
      setDatabaseError("Keep at least one saved lot for this item. You can delete the entire item with Delete item.");
      return;
    }
    setDatabaseError("");
    const item = rows.find((row) => row.no === editingNo);
    const current = itemForm;
    const removedLotId = Number(current.lotIds?.[index]) || null;
    const lotNumbers = current.lotNumbers.filter((_, rowIndex) => rowIndex !== index);
    const expiryDates = current.expiryDates.filter((_, rowIndex) => rowIndex !== index);
    const lotIds = (current.lotIds || []).filter((_, rowIndex) => rowIndex !== index);
    const removingPrimary = removedLotId === Number(current.primaryLotId);
    if (!removedLotId) {
      setItemForm({
        ...current,
        lotNumbers,
        expiryDates,
        lotIds,
        primaryLotId: removingPrimary ? lotIds.map(Number).find((lotId) => lotId > 0) ?? null : current.primaryLotId,
      });
      return;
    }

    const nextPrimaryId = removingPrimary
      ? lotIds.map(Number).find((lotId) => lotId > 0)
      : Number(current.primaryLotId);
    if (!nextPrimaryId) {
      setDatabaseError("Add and save a replacement lot before removing this lot.");
      return;
    }
    const survivor = item?.lots?.find((lot) => Number(lot.lotId) === nextPrimaryId);
    const removedLot = item?.lots?.find((lot) => Number(lot.lotId) === removedLotId);
    const targetLotEntries = removingPrimary ? survivor?.stockCardEntries || [] : current.stockCardEntries || [];
    const removedLotEntries = removingPrimary ? current.stockCardEntries || [] : removedLot?.stockCardEntries || [];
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
    const survivorDeliveries = deliveriesToKeep.map((delivery) => ({
      date: dateToInput(delivery.date || ""), qty: delivery.qty ?? "", vendor: delivery.vendor || "",
      createdAt: delivery.createdAt || "", movementId: delivery.movementId ?? null,
      draftId: delivery.draftId || (delivery.movementId == null ? crypto.randomUUID() : undefined),
    }));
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
    const nextDeliveries = survivorDeliveries.length
      ? survivorDeliveries
      : [{ ...blankDelivery(stockMonth), draftId: crypto.randomUUID() }];
    setItemForm({
      ...current,
      lotNumbers,
      expiryDates,
      lotIds,
      primaryLotId: nextPrimaryId,
      // Removing lots folds their previous-month closing stock into the
      // surviving lot; avoid adding the same prior balance more than once.
      beginning: previousBalanceTotal,
      deliveries: nextDeliveries,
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

  async function saveItem(event) {
    event.preventDefault();
    setDatabaseError("");
    const lotEntries = itemForm.lotNumbers.map((lot, index) => ({
      lotId: itemForm.lotIds?.[index] ?? null,
      lotNumber: lot.trim(),
      // Date inputs already provide ISO YYYY-MM-DD, which the API requires.
      expiryDate: itemForm.expiryDates[index]?.trim() || "",
    })).filter((entry) => Number(entry.lotId) > 0 || entry.lotNumber || entry.expiryDate);
    const existingForEdit = rows.find((item) => item.no === editingNo);
    const primaryLotId = Number(itemForm.primaryLotId) || Number(existingForEdit?.lotId);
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
      : JSON.stringify(normalizeDeliveries(itemForm.deliveries)) !== JSON.stringify(normalizeDeliveries(previousLotDeliveries)) ||
        JSON.stringify(normalizeDaily(itemForm.daily)) !== JSON.stringify(normalizeDaily(previousLotDaily));
    if (changedStockEntries && editingNo === null) {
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
      expiry: lotEntries.map((entry) => entry.expiryDate).join("\n"),
      lot: lotEntries.map((entry) => entry.lotNumber).join("\n"),
      beginning,
      deliveries,
      daily,
      stockCardEntries: timestampChangedDailyIssues(
        reconcileStockCardEntries(
          { ...itemForm, beginning, deliveries, daily },
          stockMonth,
          previousLotDaily,
          previousLotDeliveries,
        ),
          previousLotDaily,
        daily,
        stockMonth,
      ),
      ending: calculatedTotals.ending,
      monthly: calculatedTotals.monthly,
      weekly: calculatedTotals.weekly,
    };
    try {
      const existing = rows.find((item) => item.no === editingNo);
      if (editingNo !== null && (!existing?.itemId || !primaryLotId)) {
        setDatabaseError("This item is missing its database item/lot reference.");
        return;
      }
      const savingExisting = editingNo !== null;
      const existingPrimaryLot = existing?.lots?.find((lot) => Number(lot.lotId) === primaryLotId) || existing?.lots?.[0];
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
        expiryToInput(entry.expiryDate || entry.expiry || ""),
      ].join("|")).sort();
      const snapshotOnlyEdit = savingExisting && itemForm.displayDeliveriesCarryForward
        && !changedStockEntries
        && Number(existing?.beginning ?? existingPrimaryLot?.beginning ?? 0) === beginning
        && itemForm.name.trim() === (existing?.name || "")
        && itemForm.unit === (existing?.unit || "")
        && JSON.stringify(lotSignature(lotEntries)) === JSON.stringify(lotSignature(existing?.lots || []))
        && JSON.stringify(normalizeStockEntries(newItem.stockCardEntries)) === JSON.stringify(normalizeStockEntries(existingPrimaryLot?.stockCardEntries || existing?.stockCardEntries || []));
      const payload = {
        section: sectionId,
        month: stockMonth,
        name: newItem.name,
        unit: newItem.unit,
        beginningBalance: beginning,
      };
      if (savingExisting) {
        Object.assign(payload, {
          itemId: existing.itemId,
          lotId: primaryLotId,
          beginningBalanceScope: "item",
          lotNumber: lotEntries.find((entry) => Number(entry.lotId) === primaryLotId)?.lotNumber || "",
          expiryDate: lotEntries.find((entry) => Number(entry.lotId) === primaryLotId)?.expiryDate || "",
          beginningBalance: beginning,
          item: {
            name: newItem.name,
            unit: newItem.unit,
            lotNumber: lotEntries.find((entry) => Number(entry.lotId) === primaryLotId)?.lotNumber || "",
            expiryDate: lotEntries.find((entry) => Number(entry.lotId) === primaryLotId)?.expiryDate || "",
          },
          additionalLots: lotEntries.filter((entry) => Number(entry.lotId) !== primaryLotId),
          removedLotIds,
          knownMovementIds: movementLots.flatMap((lot) => lot.stockCardEntries || [])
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
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify(payload),
        });
      }
      if (savingExisting && itemForm.displayDeliveriesCarryForward) {
        await requestJson("/api/inventory/monthly-deliveries.php", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({
            section: sectionId,
            itemId: existing.itemId,
            month: stockMonth,
            removedMovementIds: itemForm.displayDeliveriesRemovedMovementIds,
            deliveries: itemForm.displayDeliveries.filter((delivery) => delivery.carryForward).map((delivery) => ({
              movementId: delivery.movementId ?? null,
              // Snapshot API stores canonical YYYY-MM-DD dates.
              date: delivery.date || "",
              qty: Number(delivery.qty) || 0,
              vendor: (delivery.vendor || "").trim(),
            })),
          }),
        });
      }
      const refreshed = await requestJson(`/api/inventory/index.php?section=${sectionId}&month=${encodeURIComponent(stockMonth)}`);
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
      announceInventoryDataChanged();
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
    if (!window.confirm(`Permanently delete ${item.name}, including its lots, balances, stock movements, and monthly-consumption rows? Only this Donation item will be affected. This cannot be undone.`)) return;
    try {
      await requestJson("/api/inventory/delete.php", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ section: sectionId, itemId: item.itemId }),
      });
      const refreshed = await requestJson(`/api/inventory/index.php?section=${sectionId}&month=${encodeURIComponent(stockMonth)}`);
      setRows(mapRegularDatabaseRows(refreshed.rows, stockMonth));
      announceInventoryDataChanged();
      setItemFormOpen(false);
      setEditingNo(null);
    } catch (error) {
      setDatabaseError(error.message);
    }
  }

  async function saveDailyConsumption(item, day, quantity) {
    setDatabaseError("");
    try {
      const refreshedRows = await saveDailyConsumptionCell({
        section: sectionId, month: stockMonth, csrfToken, item, day, quantity,
      });
      setRows(refreshedRows);
      announceInventoryDataChanged();
      return true;
    } catch (error) {
      setDatabaseError(error.message);
      return false;
    }
  }

  function updateDelivery(index, key, value) {
    setItemForm((current) => {
      const selected = current.displayDeliveries[index];
      if (selected?.carryForward) return current;
      const updated = { ...selected, [key]: value, createdAt: selected.createdAt || new Date().toISOString() };
      return {
        ...current,
        displayDeliveries: current.displayDeliveries.map((delivery, rowIndex) => rowIndex === index ? updated : delivery),
        deliveries: selected?.carryForward ? current.deliveries : current.deliveries.map((delivery) =>
          selected?.movementId != null
            ? Number(delivery.movementId) === Number(selected.movementId) ? { ...delivery, [key]: value } : delivery
            : selected?.draftId && delivery.draftId === selected.draftId ? { ...delivery, [key]: value } : delivery),
      };
    });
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
            section={sectionId}
            csrfToken={csrfToken}
            monthLabel={monthLabel}
            onItemClick={beginEditItem}
            onStockMonthChange={onStockMonthChange}
            onDailyConsumptionChange={saveDailyConsumption}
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
            aria-labelledby="donation-item-title"
          >
            <div className="regular-item-modal-heading">
              <div>
                <span className="ledger-kicker">
                  E-STOCK / {pageLabel.toUpperCase()} · DATABASE
                </span>
                <h2 id="donation-item-title">
                  {editingNo === null
                    ? `Add ${pageLabel.toLowerCase()} item`
                    : `Edit ${pageLabel.toLowerCase()} item`}
                </h2>
                <p>New items save to MySQL. Add a matching lot number and expiry date for each lot. Beginning balance applies to the first lot; use Stock Movements to add stock to other lots.</p>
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
                      onClick={() => setItemForm((current) => {
                        const selected = current.displayDeliveries[index];
                        return {
                          ...current,
                          displayDeliveries: current.displayDeliveries.filter((_, rowIndex) => rowIndex !== index),
                          displayDeliveriesRemovedMovementIds: selected?.carryForward && Number(selected.movementId) > 0
                            ? [...new Set([...current.displayDeliveriesRemovedMovementIds, Number(selected.movementId)])]
                            : current.displayDeliveriesRemovedMovementIds,
                          deliveries: selected?.carryForward ? current.deliveries : current.deliveries.filter((entry) => selected?.movementId != null
                            ? Number(entry.movementId) !== Number(selected.movementId)
                            : entry.draftId !== selected?.draftId),
                        };
                      })}
                    >Remove</button>
                  </div>
                ))}
                <button
                  type="button"
                  className="regular-add-delivery"
                  onClick={() =>
                    setItemForm((current) => {
                      const draftId = crypto.randomUUID();
                      const delivery = { ...blankDelivery(stockMonth), draftId };
                      return { ...current, displayDeliveries: [...current.displayDeliveries, { ...delivery, carryForward: false }], deliveries: [...current.deliveries, delivery] };
                    })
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
                      rows.find((item) => item.no === editingNo) ||
                      rows[0] ||
                      {};
                    const selectedLot = saved.lots?.find((lot) => Number(lot.lotId) === Number(itemForm.primaryLotId)) || saved.lots?.[0];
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
                      itemForm.deliveries ?? [],
                    );
                    const cardEntries = selectedLotEntries
                      .filter((entry) => !isGeneratedTransfer(entry))
                      .map((entry) => ({ ...entry, lotId: entry.lotId ?? selectedLot?.lotId ?? saved.lotId }));
                    const selected = {
                      ...saved,
                      lotId: selectedLot?.lotId ?? saved.lotId,
                      no: editingNo ?? saved.no,
                      name: itemForm.name,
                      unit: itemForm.unit,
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
                        deliveries: (updated.deliveries || []).filter((delivery) => !isGeneratedTransfer(delivery)).map((delivery) => ({
                          date: dateToInput(delivery.date),
                          qty: delivery.qty,
                          vendor: delivery.vendor,
                        })),
                        daily: updated.daily ?? current.daily,
                        stockCardEntries: (updated.stockCardEntries || current.stockCardEntries).filter((entry) => !isGeneratedTransfer(entry)),
                      }));
                    };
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
