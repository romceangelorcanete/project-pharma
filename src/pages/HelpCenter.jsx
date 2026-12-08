import { useMemo, useState } from "react";
import "./HelpCenter.css";

const guides = [
  {
    title: "Add an item to Regular inventory",
    group: "Inventory",
    keywords: "add item regular gamot lot expiry beginning balance",
    steps: [
      "Open Regular from the E-STOCK menu.",
      "Click Add item.",
      "In Medicine Name, enter the item's name.",
      "Select the Unit of Measure.",
      "Enter the Unit Price and DPRI Price.",
      "Select the Category. Choose an Other Category when needed.",
      "Enter the Beginning Balance.",
      "Enter the first Lot Number and its matching Expiry Date. Add another lot and expiry date when needed, keeping each pair in the same order.",
      "If you are recording a delivery, enter its Delivery Date, Quantity Delivered, and Supplier.",
      "Click Save item to database.",
    ],
    links: [{ label: "Regular", section: "regular" }],
  },
  {
    title: "Add an item to Donation inventory",
    group: "Inventory",
    keywords: "add item donation gamot lot expiry beginning balance",
    steps: [
      "Open Donation from the E-STOCK menu.",
      "Click Add item.",
      "In Medicine Name, enter the item's name.",
      "Select the Unit of Measure, then enter the Unit Price and DPRI Price.",
      "Select the Category and an Other Category when needed.",
      "Enter the Beginning Balance.",
      "Enter the first Lot Number and its matching Expiry Date. Add another lot and expiry date when needed, keeping each pair in the same order.",
      "If you are recording a delivery, enter its Delivery Date, Quantity Delivered, and Supplier.",
      "Click Save item to database.",
      "Use Stock Movements to record later stock receipts or issues.",
    ],
    links: [{ label: "Donation", section: "donation" }],
  },
  {
    title: "Add an item to MHMAP inventory",
    group: "Inventory",
    keywords: "add item mhmap gamot lot expiry beginning balance",
    steps: [
      "Open MHMAP from the E-STOCK menu.",
      "Click Add item.",
      "In Medicine Name, enter the item's name.",
      "Select the Unit of Measure, then enter the Unit Price and DPRI Price.",
      "Select the Category and an Other Category when needed.",
      "Enter the Beginning Balance.",
      "Enter the first Lot Number and its matching Expiry Date. Add another lot and expiry date when needed, keeping each pair in the same order.",
      "If you are recording a delivery, enter its Delivery Date, Quantity Delivered, and Supplier.",
      "Click Save item to database.",
      "Use Stock Movements to record later stock receipts or issues.",
    ],
    links: [{ label: "MHMAP", section: "mhmap" }],
  },
  {
    title: "Record Stock In or Stock Out",
    group: "Stock Movements",
    keywords: "delivery receive supplier stock in issue dispense stock out movement reference",
    steps: [
      "Open Stock Movements from the sidebar.",
      "In Inventory Section, choose Regular Stocks, Donation, or MHMAP.",
      "In Movement Type, choose Stock In for received stock or Stock Out for issued stock.",
      "In Item, select the medicine or item.",
      "Choose the transaction Date.",
      "Enter the Quantity. For Stock Out, make sure the selected lot has enough balance.",
      "Enter the Supplier / Source. For Stock Out, enter the receiving office or destination.",
      "Enter the Reference, such as a receipt number, when available.",
      "Add Remarks if needed.",
      "Click Save Movement, then check Transaction History and the item balance.",
      "To correct a saved mistake, use Void movement in Transaction History. Do not add an opposite movement to hide the error.",
    ],
    links: [{ label: "Open Stock Movements", section: "stock-movements" }],
  },
  {
    title: "Edit an item or a lot/expiry pair",
    group: "Inventory",
    keywords: "edit update remove delete lot expiry date pair save changes",
    steps: [
      "Open Regular, Donation, or MHMAP and find the item in the inventory table.",
      "Click the item name to open the Edit item form.",
      "Update Medicine Name, Unit of Measure, prices, or category as needed.",
      "In Lot Numbers, edit a lot number or click Remove beside the lot you want to remove.",
      "In Expiry Dates, edit the matching expiry date or click Remove beside that date. Lot numbers and expiry dates are paired by their order in the lists.",
      "Review Beginning Balance and delivery details. Do not change these to hide a transaction.",
      "Review Ending Balance and consumption values, then click Save changes.",
      "A lot can be removed only when it has no active movements and no nonzero saved balance. Lots with movement history or a balance are protected; correct the history or keep the lot active.",
      "Use Delete item only when you intend to delete the entire item. Review the confirmation before continuing.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Donation", section: "donation" }, { label: "MHMAP", section: "mhmap" }],
  },
  {
    title: "Update daily consumption on the Stock Card",
    group: "Stock Card",
    keywords: "daily consumption issue dispense stock card balance monthly weekly",
    steps: [
      "Open Regular, Donation, or MHMAP and click the item name.",
      "In the edit form, find Daily Consumption · days 1–31.",
      "Enter the quantity used on the correct day. Leave days with no consumption blank or at zero.",
      "Check the Weekly Consumption totals for the correct date ranges.",
      "Check the Monthly Consumption total against the daily entries.",
      "Click Save changes and wait for the save result.",
      "Open Stock Cards and compare the recorded issues with the daily consumption entries.",
      "Ending Balance is calculated from Beginning Balance, Stock In, and Stock Out. Review the Stock Card to inspect each transaction.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Donation", section: "donation" }, { label: "MHMAP", section: "mhmap" }],
  },
  {
    title: "Review monthly Beginning and Ending Balances",
    group: "Balances",
    keywords: "beginning ending balance carry forward month previous month stock",
    steps: [
      "Open the inventory section and select the month you want to review.",
      "Find the item's Beginning Balance for that month.",
      "Check that it matches the previous month's Ending Balance for the same item and lot.",
      "Review Stock In receipts and Stock Out issues recorded during the month.",
      "Check the daily and monthly consumption entries, if used by your workflow.",
      "Compare the calculated Ending Balance with the Stock Card balance.",
      "If the amounts do not match, review the previous month's closing balance and the movements before making an edit.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Stock Movements", section: "stock-movements" }],
  },
  {
    title: "View reports and export to Excel",
    group: "Reports & Export",
    keywords: "export excel download inventory report monthly consumption rpci print",
    steps: [
      "Open Inventory, Monthly Consumption, or the report you need from Reports.",
      "Select the correct month and year.",
      "Wait until the live database rows finish loading.",
      "Use Search Items or the available filters to find the records you need.",
      "Click Export Excel.",
      "Open the downloaded workbook and check the item rows, lot/expiry pairs, balances, and consumption totals.",
      "For a physical count form, open RPCI Regular or RPCI Donation.",
      "Select the reporting month and click Print.",
    ],
    links: [{ label: "Monthly Consumption", section: "monthly-consumption" }, { label: "Inventory Report", section: "inventory" }, { label: "RPCI Regular", section: "rpci-regular" }, { label: "RPCI Donation", section: "rpci-donation" }],
  },
  {
    title: "Review the Stock Card and saved changes",
    group: "Stock Card",
    keywords: "stock card receipt issuance reference supplier save changes history",
    steps: [
      "Open the item's edit form from Regular, Donation, or MHMAP.",
      "Click Stock Cards to open the item's Stock Card.",
      "Check the Beginning Balance row and its date.",
      "Review each receipt: date, Reference, Receipt quantity, Supplier, and running Balance.",
      "Review each issuance: date, Reference, Issuance quantity, Office, and running Balance.",
      "Make sure the running balance changes by the receipt or issuance quantity on each row.",
      "After editing, click Save changes and wait for the confirmation or error before leaving the page.",
      "If a validation error appears, correct the date, quantity, or balance it identifies. The form stays open so you can keep your changes.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Stock Movements", section: "stock-movements" }],
  },
];

