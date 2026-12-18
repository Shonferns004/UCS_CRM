import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

// ─── Date + time wheel picker ────────────────────────────────────────────────
// Shared by the temporary-access and lead-loan modals. `value` is a local
// datetime string in the `YYYY-MM-DDTHH:mm` shape (the same shape the old
// <input type="datetime-local"> / clock control used). Each wheel column is a
// native scroll-snapping list; the centre band is the selected row.
//
// `label` stays the card heading. `compact` and `showClock` are kept as
// accepted props for callers written for the old clock control.

const ITEM_H = 36;
const VISIBLE = 5;
const PAD = ITEM_H * Math.floor(VISIBLE / 2);
const WHEEL_H = ITEM_H * VISIBLE;

const sans = 'var(--ufs-font, "Plus Jakarta Sans", sans-serif)';
const mono = 'var(--ufs-mono, "DM Mono", monospace)';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (n) => String(n).padStart(2, '0');

export function splitLocal(v) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(v || ''));
  if (!m) return { date: '', hour: 0, minute: 0 };
  return { date: m[1], hour: Number(m[2]), minute: Number(m[3]) };
}

export function joinLocal({ date, hour, minute }) {
  if (!date) return '';
  return `${date}T${pad2(Number(hour) || 0)}:${pad2(Number(minute) || 0)}`;
}

function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

function toYmd(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dateOption(ymd, dateObj) {
  return {
    value: ymd,
    label: `${WEEKDAYS[dateObj.getDay()]} ${MONTHS[dateObj.getMonth()]} ${dateObj.getDate()}`,
  };
}

function buildDateOptions(selectedDate, todayYmd) {
  const center = parseYmd(todayYmd) || parseYmd(toYmd(new Date()));
  const base = new Date(center.y, center.m - 1, center.d, 12);
  const map = new Map();
  for (let off = -30; off <= 365; off++) {
    const dt = new Date(base);
    dt.setDate(base.getDate() + off);
    const ymd = toYmd(dt);
    map.set(ymd, dateOption(ymd, dt));
  }
  if (selectedDate && !map.has(selectedDate)) {
    const sel = parseYmd(selectedDate);
    if (sel) {
      const dt = new Date(sel.y, sel.m - 1, sel.d, 12);
      map.set(selectedDate, dateOption(selectedDate, dt));
    }
  }
  return Array.from(map.values()).sort((a, b) => a.value.localeCompare(b.value));
}

function WheelColumn({ options, value, onChange, flex, ariaLabel }) {
  const colRef = useRef(null);
  const timerRef = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const selectedIdx = Math.max(0, options.findIndex(o => String(o.value) === String(value)));
  const selectedIdxRef = useRef(selectedIdx);
  selectedIdxRef.current = selectedIdx;

  // Keep the selected option centred when the value changes from outside
  // (clicking a row, keyboard stepping, or a parent reset). Layout effect so
  // the initial wheel paints already centred on the current value.
  useLayoutEffect(() => {
    const el = colRef.current;
    if (!el) return;
    const target = selectedIdx * ITEM_H;
    if (Math.abs(el.scrollTop - target) > 1) {
      el.scrollTop = target;
    }
  }, [selectedIdx, options.length]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const commitIndex = (idx) => {
    const el = colRef.current;
    const clamped = Math.max(0, Math.min(options.length - 1, idx));
    const opt = options[clamped];
    if (opt && String(opt.value) !== String(valueRef.current)) onChange(opt.value);
    if (el) {
      const target = clamped * ITEM_H;
      if (Math.abs(el.scrollTop - target) > 0.5) {
        el.scrollTo({ top: target, behavior: 'smooth' });
      }
    }
  };

  const handleScroll = () => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const el = colRef.current;
      if (!el) return;
      commitIndex(Math.round(el.scrollTop / ITEM_H));
    }, 90);
  };

  const step = (delta) => {
    const next = Math.max(0, Math.min(options.length - 1, selectedIdxRef.current + delta));
    commitIndex(next);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
  };

  return (
    <div
      ref={colRef}
      className="nga-wheel-col"
      role="listbox"
      aria-label={ariaLabel}
      tabIndex={0}
      onScroll={handleScroll}
      onKeyDown={handleKeyDown}
      style={{
        flex,
        position: 'relative',
        height: WHEEL_H,
        overflowY: 'auto',
        paddingTop: PAD,
        paddingBottom: PAD,
        boxSizing: 'border-box',
        scrollSnapType: 'y mandatory',
        overscrollBehavior: 'contain',
        WebkitOverflowScrolling: 'touch',
        outline: 'none',
        minWidth: 0,
        WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, #000 24%, #000 76%, transparent 100%)',
        maskImage: 'linear-gradient(to bottom, transparent 0%, #000 24%, #000 76%, transparent 100%)',
      }}
    >
      {options.map((opt, i) => {
        const dist = Math.abs(i - selectedIdx);
        const selected = dist === 0;
        return (
          <div
            key={opt.value}
            role="option"
            aria-selected={selected}
            onClick={() => {
              if (!selected) onChange(opt.value);
              commitIndex(i);
              colRef.current?.blur();
            }}
            className="nga-wheel-item"
            style={{
              height: ITEM_H,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              whiteSpace: 'nowrap',
              cursor: 'pointer',
              userSelect: 'none',
              scrollSnapAlign: 'center',
              fontFamily: sans,
              fontSize: selected ? 16 : 13.5,
              lineHeight: '20px',
              fontWeight: selected ? 600 : 500,
              color: selected ? '#FAFAFA' : '#9CA3AF',
              opacity: selected ? 1 : dist === 1 ? 0.62 : dist === 2 ? 0.3 : 0.12,
              transition: 'color 120ms ease-out, opacity 120ms ease-out, font-size 120ms ease-out',
              fontVariantNumeric: 'tabular-nums',
              padding: '0 4px',
              boxSizing: 'border-box',
            }}
          >
            {opt.label}
          </div>
        );
      })}
    </div>
  );
}

