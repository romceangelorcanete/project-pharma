export default function groupInventoryLots(rows = []) {
  const items = new Map();
  rows.forEach((row) => {
    const key = String(row.itemId ?? row.id ?? `${row.no ?? row.stockNo ?? ""}:${row.name ?? ""}`);
    const current = items.get(key) || {
      ...row,
      lots: [],
      expiry: "",
      lot: "",
      beginning: 0,
      ending: 0,
      monthly: 0,
      weekly: Array(5).fill(0),
      daily: {},
      deliveries: [],
    };
    current.lots.push({
      itemId: row.itemId,
      lotId: row.lotId,
      lot: row.lot ?? "",
      expiry: row.expiry ?? "",
      beginning: Number(row.beginning) || 0,
      ending: Number(row.ending ?? row.beginning) || 0,
      monthly: Number(row.monthly) || 0,
      weekly: row.weekly || Array(5).fill(0),
      daily: row.daily || {},
      deliveries: row.deliveries || [],
      stockCardEntries: row.stockCardEntries || [],
      stockCardHistory: row.stockCardHistory || [],
    });
    current.beginning += Number(row.beginning) || 0;
    current.ending += Number(row.ending ?? row.beginning) || 0;
    current.monthly += Number(row.monthly) || 0;
    (row.weekly || []).forEach((value, index) => {
      current.weekly[index] = (current.weekly[index] || 0) + (Number(value) || 0);
    });
    Object.entries(row.daily || {}).forEach(([day, value]) => {
      current.daily[day] = (Number(current.daily[day]) || 0) + (Number(value) || 0);
    });
    current.deliveries.push(...(row.deliveries || []));
    items.set(key, current);
  });
  return [...items.values()].map((item) => {
    const lots = item.lots;
    return {
      ...item,
      lotId: lots[0]?.lotId ?? null,
      // Keep indexed lines aligned between expiry and lot number. An empty
      // value remains an empty line when only one side of a pair is present.
      expiry: lots.some((lot) => lot.expiry || lot.lot) ? lots.map((lot) => lot.expiry || "").join("\n") : "",
      lot: lots.some((lot) => lot.expiry || lot.lot) ? lots.map((lot) => lot.lot || "").join("\n") : "",
      deliveries: item.deliveries.sort((a, b) => {
        const timestamp = (value) => {
          const match = String(value ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
          return match ? new Date(Number(match[3]), Number(match[1]) - 1, Number(match[2])).getTime() : new Date(value).getTime();
        };
        return timestamp(a.date) - timestamp(b.date);
      }),
      stockCardEntries: lots[0]?.stockCardEntries || [],
      stockCardHistory: lots[0]?.stockCardHistory || [],
    };
  });
}
