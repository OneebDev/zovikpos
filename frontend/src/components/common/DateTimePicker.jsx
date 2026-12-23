import { useState, useRef, useEffect } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const pad = (n) => String(n).padStart(2, '0');

export default function DateTimePicker({ value, onChange, placeholder = 'Select date & time' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  const parsed = value ? new Date(value) : new Date();
  const validDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;

  const [viewYear, setViewYear] = useState(validDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(validDate.getMonth());

  useEffect(() => {
    const handleOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const commit = (d) => {
    onChange(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`);
  };

  const firstDay = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  const selectedDay = value && validDate.getFullYear() === viewYear && validDate.getMonth() === viewMonth ? validDate.getDate() : null;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-2 rounded-xl bg-[var(--bg-color)] border border-[var(--border-color)] hover:border-[var(--sb-primary)]/50 text-xs text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
      >
        <span className={value ? 'text-[var(--text-main)] font-mono' : 'text-[var(--text-muted)]'}>
          {value ? value.replace('T', ' ') : placeholder}
        </span>
        <Calendar className="w-3.5 h-3.5 text-[var(--sb-primary)] shrink-0" />
      </button>

      {open && (
        <div className="absolute z-50 mt-2 w-72 p-3.5 rounded-2xl bg-[var(--card-bg)] border border-[var(--border-color)] shadow-2xl space-y-3">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => { if (viewMonth === 0) { setViewMonth(11); setViewYear((y) => y - 1); } else setViewMonth((m) => m - 1); }} className="p-1 rounded-lg hover:bg-[var(--bg-color)] text-[var(--text-muted)] cursor-pointer">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-extrabold text-[var(--text-main)]">{MONTHS[viewMonth]} {viewYear}</span>
            <button type="button" onClick={() => { if (viewMonth === 11) { setViewMonth(0); setViewYear((y) => y + 1); } else setViewMonth((m) => m + 1); }} className="p-1 rounded-lg hover:bg-[var(--bg-color)] text-[var(--text-muted)] cursor-pointer">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-[var(--text-muted)]">
            {DAYS.map((d) => <div key={d}>{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {cells.map((day, i) => day ? (
              <button
                key={i}
                type="button"
                onClick={() => {
                  const next = new Date(validDate);
                  next.setFullYear(viewYear, viewMonth, day);
                  commit(next);
                }}
                className={`py-1 rounded-lg font-mono text-[11px] cursor-pointer transition-colors ${
                  selectedDay === day
                    ? 'bg-[var(--sb-primary)] text-white font-extrabold shadow-sm'
                    : 'text-[var(--text-main)] hover:bg-[var(--sb-primary)]/15'
                }`}
              >
                {day}
              </button>
            ) : <div key={i} />)}
          </div>

          <div className="pt-2 border-t border-[var(--border-color)] flex items-center justify-between gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[var(--sb-primary)] shrink-0" />
            {[
              { label: 'HH', max: 23, val: validDate.getHours(), set: (v) => { const d = new Date(validDate); d.setHours(v); commit(d); } },
              { label: 'MM', max: 59, val: validDate.getMinutes(), set: (v) => { const d = new Date(validDate); d.setMinutes(v); commit(d); } },
              { label: 'SS', max: 59, val: validDate.getSeconds(), set: (v) => { const d = new Date(validDate); d.setSeconds(v); commit(d); } },
            ].map((t) => (
              <input
                key={t.label}
                type="number"
                min={0}
                max={t.max}
                value={pad(t.val)}
                onChange={(e) => {
                  const n = Math.max(0, Math.min(t.max, parseInt(e.target.value || '0', 10) || 0));
                  t.set(n);
                }}
                className="w-12 px-1.5 py-1 rounded-lg bg-[var(--bg-color)] border border-[var(--border-color)] text-center text-xs font-mono text-[var(--text-main)] focus:border-[var(--sb-primary)] focus:outline-none"
                title={t.label}
              />
            ))}
          </div>

          <div className="flex justify-between pt-1 text-[11px] font-bold">
            <button type="button" onClick={() => { onChange(''); setOpen(false); }} className="text-rose-400 hover:text-rose-300 flex items-center gap-1 cursor-pointer">
              <X className="w-3 h-3" /> Clear
            </button>
            <button type="button" onClick={() => { const n = new Date(); setViewYear(n.getFullYear()); setViewMonth(n.getMonth()); commit(n); }} className="text-[var(--sb-primary)] hover:underline cursor-pointer">
              Now
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
