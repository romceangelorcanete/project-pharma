import { useCallback, useEffect, useRef, useState } from "react";
import UserManagement from "./UserManagement.jsx";
import AccountSettings from "./AccountSettings.jsx";
import RegularInventory from "./RegularInventory.jsx";
import mapRegularDatabaseRows from "../utils/mapRegularDatabaseRows.js";
import RegularDropdownOptions from "./RegularDropdownOptions.jsx";
import StockCardView from "./StockCardView.jsx";
import DonationInventory from "./DonationInventory.jsx";
import MonthlyConsumption from "./MonthlyConsumption.jsx";
import InventoryReport from "./InventoryReport.jsx";
import RPCIReport from "./RPCIReport.jsx";
import StockMovements from "./StockMovements.jsx";
import HelpCenter from "./HelpCenter.jsx";
import MonthYearPicker from "../components/MonthYearPicker.jsx";
import { requestJson } from "../services/api.js";
import useInventoryRows from "../hooks/useInventoryRows.js";
const dashboardSectionKeys = [
  "overview",
  "regular",
  "regular-options",
  "stock-cards",
  "donation",
  "mhmap",
  "monthly-consumption",
  "inventory",
  "rpci-regular",
  "rpci-donation",
  "account-settings",
  "user-management",
  "stock-movements",
  "help-center",
];

function SidebarIcon({ name }) {
  const shapes = {
    overview: (
      <>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1" />
      </>
    ),
    estock: (
      <>
        <path d="m12 3 8.5 4.5L12 12 3.5 7.5 12 3Z" />
        <path d="M3.5 12 12 16.5l8.5-4.5M3.5 16.5 12 21l8.5-4.5M12 12v9" />
      </>
    ),
    monthly: (
      <>
        <path d="M4 19.5h16M6.5 16v-4m5 4V7m5 9v-6" />
        <path d="M4 4.5h16" />
      </>
    ),
    inventory: (
      <>
        <path d="m4 7 8-4 8 4v10l-8 4-8-4V7Z" />
        <path d="m4 7 8 4 8-4M12 11v10" />
      </>
    ),
    rpci: (
      <>
        <path d="M7 3.5h7l4 4v13H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z" />
        <path d="M14 3.5v4h4M8.5 12h7M8.5 15.5h7" />
      </>
    ),
    users: (
      <>
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 5.5a3.1 3.1 0 0 1 0 6M17 15a4.8 4.8 0 0 1 3.5 4.6" />
      </>
    ),
    movement: (
      <>
        <path d="M20 7v5h-5M4 17v-5h5" />
        <path d="M5.7 9A7 7 0 0 1 18 6.5L20 12M4 12l2 5.5A7 7 0 0 0 18.3 15" />
      </>
    ),
    reports: (
      <>
        <path d="M4 20V10m5 10V4m5 16v-7m5 7V7" />
        <path d="M2.5 20.5h19" />
      </>
    ),
    options: (
      <>
        <path d="M4 6h16M4 12h16M4 18h16" />
        <circle cx="8" cy="6" r="1.7" fill="white" />
        <circle cx="15" cy="12" r="1.7" fill="white" />
        <circle cx="10" cy="18" r="1.7" fill="white" />
      </>
    ),
    help: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.7 9a2.4 2.4 0 1 1 4.2 1.6c-1 .9-1.9 1.3-1.9 2.8M12 17h.01" />
      </>
    ),
  };
  return (
    <svg
      className="sidebar-icon sidebar-icon-svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name]}
    </svg>
  );
}

function getSavedDashboardSection() {
  const pathSegments = window.location.pathname.split("/").filter(Boolean);
  if (pathSegments[0] === "user-management") return "user-management";
  const pathSection = pathSegments.at(-1);
  if (pathSection === "dashboard") return "overview";
  if (dashboardSectionKeys.includes(pathSection)) return pathSection;

  const hashSection = window.location.hash.slice(1);
  if (dashboardSectionKeys.includes(hashSection)) return hashSection;
  if (["reports", "activity", "team"].includes(hashSection)) return "overview";

  try {
    const savedSection = window.sessionStorage.getItem(
      "pharma-dashboard-section",
    );
    return dashboardSectionKeys.includes(savedSection)
      ? savedSection
      : "overview";
  } catch {
    return "overview";
  }
}

function getSavedStockCard() {
  try {
    const saved = window.sessionStorage.getItem("pharma-selected-stock-card");
    const item = saved ? JSON.parse(saved) : null;
    return item && typeof item === "object" && item.name
      ? item
      : null;
  } catch {
    return null;
  }
}

function getSavedStockCardReturnSection() {
  try {
    const saved = window.sessionStorage.getItem(
      "pharma-stock-card-return-section",
    );
    return ["regular", "donation", "mhmap"].includes(saved) ? saved : "regular";
  } catch {
    return "regular";
  }
}

function getCurrentStockMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function getSavedStockMonth() {
  try {
    const currentMonth = getCurrentStockMonth();
    const previousCalendarMonth = window.sessionStorage.getItem(
      "pharma-calendar-month",
    );
    if (previousCalendarMonth !== currentMonth) {
      window.sessionStorage.setItem("pharma-calendar-month", currentMonth);
      window.sessionStorage.setItem("pharma-stock-month", currentMonth);
      return currentMonth;
    }
    const saved = window.sessionStorage.getItem("pharma-stock-month");
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(saved || "")
      ? saved
      : currentMonth;
  } catch {
    return getCurrentStockMonth();
  }
}

function getInitialSidebarOpen() {
  return typeof window === "undefined" ? true : window.innerWidth > 760;
}

function parseExpiryDate(value) {
  const text = String(value || "").trim();
  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match)
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match)
    return new Date(Number(match[3]), Number(match[1]) - 1, Number(match[2]));
  match = text.match(/^(\d{1,2})\/(\d{4})$/);
  if (match) return new Date(Number(match[2]), Number(match[1]), 0);
  match = text.match(/^(\d{4})$/);
  if (match) return new Date(Number(match[1]), 11, 31);
  return null;
}

