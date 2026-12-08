import { requestJson } from "../services/api.js";
import mapRegularDatabaseRows from "./mapRegularDatabaseRows.js";

export default async function saveDailyConsumptionCell({
  section,
  month,
  csrfToken,
  item,
  day,
  quantity,
}) {
  if (!item?.itemId) {
    throw new Error("Save the inventory item before entering daily consumption.");
  }

  await requestJson("/api/inventory/daily-consumption.php", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({
      section,
      itemId: item.itemId,
      month,
      day,
      quantity,
    }),
  });

  const refreshed = await requestJson(
    `/api/inventory/index.php?section=${encodeURIComponent(section)}&month=${encodeURIComponent(month)}`,
  );
  return mapRegularDatabaseRows(refreshed.rows, month);
}