export default function Time12Control({ label, value, onChange }) {
  const p = splitLocal(value);
  const set = (patch) => onChange(joinLocal({ ...p, ...patch }));

  const todayYmd = useMemo(() => toYmd(new Date()), []);
  const dateOptions = useMemo(() => buildDateOptions(p.date, todayYmd), [p.date, todayYmd]);
  const hourOptions = useMemo(
    () => Array.from({ length: 24 }, (_, h) => ({ value: h, label: pad2(h) })),
    [],
  );
  const minuteOptions = useMemo(
    () => Array.from({ length: 60 }, (_, m) => ({ value: m, label: pad2(m) })),
    [],
  );

  return (
    <div
      style={{
        background: '#1C1C1E',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        borderRadius: 16,
        padding: '14px 12px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        minWidth: 0,
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)',
        fontFamily: sans,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 2px' }}>
        <span
          style={{
            fontFamily: sans,
            fontSize: 13,
            lineHeight: '18px',
            fontWeight: 600,
            color: '#F4F4F5',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {label}
        </span>
        <span
          style={{
            fontFamily: mono,
            fontSize: 11,
            lineHeight: '16px',
            fontWeight: 500,
            color: '#A1A1AA',
            whiteSpace: 'nowrap',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {pad2(p.hour)}:{pad2(p.minute)}
        </span>
      </div>

      <div
        style={{
          position: 'relative',
          height: WHEEL_H,
          borderRadius: 10,
          overflow: 'hidden',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: PAD,
            left: 0,
            right: 0,
            height: ITEM_H,
            borderRadius: 10,
            background: '#2C2C2F',
            boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 3px rgba(0, 0, 0, 0.35)',
            pointerEvents: 'none',
            zIndex: 0,
          }}
        />
        <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'stretch', height: WHEEL_H }}>
          <WheelColumn
            options={dateOptions}
            value={p.date}
            onChange={(nextDate) => set({ date: nextDate })}
            flex="1.65 1 0"
            ariaLabel={`${label || 'Date'} date`}
          />
          <WheelColumn
            options={hourOptions}
            value={p.hour}
            onChange={(nextHour) => set({ hour: Number(nextHour) })}
            flex="0.72 1 0"
            ariaLabel={`${label || 'Time'} hour`}
          />
          <WheelColumn
            options={minuteOptions}
            value={p.minute}
            onChange={(nextMinute) => set({ minute: Number(nextMinute) })}
            flex="0.72 1 0"
            ariaLabel={`${label || 'Time'} minute`}
          />
        </div>
      </div>
    </div>
  );
}
