import { useMemo, useState } from "react";
import "./HelpCenter.css";

const guides = [
  {
    title: "Magdagdag ng item sa Regular, Donation, o MHMAP",
    group: "Inventory",
    keywords: "add item gamot regular donation mhmap lot expiry beginning balance",
    steps: [
      "Piliin ang Regular, Donation, o MHMAP sa E-STOCK sidebar, pagkatapos pindutin ang Add item.",
      "Ilagay ang pangalan at mga pangunahing detalye. Sa Regular, piliin din ang unit at category.",
      "Ilagay ang Beginning Balance. Para sa maraming lot, ang value na ito ay para sa unang lot; gumamit ng Stock Movements para magdagdag sa ibang lot.",
      "Ipares ang bawat Lot Number sa kaparehong Expiry Date sa parehong pagkakasunod. Ang Add lot number at Add expiry date ay nagdadagdag na ngayon ng magkatugmang row.",
      "Iwanang blangko ang deliveries at daily consumption sa bagong item. I-save muna ang item, saka itala ang galaw ng stock.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Donation", section: "donation" }, { label: "MHMAP", section: "mhmap" }],
  },
  {
    title: "Magtala ng Stock In o Stock Out",
    group: "Stock Movements",
    keywords: "delivery receive supplier stock in issue dispense stock out movement reference",
    steps: [
      "Buksan ang Stock Movements.",
      "Piliin ang Inventory Section, Movement Type, Item, at tamang petsa.",
      "Ilagay ang quantity at Supplier / Source. Ilagay ang Reference at Remarks kung mayroon.",
      "Pindutin ang Save Movement. Lalabas ang transaksyon sa history at maa-update ang katumbas na lot balance.",
      "Kung maling galaw ang na-save, gamitin ang Void movement sa history. Huwag magdagdag ng kabaligtarang galaw para lang itago ang error.",
    ],
    links: [{ label: "Buksan ang Stock Movements", section: "stock-movements" }],
  },
  {
    title: "Mag-edit ng item at lot/expiry pair",
    group: "Inventory",
    keywords: "edit update remove delete lot expiry date pair save changes",
    steps: [
      "Pindutin ang pangalan ng item sa inventory table para buksan ang Edit item form.",
      "Baguhin ang impormasyon at pindutin ang Save changes.",
      "Ang Remove sa Lot Numbers o Expiry Dates ay nag-aalis ng buong magkatugmang lot/expiry pair.",
      "Nawawala sa active inventory ang lot na walang aktibong movement at walang nonzero saved balance. Pinoprotektahan ang lot na may galaw o balance; panatilihin iyon at i-edit ang detalye kung kailangan.",
      "Ang Delete item ay para sa buong item. Basahin ang confirmation bago magpatuloy.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Donation", section: "donation" }, { label: "MHMAP", section: "mhmap" }],
  },
  {
    title: "I-update ang daily consumption sa Stock Card",
    group: "Stock Card",
    keywords: "daily consumption issue dispense stock card balance monthly weekly",
    steps: [
      "Sa Regular, Donation, o MHMAP table, pindutin ang pangalan ng item para buksan ang edit form.",
      "Ilagay o itama ang quantity sa tamang araw sa Daily Consumption section. I-check ang Monthly at Weekly Consumption totals.",
      "Pindutin ang Save changes. Kung may Stock Card entries, tiyaking tugma ang mga issue at ang daily totals.",
      "Ang Ending Balance ay kinukuwenta mula sa Beginning Balance, Stock In, at Stock Out. Tingnan din ang Stock Card kung gusto mong suriin ang bawat transaksyon.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Donation", section: "donation" }, { label: "MHMAP", section: "mhmap" }],
  },
  {
    title: "Suriin ang Beginning at Ending Balance kada buwan",
    group: "Balances",
    keywords: "beginning ending balance carry forward month previous month stock",
    steps: [
      "Piliin ang buwan sa inventory table.",
      "Ang Beginning Balance sa susunod na buwan ay dapat tumugma sa nakaraang buwan na ending balance.",
      "I-record ang receipts at issues sa Stock Movements o Stock Card para makuwenta ang Ending Balance.",
      "Kung hindi tugma ang carry-forward balance, tingnan ang naunang buwan at mga movement nito bago mag-edit.",
    ],
    links: [{ label: "Regular", section: "regular" }, { label: "Stock Movements", section: "stock-movements" }],
  },
  {
    title: "Gumamit ng Reports at mag-export sa Excel",
    group: "Reports & Export",
    keywords: "export excel download inventory report monthly consumption rpci print",
    steps: [
      "Buksan ang report na kailangan at piliin ang tamang buwan o taon.",
      "Hintaying matapos ang database loading bago mag-export.",
      "Pindutin ang Export Excel at buksan ang na-download na workbook. Suriin ang item rows, lot/expiry pairs, balances, at consumption.",
      "Para sa physical count form, buksan ang RPCI Regular o RPCI Donation at gamitin ang Print.",
    ],
    links: [{ label: "Monthly Consumption", section: "monthly-consumption" }, { label: "Inventory Report", section: "inventory" }, { label: "RPCI Regular", section: "rpci-regular" }, { label: "RPCI Donation", section: "rpci-donation" }],
  },
  {
    title: "Suriin ang Stock Card at mga saved changes",
    group: "Stock Card",
    keywords: "stock card receipt issuance reference supplier save changes history",
    steps: [
      "Buksan ang item at pindutin ang Stock Cards.",
      "Suriin ang Beginning Balance, receipts, issuances, references, at running balance.",
      "Pagkatapos mag-edit, pindutin ang Save changes at hintaying lumabas ang confirmation o error bago umalis sa page.",
      "Kung may validation error, ayusin ang petsa, quantity, o balance na binanggit. Mananatili ang form para hindi mawala ang pagbabago.",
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
          <p>Mga gabay sa inventory, stock movements, Stock Card, at reports.</p>
        </div>
        <div className="help-search-wrap">
          <label className="help-search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.6" /><path d="m16 16 4.3 4.3" /></svg>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Maghanap: add item, lot, stock in, export..."
              aria-label="Search help guides"
            />
          </label>
          <span className="help-guide-count">{visibleGuides.length} gabay</span>
        </div>
      </header>

      <section className="help-quick-links" aria-label="Quick links">
        <button type="button" onClick={() => onNavigate("regular")}>
          <span className="help-quick-icon">+</span><span><strong>Magdagdag ng item</strong><small>Regular, Donation, o MHMAP</small></span>
          <span className="help-quick-arrow" aria-hidden="true">&gt;</span>
        </button>
        <button type="button" onClick={() => onNavigate("stock-movements")}>
          <span className="help-quick-icon help-quick-icon-letters">IN/OUT</span><span><strong>Magtala ng galaw</strong><small>Stock In at Stock Out</small></span>
          <span className="help-quick-arrow" aria-hidden="true">&gt;</span>
        </button>
        <button type="button" onClick={() => onNavigate("inventory")}>
          <span className="help-quick-icon">R</span><span><strong>Tingnan ang reports</strong><small>Inventory at consumption</small></span>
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
        <div><span className="help-center-eyebrow">STEP-BY-STEP</span><h3>Mga gabay</h3></div>
        <span>{visibleGuides.length} resulta</span>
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
                  <small>{guide.steps.length} hakbang</small>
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
                    <span>Buksan ang:</span>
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
          <p className="help-no-results">Walang gabay na tumugma. Subukan ang ibang salita gaya ng lot, Stock Card, o Excel.</p>
        )}
      </div>
    </div>
  );
}
