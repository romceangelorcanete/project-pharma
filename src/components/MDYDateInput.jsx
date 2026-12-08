import { useRef, useState } from "react";
import "./MDYDateInput.css";

function toDisplayDate(value = "") {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[2]}/${match[3]}/${match[1]}` : "";
}

function toISODate(value = "") {
  const match = String(value)
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return "";
  const [, monthText, dayText, year] = match;
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Number(year), month - 1, day);
  if (
    month < 1 ||
    month > 12 ||
    date.getFullYear() !== Number(year) ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  )
    return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export default function MDYDateInput({ value = "", onChange, disabled = false, ...props }) {
  const [draft, setDraft] = useState(() => ({ sourceValue: value, text: toDisplayDate(value) }));
  const pickerRef = useRef(null);
  const text = draft.sourceValue === value ? draft.text : toDisplayDate(value);

  function updateText(nextText) {
    setDraft({ sourceValue: value, text: nextText });
    const iso = toISODate(nextText);
    if (iso) onChange(iso);
    else if (!nextText.trim()) onChange("");
  }

  return (
    <span className="mdy-date-control">
      <input
        {...props}
        disabled={disabled}
        type="text"
        inputMode="numeric"
        placeholder="MM/DD/YYYY"
        value={text}
        onChange={(event) => updateText(event.target.value)}
        onBlur={() => {
          if (text && !toISODate(text))
            setDraft({ sourceValue: value, text: toDisplayDate(value) });
        }}
      />
      <button
        type="button"
        className="mdy-date-picker-button"
        aria-label="Choose date"
        disabled={disabled}
        onClick={() => {
          const picker = pickerRef.current;
          if (picker?.showPicker) picker.showPicker();
          else picker?.click();
        }}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <rect x="3" y="5" width="14" height="12" rx="1.5" />
          <path d="M6 3v4M14 3v4M3 9h14" />
        </svg>
      </button>
      <input
        ref={pickerRef}
        className="mdy-native-picker"
        type="date"
        lang="en-US"
        value={value}
        disabled={disabled}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => onChange(event.target.value)}
      />
    </span>
  );
}
