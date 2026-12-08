const STORAGE_KEY = "pharma-inventory-data-changed";

export function announceInventoryDataChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("inventory:data-changed"));
  try {
    window.localStorage.setItem(STORAGE_KEY, `${Date.now()}-${Math.random()}`);
  } catch {
    // Same-tab refresh still works when browser storage is unavailable.
  }
}

export function subscribeInventoryDataChanged(callback) {
  if (typeof window === "undefined") return () => {};
  const onLocalChange = () => callback();
  const onStorageChange = (event) => {
    if (event.key === STORAGE_KEY) callback();
  };
  window.addEventListener("inventory:data-changed", onLocalChange);
  window.addEventListener("storage", onStorageChange);
  return () => {
    window.removeEventListener("inventory:data-changed", onLocalChange);
    window.removeEventListener("storage", onStorageChange);
  };
}