function getExpiringSoonItems(section, rows, today, cutoff) {
  return rows.flatMap((item) => {
    const balance = Number(item.ending ?? item.beginning) || 0;
    if (balance <= 0) return [];
    const expiries = String(item.expiry || "")
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean);
    const lots = String(item.lot || "")
      .split(/\r?\n/)
      .map((value) => value.trim());
    return expiries.flatMap((value, index) => {
      const date = parseExpiryDate(value);
      if (!date || date < today || date > cutoff) return [];
      return [
        {
          id: `${section}-${item.no}-${index}-${value}`,
          section:
            section === "regular"
              ? "Regular"
              : section === "donation"
                ? "Donation"
                : "MHMAP",
          itemName: item.name,
          lot: lots[index] || "—",
          balance,
          expiry: date,
        },
      ];
    });
  });
}

function getLowStockItems(section, rows) {
  return rows.flatMap((item) => {
    const balance = Number(item.ending ?? item.beginning) || 0;
    if (balance <= 0 || balance >= 100) return [];
    return [
      {
        id: `${section}-${item.no}-${item.name}`,
        section:
          section === "regular"
            ? "Regular"
            : section === "donation"
              ? "Donation"
              : "MHMAP",
        itemName: item.name,
        lot:
          String(item.lot || "")
            .split(/\r?\n/)
            .filter(Boolean)
            .join(", ") || "—",
        balance,
      },
    ];
  });
}