export default function HelpCenter({ onNavigate }) {
  const [search, setSearch] = useState("");
  const [activeGroup, setActiveGroup] = useState("All guides");
  const [openGuide, setOpenGuide] = useState(null);
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const categories = ["All guides", ...new Set(guides.map((guide) => guide.group))];
  const visibleGuides = useMemo(
    () => guides.filter((guide) =>
      (activeGroup === "All guides" || guide.group === activeGroup) &&
      `${guide.title} ${guide.group} ${guide.keywords} ${guide.steps.join(" ")}`
        .toLocaleLowerCase()
        .includes(normalizedSearch),
    ),
    [activeGroup, normalizedSearch],
  );

  return (
    <div className="section-page-content help-center-page">
      <header className="help-center-hero">
        <div className="help-center-intro">
          <span className="help-center-eyebrow">JVGH PHARMACY / SUPPORT</span>
          <h2>Help Center</h2>
          <p>Step-by-step guides for inventory, stock movements, Stock Cards, and reports.</p>
        </div>
        <div className="help-search-wrap">
          <label className="help-search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.6" /><path d="m16 16 4.3 4.3" /></svg>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search: add item, lot, stock in, export..."
              aria-label="Search help guides"
            />
          </label>
          <span className="help-guide-count">{visibleGuides.length} guides</span>
        </div>
      </header>

      <section className="help-quick-links" aria-label="Quick links">
        <button type="button" onClick={() => onNavigate("regular")}>
          <span className="help-quick-icon">+</span><span><strong>Add an item</strong><small>Regular, Donation, or MHMAP</small></span>
          <span className="help-quick-arrow" aria-hidden="true">&gt;</span>
        </button>
        <button type="button" onClick={() => onNavigate("stock-movements")}>
          <span className="help-quick-icon help-quick-icon-letters">IN/OUT</span><span><strong>Record a movement</strong><small>Stock In and Stock Out</small></span>
          <span className="help-quick-arrow" aria-hidden="true">&gt;</span>
        </button>
        <button type="button" onClick={() => onNavigate("inventory")}>
          <span className="help-quick-icon">R</span><span><strong>View reports</strong><small>Inventory and consumption</small></span>
          <span className="help-quick-arrow" aria-hidden="true">&gt;</span>
        </button>
      </section>

      <nav className="help-category-filter" aria-label="Filter guides by category">
        {categories.map((category) => (
          <button
            type="button"
            key={category}
            className={activeGroup === category ? "active" : ""}
            aria-pressed={activeGroup === category}
            onClick={() => { setActiveGroup(category); setOpenGuide(null); }}
          >
            {category}
          </button>
        ))}
      </nav>

      <div className="help-results-heading">
        <div><span className="help-center-eyebrow">STEP-BY-STEP</span><h3>Guides</h3></div>
        <span>{visibleGuides.length} results</span>
      </div>

      <div className="help-guide-list">
        {visibleGuides.map((guide, index) => {
          const isOpen = openGuide === guide.title;
          const panelId = `help-guide-${index}`;
          return (
            <article className={`help-guide ${isOpen ? "is-open" : ""}`} key={guide.title}>
              <button
                className="help-guide-toggle"
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpenGuide(isOpen ? null : guide.title)}
              >
                <span className="help-guide-number">{String(index + 1).padStart(2, "0")}</span>
                <span className="help-guide-title-block">
                  <span className="help-guide-category">{guide.group}</span>
                  <strong>{guide.title}</strong>
                  <small>{guide.steps.length} steps</small>
                </span>
                <svg className="help-guide-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>
              </button>
                <div className="help-guide-panel" id={panelId} hidden={!isOpen}>
                  <ol>
                    {guide.steps.map((step, stepIndex) => (
                      <li key={step}>
                        <span className="help-step-number">{stepIndex + 1}</span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="help-guide-links">
                    <span>Open:</span>
                    {guide.links.map((link) => (
                      <button type="button" key={`${guide.title}-${link.section}`} onClick={() => onNavigate(link.section)}>
                        {link.label}<span aria-hidden="true">&gt;</span>
                      </button>
                    ))}
                  </div>
                </div>
            </article>
          );
        })}
        {visibleGuides.length === 0 && (
          <p className="help-no-results">No guides matched your search. Try another term such as lot, Stock Card, or Excel.</p>
        )}
      </div>
    </div>
  );
}
