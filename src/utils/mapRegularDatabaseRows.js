import { calculateInventoryTotals } from "./inventoryCalculations.js";
import groupInventoryLots from "./groupInventoryLots.js";

const weeklyRanges = ["1-7", "8-14", "15-21", "22-28", "29-31"];

function toStockCardDate(value = "") {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${Number(match[2])}/${Number(match[3])}/${match[1]}` : value;
}

export default function mapRegularDatabaseRows(rows, period) {
  const [year, month] = period.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const mappedRows = rows.map((row) => {
    const expiry = row.expiry ? new Date(`${row.expiry}T00:00:00`).toLocaleDateString("en-US") : "";
    const deliveries = (row.deliveries || []).map((delivery) => ({ ...delivery, date: toStockCardDate(delivery.date || "") }));
    const displayDeliveries = (row.displayDeliveries || deliveries).map((delivery) => ({ ...delivery, date: toStockCardDate(delivery.date || "") }));
    const item = {
      no: row.stockNo ?? row.id, stockNo: row.stockNo ?? "", itemId: row.itemId, lotId: row.lotId,
      lotStartPeriod: row.lotStartPeriod || "",
      name: row.name, unit: row.unit || "",
      price: String.fromCharCode(8369) + Number(row.price || 0).toFixed(2),
      dpri: String.fromCharCode(8369) + Number(row.dpri || 0).toFixed(2),
      category: row.category || "", other: row.other || "", expiry, lot: row.lot || "",
      beginning: Number(row.beginning) || 0, deliveries, displayDeliveries,
      hasPriorBalanceSnapshot: Boolean(row.hasPriorBalanceSnapshot),
      priorEndingBalance: Number(row.priorEndingBalance) || 0,
      displayDeliveriesFromMovements: Boolean(row.displayDeliveriesFromMovements),
      displayDeliveriesCarryForward: Boolean(row.displayDeliveriesCarryForward), daily: row.daily || {},
      displayDeliveriesRemovedMovementIds: row.displayDeliveriesRemovedMovementIds || [],
      stockCardEntries: row.stockCardEntries || [], stockCardHistory: row.stockCardHistory || [],
    };
    const totals = calculateInventoryTotals(item, weeklyRanges, daysInMonth);
    return { ...item, ending: totals.ending, monthly: totals.monthly, weekly: totals.weekly };
  });
  return groupInventoryLots(mappedRows);
}