function formatRecentActivityTime(createdAt, movementDate, now = new Date()) {
  if (!createdAt)
    return new Date(`${movementDate}T12:00:00`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  const timestamp = new Date(createdAt);
  if (Number.isNaN(timestamp.getTime()))
    return new Date(`${movementDate}T12:00:00`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  const elapsedMinutes = Math.max(
    0,
    Math.floor((now.getTime() - timestamp.getTime()) / 60000),
  );
  if (elapsedMinutes < 1) return "Just now";
  if (elapsedMinutes < 60)
    return `${elapsedMinutes} ${elapsedMinutes === 1 ? "minute" : "minutes"} ago`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24)
    return `${elapsedHours} ${elapsedHours === 1 ? "hour" : "hours"} ago`;
  const yesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  );
  if (timestamp.toDateString() === yesterday.toDateString()) return "Yesterday";
  return timestamp.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export default function AdminDashboard({
  user,
  onUserUpdated,
  csrfToken,
  onLogout,
  submitting,
}) {
  const isAdminUser = (user?.roles || []).includes("admin");
  const accountRoleTitle = isAdminUser ? "Administrator" : "Pharmacist";
  const [sidebarOpen, setSidebarOpen] = useState(getInitialSidebarOpen);
  const sidebarIdleTimer = useRef(null);
  const [activeSection, setActiveSection] = useState(() => {
    const savedSection = getSavedDashboardSection();
    if (
      !isAdminUser &&
      ["user-management", "regular-options"].includes(savedSection)
    ) return "overview";
    if (savedSection === "stock-cards" && !getSavedStockCard()) return "overview";
    return savedSection;
  });
  const [selectedStockCard, setSelectedStockCard] = useState(getSavedStockCard);
  const [stockCardReturnSection, setStockCardReturnSection] = useState(
    getSavedStockCardReturnSection,
  );
  const stockCardReturnUpdater = useRef(null);
  const stockCardActions = useRef(null);
  const [pendingStockCardSection, setPendingStockCardSection] = useState(null);
  const [showStockCardSavePrompt, setShowStockCardSavePrompt] = useState(false);
  const registerStockCardReturnUpdater = useCallback((updater) => {
    stockCardReturnUpdater.current = updater;
  }, []);
  const registerStockCardActions = useCallback((actions) => {
    stockCardActions.current = actions;
  }, []);
  const [stockMonth, setStockMonth] = useState(getSavedStockMonth);

  useEffect(() => {
    const syncCalendarMonth = () => {
      const currentMonth = getCurrentStockMonth();
      try {
        const previousCalendarMonth = window.sessionStorage.getItem(
          "pharma-calendar-month",
        );
        if (previousCalendarMonth === currentMonth) return;
        window.sessionStorage.setItem("pharma-calendar-month", currentMonth);
        window.sessionStorage.setItem("pharma-stock-month", currentMonth);
      } catch {
        // Keep the visible month in sync if session storage is unavailable.
      }
      setStockMonth(currentMonth);
    };
    const timer = window.setInterval(syncCalendarMonth, 60_000);
    window.addEventListener("focus", syncCalendarMonth);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", syncCalendarMonth);
    };
  }, []);
  const [overviewRegularRows, setOverviewRegularRows] = useInventoryRows("regular", stockMonth);
  const [overviewDonationRows, setOverviewDonationRows] = useInventoryRows("donation", stockMonth);
  const [overviewMhmapRows, setOverviewMhmapRows] = useInventoryRows("mhmap", stockMonth);
  const [overviewLoadedMonth, setOverviewLoadedMonth] = useState(null);
  const [overviewMovements, setOverviewMovements] = useState([]);
  const [overviewYearlyMovements, setOverviewYearlyMovements] = useState([]);
  const [databaseStatus, setDatabaseStatus] = useState("checking");
  const [teamUsers, setTeamUsers] = useState(null);
  const [showExpiringSoon, setShowExpiringSoon] = useState(false);
  const [showLowStock, setShowLowStock] = useState(false);
  const [clockNow, setClockNow] = useState(() => new Date());
  const today = new Date(
    clockNow.getFullYear(),
    clockNow.getMonth(),
    clockNow.getDate(),
  );
  const expiryCutoff = new Date(today);
  expiryCutoff.setDate(expiryCutoff.getDate() + 90);
  const expiringSoonItems = [
    ...getExpiringSoonItems(
      "regular",
      overviewRegularRows,
      today,
      expiryCutoff,
    ),
    ...getExpiringSoonItems(
      "donation",
      overviewDonationRows,
      today,
      expiryCutoff,
    ),
    ...getExpiringSoonItems("mhmap", overviewMhmapRows, today, expiryCutoff),
  ].sort(
    (left, right) =>
      left.expiry - right.expiry || left.itemName.localeCompare(right.itemName),
  );
  const lowStockItems = [
    ...getLowStockItems("regular", overviewRegularRows),
    ...getLowStockItems("donation", overviewDonationRows),
    ...getLowStockItems("mhmap", overviewMhmapRows),
  ].sort(
    (left, right) =>
      left.balance - right.balance ||
      left.itemName.localeCompare(right.itemName),
  );
  const totalMedicineCount =
    overviewRegularRows.length +
    overviewDonationRows.length +
    overviewMhmapRows.length;
  const preparedByName = user?.fullName || user?.username || "";
  const preparedByPosition = (user?.positionTitle || "").toLocaleUpperCase();
  const [stockYear, stockMonthNumber] = stockMonth.split("-").map(Number);
  const stockMonthLabel = new Date(
    stockYear,
    stockMonthNumber - 1,
    1,
  ).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  useEffect(() => {
    let active = true;
    const sections = ["regular", "donation", "mhmap"];
    const refreshOverview = () => {
      if (activeSection === "overview") {
        requestJson("/api/inventory/yearly-movements.php")
          .then((result) => {
            if (active) setOverviewYearlyMovements(result.rows || []);
          })
          .catch(() => {
            if (active) setOverviewYearlyMovements([]);
          });
      }
      Promise.all(sections.map((section) => requestJson(
          `/api/inventory/index.php?section=${section}&month=${encodeURIComponent(stockMonth)}`,
        )))
        .then((inventoryResults) => {
          if (!active) return;
          setOverviewRegularRows(mapRegularDatabaseRows(inventoryResults[0].rows, stockMonth));
          setOverviewDonationRows(mapRegularDatabaseRows(inventoryResults[1].rows, stockMonth));
          setOverviewMhmapRows(mapRegularDatabaseRows(inventoryResults[2].rows, stockMonth));
          setOverviewLoadedMonth(stockMonth);
          Promise.allSettled(sections.map((section) => requestJson(
            `/api/inventory/movements.php?section=${section}&month=${encodeURIComponent(stockMonth)}`,
          ))).then((movementResults) => {
            if (!active) return;
            setOverviewMovements(movementResults
              .filter((result) => result.status === "fulfilled")
              .flatMap((result) => result.value.rows || []));
          });
        })
        .catch(() => {});
    };
    refreshOverview();
    window.addEventListener("inventory:data-changed", refreshOverview);
    const timer = activeSection === "overview"
      ? window.setInterval(refreshOverview, 15000)
      : null;
    return () => {
      active = false;
      window.removeEventListener("inventory:data-changed", refreshOverview);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [activeSection, stockMonth, setOverviewRegularRows, setOverviewDonationRows, setOverviewMhmapRows]);
  useEffect(() => {
    let active = true;
    const checkDatabase = (announceCheck = false) => {
      if (!navigator.onLine) {
        if (active) setDatabaseStatus("reconnecting");
        return;
      }
      if (announceCheck && active) setDatabaseStatus("checking");
      requestJson("/api/inventory/status.php")
        .then(() => { if (active) setDatabaseStatus("connected"); })
        .catch(() => {
          if (active) setDatabaseStatus(navigator.onLine ? "disconnected" : "reconnecting");
        });
    };
    checkDatabase();
    const handleOffline = () => {
      if (active) setDatabaseStatus("reconnecting");
    };
    const handleOnline = () => checkDatabase(true);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    const timer = window.setInterval(() => checkDatabase(), 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);
  useEffect(() => {
    if (!isAdminUser) return undefined;
    let active = true;
    requestJson("/api/users/index.php")
      .then((result) => {
        if (active) setTeamUsers(result.users || []);
      })
      .catch(() => {
        if (active) setTeamUsers(null);
      });
    return () => { active = false; };
  }, [isAdminUser]);
  const currentMonthMovements = overviewMovements.filter((movement) =>
    movement.date?.startsWith(`${stockMonth}-`),
  );
  const yearlyMovementEndYear = Math.max(
    2026,
    stockYear,
    ...overviewYearlyMovements.map((movement) => Number(movement.year) || 0),
  );
  const yearlyMovementChartData = Array.from(
    { length: yearlyMovementEndYear - 2026 + 1 },
    (_, index) => {
      const year = 2026 + index;
      const savedYear = overviewYearlyMovements.find(
        (movement) => Number(movement.year) === year,
      );
      return {
        year,
        unitsMoved: Number(savedYear?.unitsMoved) || 0,
      };
    },
  );
  const yearlyMovementScale = Math.max(
    1,
    ...yearlyMovementChartData.map((row) => row.unitsMoved),
  );
  const yearlyMovementX = (index) => yearlyMovementChartData.length === 1
    ? 403
    : 58 + (index * 690) / (yearlyMovementChartData.length - 1);
  const yearlyMovementY = (value) => 218 - (value / yearlyMovementScale) * 190;
  const yearlyUnitsMovedTotal = yearlyMovementChartData.reduce(
    (sum, row) => sum + row.unitsMoved,
    0,
  );
  const activeTeamUsers = (teamUsers || []).filter((teamUser) => teamUser.isActive);
  const adminCount = activeTeamUsers.filter((teamUser) => teamUser.role === "admin").length;
  const pharmacistCount = activeTeamUsers.filter((teamUser) => teamUser.role === "pharmacist").length;
  const latestMovements = [...currentMonthMovements]
    .sort(
      (a, b) =>
        String(b.createdAt || "").localeCompare(String(a.createdAt || "")) ||
        b.date.localeCompare(a.date),
    )
    .slice(0, 8);
  const monthEndDay = new Date(stockYear, stockMonthNumber, 0).getDate();
  // Show all days in the selected month, including future-dated movements
  // entered in advance, so the chart agrees with Transaction History.
  const chartEndDay = monthEndDay;
  const chartDayCount = chartEndDay;
  const chartDays = Array.from({ length: chartDayCount }, (_, index) => {
    const date = new Date(
      stockYear,
      stockMonthNumber - 1,
      chartEndDay - chartDayCount + 1 + index,
    );
    const key = `${stockMonth}-${String(date.getDate()).padStart(2, "0")}`;
    const dayMovements = currentMonthMovements.filter(
      (movement) => movement.date === key,
    );
    return {
      d: date.getDate(),
      received: dayMovements
        .filter((movement) => movement.type === "in")
        .reduce((sum, movement) => sum + (Number(movement.quantity) || 0), 0),
      issued: dayMovements
        .filter((movement) => movement.type === "out")
        .reduce((sum, movement) => sum + (Number(movement.quantity) || 0), 0),
    };
  });
  const chartScale = Math.max(
    0,
    ...chartDays.flatMap((day) => [day.received, day.issued]),
  );
  const chartStockInTotal = chartDays.reduce(
    (sum, day) => sum + day.received,
    0,
  );
  const chartStockOutTotal = chartDays.reduce(
    (sum, day) => sum + day.issued,
    0,
  );
  const chartMovementTotal = chartStockInTotal + chartStockOutTotal;
  const chartAxisStep = Math.max(
    1,
    10 ** Math.floor(Math.log10(chartScale)) / 5,
  );
  const chartAxisMax =
    chartScale === 0
      ? 0
      : Math.ceil(chartScale / chartAxisStep) * chartAxisStep;
  const liveClockLabel = `${clockNow.toLocaleDateString("en-US", { weekday: "long" })}, ${clockNow.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true })}, ${clockNow.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }).toUpperCase()}`;

  function scheduleSidebarAutoCollapse() {
    window.clearTimeout(sidebarIdleTimer.current);
    if (window.innerWidth <= 760) return;
    sidebarIdleTimer.current = window.setTimeout(
      () => setSidebarOpen(false),
      3000,
    );
  }

  function handleSidebarPointerActivity() {
    if (window.innerWidth <= 760) return;
    setSidebarOpen(true);
    scheduleSidebarAutoCollapse();
  }

  useEffect(() => {
    if (sidebarOpen) scheduleSidebarAutoCollapse();
    else window.clearTimeout(sidebarIdleTimer.current);
    return () => window.clearTimeout(sidebarIdleTimer.current);
  }, [sidebarOpen]);

  function navigateImmediately(section) {
    if (
      !isAdminUser &&
      ["user-management", "regular-options"].includes(section)
    ) {
      section = "overview";
    }
    setActiveSection(section);
    const route = section === "overview" ? "/dashboard" : `/${section}`;
    window.history.pushState({ section }, "", route);
    if (window.innerWidth <= 760) setSidebarOpen(false);
  }

  function navigateToSection(section) {
    if (
      !isAdminUser &&
      ["user-management", "regular-options"].includes(section)
    )
      return;
    if (section === activeSection) return;
    if (activeSection === "stock-cards" && stockCardActions.current?.isDirty) {
      setPendingStockCardSection(section);
      setShowStockCardSavePrompt(true);
      return;
    }
    navigateImmediately(section);
  }

  async function answerStockCardSavePrompt(saveChanges) {
    const actions = stockCardActions.current;
    if (saveChanges) {
      try {
        const updatedItem = await actions?.saveChanges?.();
        if (updatedItem) stockCardReturnUpdater.current?.(updatedItem);
      } catch (cause) {
        window.alert(cause.message || "Could not save the Stock Card.");
        return;
      }
    }
    actions?.clearDraft();
    stockCardActions.current = null;
    setShowStockCardSavePrompt(false);
    const section = pendingStockCardSection;
    setPendingStockCardSection(null);
    if (section) navigateImmediately(section);
  }

  function openStockCard(
    item = null,
    month = stockMonth,
    returnSection = "regular",
    updateDraft = null,
  ) {
    if (!item) return;
    setSelectedStockCard(item);
    setStockCardReturnSection(returnSection);
    stockCardReturnUpdater.current =
      stockCardReturnUpdater.current || updateDraft;
    setStockMonth(month);
    navigateToSection("stock-cards");
  }

  useEffect(() => {
    const clockTimer = window.setInterval(() => setClockNow(new Date()), 1000);
    return () => window.clearInterval(clockTimer);
  }, []);

  useEffect(() => {
    const currentRoute =
      activeSection === "overview" ? "/dashboard" : `/${activeSection}`;
    if (window.location.pathname === "/" || window.location.hash) {
      window.history.replaceState({ section: activeSection }, "", currentRoute);
    } else {
      window.history.replaceState(
        { ...window.history.state, section: activeSection },
        "",
      );
    }

    function handlePopState(event) {
      let section = dashboardSectionKeys.includes(event.state?.section)
        ? event.state.section
        : getSavedDashboardSection();
      if (
        !isAdminUser &&
        ["user-management", "regular-options"].includes(section)
      ) {
        section = "overview";
      }
      setActiveSection(section);
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [activeSection, isAdminUser]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem("pharma-dashboard-section", activeSection);
    } catch {
      // Keep navigation usable when browser storage is unavailable.
    }
  }, [activeSection]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        "pharma-selected-stock-card",
        JSON.stringify(selectedStockCard),
      );
      window.sessionStorage.setItem(
        "pharma-stock-card-return-section",
        stockCardReturnSection,
      );
      window.sessionStorage.setItem("pharma-stock-month", stockMonth);
    } catch {
      // Keep the stock-card view usable when browser storage is unavailable.
    }
  }, [selectedStockCard, stockCardReturnSection, stockMonth]);

  return (
    <main
      className={`dashboard-shell ${sidebarOpen ? "sidebar-open" : "sidebar-closed"}`}
    >
      {sidebarOpen && (
        <button
          className="sidebar-backdrop"
          type="button"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        className={`dashboard-sidebar ${sidebarOpen ? "is-open" : ""}`}
        id="admin-sidebar"
        aria-label="Workspace sidebar"
        onMouseEnter={handleSidebarPointerActivity}
        onMouseMove={handleSidebarPointerActivity}
        onMouseLeave={scheduleSidebarAutoCollapse}
      >
        <div className="sidebar-brand-row">
          <div className="brand dashboard-brand">
            <img
              className="dashboard-brand-logo"
              src="/jvgh-pharmacy-icon.jpg"
              alt=""
            />
            <span>
              JVGH <strong>PHARMACY</strong>
            </span>
          </div>
          <button
            className="sidebar-mobile-close"
            type="button"
            aria-label="Close navigation"
            onClick={() => setSidebarOpen(false)}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="m5 5 10 10M15 5 5 15" />
            </svg>
          </button>
        </div>
        <p className="sidebar-caption">WORKSPACE</p>
        <nav
          className="sidebar-nav"
          aria-label={isAdminUser ? "Admin navigation" : "Pharmacist navigation"}
        >
          <button
            className={`sidebar-link ${activeSection === "overview" ? "active" : ""}`}
            title="Overview"
            type="button"
            onClick={() => navigateToSection("overview")}
          >
            <SidebarIcon name="overview" />
            <span className="sidebar-label">Overview</span>
          </button>
          <p className="sidebar-caption sidebar-section-caption">E-STOCK</p>
          <button
            className={`sidebar-link ${activeSection === "regular" ? "active" : ""}`}
            title="Regular"
            type="button"
            onClick={() => navigateToSection("regular")}
          >
            <SidebarIcon name="estock" />
            <span className="sidebar-label">Regular</span>
          </button>
          <button
            className={`sidebar-link ${activeSection === "donation" ? "active" : ""}`}
            title="Donation"
            type="button"
            onClick={() => navigateToSection("donation")}
          >
            <SidebarIcon name="estock" />
            <span className="sidebar-label">Donation</span>
          </button>
          <button
            className={`sidebar-link ${activeSection === "mhmap" ? "active" : ""}`}
            title="MHMAP"
            type="button"
            onClick={() => navigateToSection("mhmap")}
          >
            <SidebarIcon name="estock" />
            <span className="sidebar-label">MHMAP</span>
          </button>
          <button
            className={`sidebar-link ${activeSection === "stock-movements" ? "active" : ""}`}
            title="Stock Movements"
            type="button"
            onClick={() => navigateToSection("stock-movements")}
          >
            <SidebarIcon name="movement" />
            <span className="sidebar-label">Stock Movements</span>
          </button>
          <p className="sidebar-caption sidebar-section-caption">REPORTS</p>
          <button
            className={`sidebar-link ${activeSection === "monthly-consumption" ? "active" : ""}`}
            title="Monthly Consumption"
            type="button"
            onClick={() => navigateToSection("monthly-consumption")}
          >
            <SidebarIcon name="monthly" />
            <span className="sidebar-label">Monthly Consumption</span>
          </button>
          <button
            className={`sidebar-link ${activeSection === "inventory" ? "active" : ""}`}
            title="Inventory"
            type="button"
            onClick={() => navigateToSection("inventory")}
          >
            <SidebarIcon name="inventory" />
            <span className="sidebar-label">Inventory</span>
          </button>
          <button
            className={`sidebar-link ${activeSection === "rpci-regular" ? "active" : ""}`}
            title="RPCI Regular"
            type="button"
            onClick={() => navigateToSection("rpci-regular")}
          >
            <SidebarIcon name="rpci" />
            <span className="sidebar-label">RPCI Regular</span>
          </button>
          <button
            className={`sidebar-link ${activeSection === "rpci-donation" ? "active" : ""}`}
            title="RPCI Donation"
            type="button"
            onClick={() => navigateToSection("rpci-donation")}
          >
            <SidebarIcon name="rpci" />
            <span className="sidebar-label">RPCI Donation</span>
          </button>
          <p className="sidebar-caption sidebar-section-caption">SETTINGS</p>
          <button
            className={`sidebar-link ${activeSection === "account-settings" ? "active" : ""}`}
            title="Account Settings"
            type="button"
            onClick={() => navigateToSection("account-settings")}
          >
            <SidebarIcon name="options" />
            <span className="sidebar-label">Account Settings</span>
          </button>
          {isAdminUser && (
            <>
              <button
                className={`sidebar-link ${activeSection === "user-management" ? "active" : ""}`}
                title="User Management"
                type="button"
                onClick={() => navigateToSection("user-management")}
              >
                <SidebarIcon name="users" />
                <span className="sidebar-label">User Management</span>
              </button>
              <button
                className={`sidebar-link ${activeSection === "regular-options" ? "active" : ""}`}
                title="Dropdown Settings"
                type="button"
                onClick={() => navigateToSection("regular-options")}
              >
                <SidebarIcon name="options" />
                <span className="sidebar-label">Dropdown Settings</span>
              </button>
            </>
          )}
          <button
            className={`sidebar-link ${activeSection === "help-center" ? "active" : ""}`}
            title="Help Center"
            type="button"
            onClick={() => navigateToSection("help-center")}
          >
            <SidebarIcon name="help" />
            <span className="sidebar-label">Help Center</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-user-mark">
            {user.fullName?.charAt(0)?.toUpperCase() || "A"}
          </div>
          <div className="sidebar-user-info">
            <strong>{user.fullName}</strong>
            <span>{accountRoleTitle}</span>
          </div>
        </div>
      </aside>

      <section
        className={`dashboard-main ${activeSection === "overview" ? "dashboard-main-overview" : ""} ${["regular", "donation", "mhmap", "monthly-consumption", "inventory"].includes(activeSection) ? "dashboard-main-inventory" : ""}`}
        id="overview"
      >
        <header className="dashboard-header dashboard-header--actions-only">
          <div className="dashboard-header-actions">
            <time className="dashboard-live-clock">{liveClockLabel}</time>
            <span className={`sample-indicator database-status-${databaseStatus}`} role="status">
              <i /> {databaseStatus === "connected"
                ? "Connected to live database"
                : databaseStatus === "reconnecting"
                  ? "Reconnecting"
                : databaseStatus === "checking"
                  ? "Checking database"
                  : "Database unavailable"}
            </span>
            <button
              className="text-button"
              type="button"
              onClick={onLogout}
              disabled={submitting}
            >
              {submitting ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </header>

        {activeSection === "overview" && (
          <>
            <div className="dashboard-welcome">
              <div>
                <h2>Good day, {user.fullName?.split(" ")[0] || "Admin"}</h2>
                <p>Here’s what’s happening with your pharmacy today.</p>
              </div>
              <span className="dashboard-date">
                JVGH PHARMACY · {isAdminUser ? "ADMIN" : "PHARMACIST"}
              </span>
            </div>

            <section
              className="metric-grid"
              aria-label="Sample inventory summary"
            >
              <article className="metric-card metric-card-total">
                <div className="metric-label">
                  TOTAL MEDICINES <span className="metric-icon green">▤</span>
                </div>
                <strong>{totalMedicineCount.toLocaleString("en-US")}</strong>
                <p>Across Regular, Donation, and MHMAP</p>
              </article>
              <button
                className="metric-card metric-card-button metric-card-low-stock"
                type="button"
                aria-expanded={showLowStock}
                aria-controls="low-stock-details"
                onClick={() => setShowLowStock((visible) => !visible)}
              >
                <div className="metric-label">
                  LOW STOCK ITEMS <span className="metric-icon amber">!</span>
                </div>
                <strong>
                  {lowStockItems.length.toLocaleString("en-US", {
                    minimumIntegerDigits: 2,
                  })}
                </strong>
                <p>
                  <span className="metric-warning">
                    1–99 units · {showLowStock ? "Hide items" : "View items"}
                  </span>
                </p>
              </button>
              <button
                className="metric-card metric-card-button metric-card-expiring"
                type="button"
                aria-expanded={showExpiringSoon}
                aria-controls="expiring-soon-details"
                onClick={() => setShowExpiringSoon((visible) => !visible)}
              >
                <div className="metric-label">
                  EXPIRING SOON <span className="metric-icon blue">◷</span>
                </div>
                <strong>
                  {expiringSoonItems.length.toLocaleString("en-US", {
                    minimumIntegerDigits: 2,
                  })}
                </strong>
                <p>
                  Lots within the next 90 days ·{" "}
                  {showExpiringSoon ? "Hide items" : "View items"}
                </p>
              </button>
              <article className="metric-card metric-card-movements">
                <div className="metric-label">
                  MOVEMENT RECORDS <span className="metric-icon violet">↗</span>
                </div>
                <strong>
                  {currentMonthMovements.length.toLocaleString("en-US")}
                </strong>
                <p>Transactions in {stockMonthLabel}</p>
              </article>
            </section>

            {showLowStock && (
              <section
                className="dashboard-card expiring-soon-panel"
                id="low-stock-details"
                aria-label="Items with low stock"
              >
                <div className="card-heading">
                  <div>
                    <h2>Low Stock Items</h2>
                    <p>
                      In-stock items with fewer than 100 units, lowest balance
                      first
                    </p>
                  </div>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => setShowLowStock(false)}
                  >
                    Close
                  </button>
                </div>
                {lowStockItems.length ? (
                  <div className="low-stock-list">
                    {lowStockItems.map((item) => (
                      <div className="low-stock-row" key={item.id}>
                        <span className="expiring-section">{item.section}</span>
                        <strong>{item.itemName}</strong>
                        <span>Lot: {item.lot}</span>
                        <span className="low-stock-balance">
                          {item.balance.toLocaleString("en-US")} units
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="expiring-soon-empty">
                    No in-stock items are below 100 units.
                  </p>
                )}
              </section>
            )}

            {showExpiringSoon && (
              <section
                className="dashboard-card expiring-soon-panel"
                id="expiring-soon-details"
                aria-label="Items expiring within 90 days"
              >
                <div className="card-heading">
                  <div>
                    <h2>Items Expiring Within 90 Days</h2>
                    <p>In-stock lots, earliest expiry first</p>
                  </div>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => setShowExpiringSoon(false)}
                  >
                    Close
                  </button>
                </div>
                {expiringSoonItems.length ? (
                  <div className="expiring-soon-list">
                    {expiringSoonItems.map((item) => (
                      <div className="expiring-soon-row" key={item.id}>
                        <span className="expiring-section">{item.section}</span>
                        <strong>{item.itemName}</strong>
                        <span>Lot: {item.lot}</span>
                        <span>
                          Balance: {item.balance.toLocaleString("en-US")}
                        </span>
                        <time>{item.expiry.toLocaleDateString("en-US")}</time>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="expiring-soon-empty">
                    No in-stock items expire within the next 90 days.
                  </p>
                )}
              </section>
            )}

            <div className="dashboard-content-grid">
              <section className="dashboard-card movement-card" id="reports">
                <div className="card-heading">
                  <div>
                    <h2>Stock Movements</h2>
                    <span className="movement-card-period">Daily quantities for {stockMonthLabel}</span>
                    <p>Daily quantities · last 7 days of {stockMonthLabel}</p>
                  </div>
                  <div className="overview-chart-actions">
                    <MonthYearPicker value={stockMonth} onChange={setStockMonth} />
                    <button
                      className="overview-chart-print"
                      type="button"
                      onClick={() => window.print()}
                    >
                      Print graph
                    </button>
                  </div>
                </div>
                <div className="chart-total">
                  <strong>{chartMovementTotal.toLocaleString("en-US")}</strong>
                  <span>units moved</span>
                </div>
                <div
                  className="chart-movement-totals"
                  aria-label={`${stockMonthLabel}: Stock In ${chartStockInTotal} units, Stock Out ${chartStockOutTotal} units`}
                >
                  <span>
                    <i className="legend-in" />
                    Stock In{" "}
                    <strong>{chartStockInTotal.toLocaleString("en-US")}</strong>
                  </span>
                  <span>
                    <i className="legend-out" />
                    Stock Out{" "}
                    <strong>
                      {chartStockOutTotal.toLocaleString("en-US")}
                    </strong>
                  </span>
                </div>
                <svg
                  className="movement-chart"
                  viewBox="0 0 760 270"
                  role="img"
                  aria-label={`Stock In and Stock Out quantities by day for ${stockMonthLabel}`}
                >
                  {[0, 1, 2, 3, 4, 5].map((tick) => {
                    const y = 18 + tick * 40;
                    const value = (chartAxisMax * (5 - tick)) / 5;
                    return (
                      <g key={tick}>
                        <line
                          x1="58"
                          x2="748"
                          y1={y}
                          y2={y}
                          stroke="#e4e9e7"
                          strokeWidth="1"
                        />
                        <text
                          x="48"
                          y={y + 4}
                          textAnchor="end"
                          fill="#738078"
                          fontSize="12"
                        >
                          {value.toLocaleString("en-US", { maximumFractionDigits: 1 })}
                        </text>
                      </g>
                    );
                  })}
                  {chartDays.map((day, index) => {
                    const receivedHeight = day.received
                      ? Math.max(2, (day.received / chartAxisMax) * 200)
                      : 0;
                    const issuedHeight = day.issued
                      ? Math.max(2, (day.issued / chartAxisMax) * 200)
                      : 0;
                    const centerX =
                      58 + ((index + 0.5) * 690) / chartDays.length;
                    return (
                      <g key={`${day.d}-${index}`}>
                        <title>{`${stockMonthLabel} ${day.d}: Stock In ${day.received}, Stock Out ${day.issued}`}</title>
                        <rect
                          x={centerX - 6}
                          y={218 - receivedHeight}
                          width="5"
                          height={receivedHeight}
                          rx="1"
                          fill="#4298ae"
                        />
                        <rect
                          x={centerX + 1}
                          y={218 - issuedHeight}
                          width="5"
                          height={issuedHeight}
                          rx="1"
                          fill="#8fc5a0"
                        />
                        <text
                          x={centerX}
                          y="247"
                          textAnchor="middle"
                          fill="#738078"
                          fontSize="8"
                        >
                          {day.d}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                <div className="chart-legend">
                  <span>
                    <i className="legend-in" />
                    Stock In
                  </span>
                  <span>
                    <i className="legend-out" />
                    Stock Out
                  </span>
                </div>
              </section>

              <section className="dashboard-card activity-card" id="activity">
                <div className="card-heading">
                  <div>
                    <h2>Recent Activity</h2>
                    <p>Latest 8 transactions · {stockMonthLabel}</p>
                  </div>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => navigateToSection("stock-movements")}
                  >
                    View all <span>→</span>
                  </button>
                </div>
                <div className="activity-list">
                  {latestMovements.map((movement) => {
                    const item = {
                      action: movement.type === "in" ? "Stock In" : "Stock Out",
                      detail: `${movement.section === "regular" ? "Regular Stock" : movement.section === "donation" ? "Donation" : "MHMAP"} · ${movement.itemName} · ${Number(movement.quantity) || 0} units · ${movement.party || "No supplier / office"}`,
                      time: formatRecentActivityTime(
                        movement.createdAt,
                        movement.date,
                        clockNow,
                      ),
                      mark: movement.type === "in" ? "+" : "−",
                    };
                    return (
                      <article className="activity-row" key={movement.id}>
                        <span
                          className={`activity-mark ${item.mark === "!" ? "activity-alert" : ""}`}
                        >
                          {item.mark}
                        </span>
                        <div className="activity-copy">
                          <strong>{item.action}</strong>
                          <span>{item.detail}</span>
                        </div>
                        <time>{item.time}</time>
                      </article>
                    );
                  })}
                  {!latestMovements.length && (
                    <p className="activity-empty">
                      No stock movements recorded in {stockMonthLabel}.
                    </p>
                  )}
                </div>
              </section>

              <section className="dashboard-card yearly-movement-card" id="yearly-movements">
                <div className="card-heading">
                  <div>
                    <h2>Yearly Units Moved</h2>
                    <p>Annual Stock In and Stock Out totals · 2026–{yearlyMovementEndYear}</p>
                  </div>
                </div>
                <div className="yearly-movement-totals">
                  <span className="yearly-movement-total">
                    <i /> Units Moved Total <strong>{yearlyUnitsMovedTotal.toLocaleString("en-US")}</strong>
                  </span>
                </div>
                <svg
                  className="yearly-movement-chart"
                  viewBox="0 0 760 270"
                  role="img"
                  aria-label={`Annual Stock In and Stock Out totals from 2026 to ${yearlyMovementEndYear}`}
                >
                  {[0, 1, 2, 3, 4, 5].map((tick) => {
                    const y = 18 + tick * 40;
                    const value = (yearlyMovementScale * (5 - tick)) / 5;
                    return (
                      <g key={tick}>
                        <line x1="58" x2="748" y1={y} y2={y} stroke="#e4e9e7" strokeWidth="1" />
                        <text x="48" y={y + 4} textAnchor="end" fill="#738078" fontSize="12">
                          {Math.round(value).toLocaleString("en-US")}
                        </text>
                      </g>
                    );
                  })}
                  <polyline
                    points={yearlyMovementChartData.map((row, index) => `${yearlyMovementX(index)},${yearlyMovementY(row.unitsMoved)}`).join(" ")}
                    fill="none"
                    stroke="#198450"
                    strokeWidth="3"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {yearlyMovementChartData.map((row, index) => {
                    const x = yearlyMovementX(index);
                    const y = yearlyMovementY(row.unitsMoved);
                    return (
                      <g key={row.year}>
                        <title>{`${row.year}: ${row.unitsMoved.toLocaleString("en-US")} units moved total`}</title>
                        <circle cx={x} cy={y} r="4" fill="#198450" />
                        <text x={x} y="247" textAnchor="middle" fill="#738078" fontSize="11">{row.year}</text>
                      </g>
                    );
                  })}
                </svg>
                <div className="yearly-movement-legend">
                  <span className="yearly-movement-total"><i />Units Moved Total</span>
                </div>
              </section>

              {isAdminUser && <section className="dashboard-card team-card" id="team">
                <div className="card-heading">
                  <div>
                    <h2>Team Access</h2>
                    <p>Manage staff accounts and their assigned access.</p>
                  </div>
                  <span className="team-icon">♙</span>
                </div>
                <div className="team-total">
                  <strong>{teamUsers === null ? "—" : activeTeamUsers.length.toString().padStart(2, "0")}</strong>
                  <span>active staff accounts</span>
                </div>
                <div className="team-roles">
                  <span>
                    Admin <b>{teamUsers === null ? "—" : adminCount}</b>
                  </span>
                  <span>
                    Pharmacist <b>{teamUsers === null ? "—" : pharmacistCount}</b>
                  </span>
                </div>
                <button className="team-link" type="button" onClick={() => navigateToSection("user-management")}>
                  Manage Team Access <span>→</span>
                </button>
              </section>}
            </div>
            <footer className="dashboard-footer">Dashboard inventory and activity figures are loaded from the database.</footer>
          </>
        )}

        {(activeSection === "regular" ||
          (activeSection === "stock-cards" &&
            stockCardReturnSection === "regular")) && (
          <div
            style={
              activeSection === "stock-cards" ? { display: "none" } : undefined
            }
          >
            <RegularInventory
              key={stockMonth}
              csrfToken={csrfToken}
              preparedBy={preparedByName}
              preparedByPosition={preparedByPosition}
              stockMonth={stockMonth}
              onStockMonthChange={setStockMonth}
              onOpenStockCard={openStockCard}
              registerStockCardReturnUpdater={registerStockCardReturnUpdater}
            />
          </div>
        )}

        {activeSection === "stock-cards" && selectedStockCard && (
          <StockCardView
            key={`${stockCardReturnSection}-${selectedStockCard.no}-${stockMonth}`}
            csrfToken={csrfToken}
            item={selectedStockCard}
            preparedBy={preparedByName}
            preparedByPosition={preparedByPosition}
            stockMonth={stockMonth}
            returnSection={stockCardReturnSection}
            registerStockCardActions={registerStockCardActions}
            backLabel={`Back to ${stockCardReturnSection === "mhmap" ? "MHMAP" : stockCardReturnSection === "donation" ? "Donation" : "Regular"} inventory`}
            onBack={(updatedItem) => {
              stockCardReturnUpdater.current?.(updatedItem);
              stockCardActions.current = null;
              navigateImmediately(stockCardReturnSection);
            }}
          />
        )}

        {activeSection === "regular-options" && <RegularDropdownOptions />}

        {(activeSection === "donation" ||
          (activeSection === "stock-cards" &&
            stockCardReturnSection === "donation")) && (
          <div
            style={
              activeSection === "stock-cards" ? { display: "none" } : undefined
            }
          >
            <DonationInventory
              key={`${stockMonth}-donation`}
              csrfToken={csrfToken}
              preparedBy={preparedByName}
              preparedByPosition={preparedByPosition}
              stockMonth={stockMonth}
              onStockMonthChange={setStockMonth}
              monthLabel={stockMonthLabel}
              onOpenStockCard={openStockCard}
              registerStockCardReturnUpdater={registerStockCardReturnUpdater}
            />
          </div>
        )}

        {(activeSection === "mhmap" ||
          (activeSection === "stock-cards" &&
            stockCardReturnSection === "mhmap")) && (
          <div
            style={
              activeSection === "stock-cards" ? { display: "none" } : undefined
            }
          >
            <DonationInventory
              key={`${stockMonth}-mhmap`}
              inventoryType="mhmap"
              csrfToken={csrfToken}
              preparedBy={preparedByName}
              preparedByPosition={preparedByPosition}
              stockMonth={stockMonth}
              onStockMonthChange={setStockMonth}
              monthLabel={stockMonthLabel}
              onOpenStockCard={openStockCard}
              registerStockCardReturnUpdater={registerStockCardReturnUpdater}
            />
          </div>
        )}

        {activeSection === "user-management" && (
          <UserManagement csrfToken={csrfToken} onUserUpdated={onUserUpdated} />
        )}

        {activeSection === "account-settings" && (
          <AccountSettings
            user={user}
            csrfToken={csrfToken}
            onUserUpdated={onUserUpdated}
          />
        )}

        {activeSection === "stock-movements" && (
          <StockMovements
            key={stockMonth}
            csrfToken={csrfToken}
            stockMonth={stockMonth}
            onStockMonthChange={setStockMonth}
          />
        )}

        {activeSection === "help-center" && (
          <HelpCenter onNavigate={navigateToSection} />
        )}

        {activeSection === "monthly-consumption" && (
          <MonthlyConsumption
            key={stockMonth}
            csrfToken={csrfToken}
            preparedBy={preparedByName}
            preparedByPosition={preparedByPosition}
            stockMonth={stockMonth}
            onStockMonthChange={setStockMonth}
          />
        )}

        {activeSection === "inventory" && (
          <InventoryReport
            key={stockMonth}
            csrfToken={csrfToken}
            preparedBy={preparedByName}
            preparedByPosition={preparedByPosition}
            stockMonth={stockMonth}
            onStockMonthChange={setStockMonth}
            databaseLoaded={overviewLoadedMonth === stockMonth}
            regularRows={overviewRegularRows}
            donationRows={overviewDonationRows}
            mhmapRows={overviewMhmapRows}
          />
        )}

        {activeSection === "rpci-regular" && (
          <RPCIReport
            key={`regular-${stockMonth}`}
            csrfToken={csrfToken}
            preparedBy={preparedByName}
            preparedByPosition={preparedByPosition}
            reportType="regular"
            stockMonth={stockMonth}
            onStockMonthChange={setStockMonth}
            databaseLoaded={overviewLoadedMonth === stockMonth}
            rows={overviewRegularRows}
            mhmapRows={overviewMhmapRows}
          />
        )}

        {activeSection === "rpci-donation" && (
          <RPCIReport
            key={`donation-${stockMonth}`}
            csrfToken={csrfToken}
            preparedBy={preparedByName}
            preparedByPosition={preparedByPosition}
            reportType="donation"
            stockMonth={stockMonth}
            onStockMonthChange={setStockMonth}
            databaseLoaded={overviewLoadedMonth === stockMonth}
            rows={overviewDonationRows}
            mhmapRows={overviewMhmapRows}
          />
        )}
        {showStockCardSavePrompt && (
          <div className="stock-card-save-backdrop">
            <section
              className="stock-card-save-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="stock-card-save-title"
            >
              <span className="ledger-kicker">STOCK CARD</span>
              <h2 id="stock-card-save-title">Save changes?</h2>
              <p>
                You have made changes to the Stock Card. Do you want to save
                these changes?
              </p>
              <div className="stock-card-save-actions">
                <button
                  type="button"
                  onClick={() => answerStockCardSavePrompt(false)}
                >
                  No, discard
                </button>
                <button
                  type="button"
                  onClick={() => answerStockCardSavePrompt(true)}
                >
                  Yes, save changes
                </button>
              </div>
            </section>
          </div>
        )}
      </section>
    </main>
  );
}
