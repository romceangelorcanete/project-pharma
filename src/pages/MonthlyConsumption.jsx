import { useEffect, useMemo, useRef, useState } from "react";
import ExportEstockButton from "../components/ExportEstockButton.jsx";
import { requestJson } from "../services/api.js";
import "./MonthlyConsumption.css";

const monthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const sections = [
  { id: "regular", label: "Regular Stocks", averageMonths: 9 },
  { id: "donation", label: "Donation", averageMonths: 8 },
  { id: "mhmap", label: "MHMAP", averageMonths: 8 },
];

function numericPrice(value) {
  return Number(String(value ?? "").replace(/[^\d.-]/g, "")) || 0;
}

const pesoFormatter = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function MonthlyConsumptionSection({ section, search, year }) {
  const visibleRows = section.rows.filter((item) =>
    item.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <section
      className="monthly-consumption-section"
      aria-label={`${section.label} monthly consumption`}
    >
      <h3>{section.label}</h3>
      <div
        className="monthly-consumption-table-scroll"
        role="region"
        aria-label={`${section.label} monthly consumption table`}
        tabIndex="0"
      >
        <table className="monthly-consumption-table">
          <thead>
            <tr>
              <th className="monthly-consumption-number">#</th>
              <th className="monthly-consumption-item">ITEMS</th>
              {monthNames.map((month) => (
                <th key={month}>{month.slice(0, 3).toUpperCase()}</th>
              ))}
              <th>
                DPRI
                <br />
                HIGHEST
              </th>
              <th>
                TOTAL
                <br />
                PRICE
              </th>
              <th>
                TOTAL
                <br />
                CONSUMPTION
              </th>
              <th>
                AVERAGE MONTHLY
                <br />
                CONSUMPTION
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((item) => {
              const dpri = numericPrice(item.dpri);
              const monthlyValues = item.monthlyByMonth;
              const totalConsumption = monthlyValues.reduce(
                (total, value) => total + value,
                0,
              );
              const averageConsumption = Math.round(
                totalConsumption / section.averageMonths,
              );
              return (
                <tr key={`${item.itemId ?? item.id ?? item.no}-${item.lotId ?? item.name}`}>
                  <td>{item.no}</td>
                  <td className="monthly-consumption-item-name">{item.name}</td>
                  {monthlyValues.map((value, index) => (
                    <td key={monthNames[index]}>{value || ""}</td>
                  ))}
                  <td>{dpri ? pesoFormatter.format(dpri) : ""}</td>
                  <td>{pesoFormatter.format(totalConsumption * dpri)}</td>
                  <td>{totalConsumption}</td>
                  <td>{averageConsumption}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {visibleRows.length === 0 && (
          <p className="monthly-consumption-empty">
            No items match your search.
          </p>
        )}
      </div>
      <footer className="monthly-consumption-footer">
        <span>{section.label}</span>
        <span>
          {visibleRows.length} items · {year}
        </span>
      </footer>
    </section>
  );
}

export default function MonthlyConsumption({
  stockMonth,
  onStockMonthChange,
  preparedBy,
  preparedByPosition,
}) {
  const [search, setSearch] = useState("");
  const [yearPickerOpen, setYearPickerOpen] = useState(false);
  const yearPickerRef = useRef(null);
  const selectedYearRef = useRef(null);
  const [year, monthNumber] = stockMonth.split("-").map(Number);
  const [annualData, setAnnualData] = useState({ year: null, status: "loading", rows: null });
  useEffect(() => {
    let cancelled = false;
    setAnnualData({ year, status: "loading", rows: null });
    const loadAnnualData = async () => {
      const months = Array.from({ length: 12 }, (_, index) =>
        `${year}-${String(index + 1).padStart(2, "0")}`,
      );
      try {
        const sectionResults = await Promise.all(sections.map(async (section) => {
          const results = await Promise.all(months.map(async (period) => {
            const result = await requestJson(
              `/api/inventory/index.php?section=${section.id}&month=${encodeURIComponent(period)}`,
            );
            return Array.isArray(result.rows) ? result.rows : [];
          }));
          return [section.id, results];
        }));
        if (!cancelled) setAnnualData({ year, status: "ready", rows: Object.fromEntries(sectionResults) });
      } catch {
        if (!cancelled) setAnnualData({ year, status: "error", rows: null });
      }
    };
    loadAnnualData();
    return () => { cancelled = true; };
  }, [year]);
  const annualRowsBySection = annualData.year === year ? annualData.rows : null;
  const regularRowsByMonth = annualRowsBySection?.regular || Array.from({ length: 12 }, () => []);
  const donationRowsByMonth = annualRowsBySection?.donation || Array.from({ length: 12 }, () => []);
  const mhmapRowsByMonth = annualRowsBySection?.mhmap || Array.from({ length: 12 }, () => []);
  const sectionRows = useMemo(
    () => ({
      regular: combineYearRows(regularRowsByMonth),
      donation: combineYearRows(donationRowsByMonth),
      mhmap: combineYearRows(mhmapRowsByMonth),
    }),
    [regularRowsByMonth, donationRowsByMonth, mhmapRowsByMonth],
  );
  const regularRows = regularRowsByMonth[monthNumber - 1] || [];
  const donationRows = donationRowsByMonth[monthNumber - 1] || [];
  const mhmapRows = mhmapRowsByMonth[monthNumber - 1] || [];
  const annualStatus = annualData.year === year ? annualData.status : "loading";
  const firstYear = Math.min(2026, year);
  const lastYear = Math.max(2100, year);
  const yearOptions = Array.from(
    { length: lastYear - firstYear + 1 },
    (_, index) => firstYear + index,
  );
  const monthlySections = useMemo(
    () =>
      sections.map((section) => ({
        ...section,
        rows: sectionRows[section.id],
      })),
    [sectionRows],
  );

  function changeYear(nextYear) {
    onStockMonthChange(`${nextYear}-${String(monthNumber).padStart(2, "0")}`);
    setYearPickerOpen(false);
  }

  useEffect(() => {
    if (!yearPickerOpen) return undefined;
    selectedYearRef.current?.scrollIntoView({ block: "nearest" });
    const closeOnOutsideClick = (event) => {
      if (!yearPickerRef.current?.contains(event.target))
        setYearPickerOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setYearPickerOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [yearPickerOpen]);

  return (
    <div className="section-page-content monthly-consumption-page">
      <section
        className="dashboard-card monthly-consumption-card"
        aria-labelledby="monthly-consumption-title"
      >
        <header className="monthly-consumption-heading">
          <div>
            <span className="ledger-kicker">E-STOCK / MONTHLY CONSUMPTION</span>
            <h2 id="monthly-consumption-title">Monthly Consumption</h2>
            <p>Annual consumption summary · {year}</p>
          </div>
          <span className="sample-indicator" role="status">
            <i /> {annualStatus === "ready" ? "Live database" : annualStatus === "error" ? "Database unavailable" : "Loading database"}
          </span>
        </header>

        <div className="monthly-consumption-toolbar">
          <div className="monthly-consumption-actions">
            <div
              className="monthly-consumption-year-control"
              ref={yearPickerRef}
            >
              <button
                className="monthly-consumption-year-trigger"
                type="button"
                aria-haspopup="listbox"
                aria-expanded={yearPickerOpen}
                onClick={() => setYearPickerOpen((open) => !open)}
              >
                {year}
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="m2.5 4.5 3.5 3 3.5-3" />
                </svg>
              </button>
              {yearPickerOpen && (
                <div
                  className="monthly-consumption-year-options"
                  role="listbox"
                  aria-label="Select year"
                >
                  <div className="monthly-consumption-year-options-heading">
                    YEAR
                  </div>
                  {yearOptions.map((option) => (
                    <button
                      key={option}
                      ref={option === year ? selectedYearRef : null}
                      type="button"
                      role="option"
                      aria-selected={option === year}
                      className={option === year ? "selected" : ""}
                      onClick={() => changeYear(option)}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <label className="monthly-consumption-search">
              <SearchIcon />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search Items"
                aria-label="Search Items"
              />
            </label>
            <ExportEstockButton
              activeSheet="monthly"
              stockMonth={stockMonth}
              consumptionYear={year}
              regularRows={regularRows}
              donationRows={donationRows}
              mhmapRows={mhmapRows}
              monthlyConsumptionRows={sectionRows}
              preparedBy={preparedBy}
              preparedByPosition={preparedByPosition}
              disabled={annualStatus !== "ready"}
            />
          </div>
        </div>
        <div className="monthly-consumption-sections" aria-busy={annualStatus === "loading"}>
          {annualStatus === "ready" ? monthlySections.map((section) => (
            <MonthlyConsumptionSection
              key={section.id}
              section={section}
              search={search}
              year={year}
            />
          )) : (
            <p className="monthly-consumption-empty" role="status">
              {annualStatus === "error"
                ? "Could not load the annual inventory data from the database. Refresh and try again."
                : "Loading annual inventory data from the database…"}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

function combineYearRows(rowsByMonth) {
  const itemsById = new Map();
  rowsByMonth.forEach((rows, monthIndex) => {
    rows.forEach((item) => {
      const id = String(item.lotId ?? item.itemId ?? item.no ?? item.id ?? item.name);
      const current = itemsById.get(id) || {
        ...item,
        monthlyByMonth: Array(12).fill(0),
      };
      current.monthlyByMonth[monthIndex] = Number(item.monthly) || 0;
      if (item.dpri) current.dpri = item.dpri;
      itemsById.set(id, current);
    });
  });
  return [...itemsById.values()];
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="8.7" cy="8.7" r="5.7" />
      <path d="m13 13 4 4" />
    </svg>
  );
}
