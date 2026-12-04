'use client';

// "Paste from Excel": copy the quote's rows in Excel, paste them here, check how the
// columns were read, then add them to the quote. Nothing is added until "Add" is pressed,
// and every column can be re-pointed first. The parsing is lib/pasteLines.mjs.

import { useMemo, useState } from 'react';
import { splitCells, guessColumns, pricePairs, usePair, toRows, addPasted, mappingProblem, FIELDS, FIELD_LABELS } from '@/lib/pasteLines.mjs';
import { lineAmount } from '@/lib/quoteMaths.mjs';
import { formatAmount } from '@/app/components/TotalsCard';
import { color, font, radius, space } from '@/lib/theme';

const box = {
  border: `1px solid ${color.border}`, borderRadius: radius.sm, background: color.surface,
  fontFamily: font.stack, fontSize: font.size.sm, color: color.text, boxSizing: 'border-box',
};
const btn = {
  ...box, height: 40, padding: '0 14px', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
};
const th = { textAlign: 'left', fontSize: font.size.xs, fontWeight: 600, color: color.muted, padding: '6px 8px' };
const td = { padding: '6px 8px', borderTop: `1px solid ${color.border}`, verticalAlign: 'top' };

const PAIR_KEY = 'pasteLines.pricePair';
function remembered() {
  try { return JSON.parse(localStorage.getItem(PAIR_KEY) || 'null'); } catch { return null; }
}

export default function PasteLines({ rows, onAdd, onShowUnit, service, allowNegative, disabled }) {
  const [open, setOpen] = useState(false);
  const [grid, setGrid] = useState([]);
  const [columns, setColumns] = useState([]);
  const [hasHeader, setHasHeader] = useState(false);
  const [skip, setSkip] = useState(new Set());   // keys of rows the person unticked
  const [ticked, setTicked] = useState(new Set()); // keys ticked that were not by default

  const parsed = useMemo(
    () => toRows(grid, columns, { hasHeader, service, allowNegative }),
    // Rows get new keys on every parse, so the person's ticks are kept by row position
    [grid, columns, hasHeader, service, allowNegative],
  );
  const pasted = parsed.map((r, i) => ({
    ...r, include: !r.problem && (skip.has(i) ? false : ticked.has(i) ? true : r.include),
  }));
  const adding = pasted.filter(r => r.include);
  const missing = mappingProblem(columns);
  // Several sets of prices in the paste (Yeasin's, final, list rate; hidden columns come too)
  const pairs = useMemo(() => pricePairs(grid, columns, { hasHeader }), [grid, columns, hasHeader]);
  const chosen = pairs.find(p => columns[p.price] === 'unitPrice' && columns[p.amount] === 'amount');
  const total = adding.reduce((sum, r) => sum + (r.kind === 'item' ? lineAmount(Number(r.qty), Number(r.unitPrice)) : 0), 0);

  function reset() {
    setGrid([]); setColumns([]); setHasHeader(false); setSkip(new Set()); setTicked(new Set());
  }

  function read(text) {
    const g = splitCells(text);
    const guess = guessColumns(g);
    // The same sheet pasted again: start from the prices picked last time
    const last = remembered();
    const again = last && guess.pairs.find(p => p.price === last.price && g[0]?.length === last.width);
    setGrid(g); setColumns(again ? usePair(guess.columns, again) : guess.columns); setHasHeader(guess.hasHeader);
    setSkip(new Set()); setTicked(new Set());
  }

  function choose(pair) {
    setColumns(usePair(columns, pair));
    try { localStorage.setItem(PAIR_KEY, JSON.stringify({ width: grid[0]?.length, price: pair.price })); } catch {}
  }

  function headings(on) {
    setHasHeader(on); setSkip(new Set()); setTicked(new Set());   // rows shift by one: ticks no longer line up
  }

  function toggle(i, on) {
    const s = new Set(skip); const t = new Set(ticked);
    if (on) { s.delete(i); t.add(i); } else { t.delete(i); s.add(i); }
    setSkip(s); setTicked(t);
  }

  function add() {
    if (adding.some(r => r.unit)) onShowUnit?.(true);
    onAdd(addPasted(rows, pasted));
    reset(); setOpen(false);
  }

  if (!open) {
    return (
      <button type="button" className="qe-btn" disabled={disabled}
        style={{ ...btn, borderStyle: 'dashed', borderColor: color.subtle, fontSize: font.size.xs }}
        onClick={() => setOpen(true)}>Paste from Excel</button>
    );
  }

  return (
    <div style={{ flexBasis: '100%', display: 'grid', gap: space.md, padding: space.md, ...box, background: '#F9FAFB' }}>
      {!grid.length ? (
        <>
          <div style={{ fontWeight: 600 }}>Paste from Excel</div>
          <div style={{ fontSize: font.size.xs, color: color.muted }}>
            In Excel, select the rows (description, qty, unit, final price), copy, then paste here.
            Leave out any column the client should not see, and show prices with 2 decimals in Excel
            first (Excel copies what it shows, so 85.50 shown as 86 pastes as 86). You will check
            every line before it is added.
          </div>
          <textarea autoFocus rows={5} placeholder="Paste here (Ctrl + V / ⌘ + V)"
            style={{ ...box, padding: space.sm, resize: 'vertical' }}
            value="" onChange={() => {}}
            onPaste={e => { e.preventDefault(); read(e.clipboardData.getData('text/plain')); }} />
        </>
      ) : (
        <>
          <div style={{ fontWeight: 600 }}>Check the lines before adding them</div>
          {pairs.length > 1 && (
            <div style={{ display: 'grid', gap: 6, padding: space.sm, ...box, borderColor: chosen ? color.border : color.danger }}>
              <div style={{ fontWeight: 600, fontSize: font.size.sm }}>
                This paste has {pairs.length} sets of prices. Which go on the quote?
              </div>
              <div style={{ fontSize: font.size.xs, color: color.muted }}>
                Excel and Google Sheets copy hidden columns too, so this can include prices you cannot see in the sheet.
              </div>
              {pairs.map(p => (
                <label key={p.price} style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: font.size.sm, cursor: 'pointer' }}>
                  <input type="radio" name="price-pair" checked={chosen === p} onChange={() => choose(p)} />
                  <span><b>{p.label}</b> <span style={{ color: color.muted }}>e.g. {p.example}</span></span>
                </label>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: space.sm, alignItems: 'center', fontSize: font.size.xs }}>
            <span style={{ color: color.muted }}>Columns:</span>
            {columns.map((field, i) => (
              <label key={i} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <span style={{ color: color.muted }}>{grid[0]?.[i] ? `“${String(grid[0][i]).slice(0, 14)}”` : `Col ${i + 1}`} →</span>
                <select value={field} style={{ ...box, height: 30 }}
                  onChange={e => setColumns(columns.map((c, j) => (j === i ? e.target.value : c)))}>
                  {FIELDS.map(f => <option key={f} value={f}>{FIELD_LABELS[f]}</option>)}
                </select>
              </label>
            ))}
            <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input type="checkbox" checked={hasHeader} onChange={e => headings(e.target.checked)} />
              First row is headings
            </label>
          </div>
          {missing ? <div style={{ color: color.danger, fontSize: font.size.sm }}>{missing}</div> : (
            <div style={{ overflowX: 'auto', maxHeight: 360, overflowY: 'auto', ...box }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: font.size.sm }}>
                <thead><tr>
                  <th style={th}>Add</th><th style={th}>Description</th><th style={th}>Qty</th>
                  <th style={th}>Unit</th><th style={{ ...th, textAlign: 'right' }}>Unit price</th>
                  <th style={{ ...th, textAlign: 'right' }}>Amount</th>
                </tr></thead>
                <tbody>
                  {pasted.map((r, i) => (
                    <tr key={i} style={{ opacity: r.include ? 1 : 0.5 }}>
                      <td style={td}>
                        <input type="checkbox" checked={r.include} disabled={!!r.problem}
                          aria-label={`Add line ${i + 1}`} onChange={e => toggle(i, e.target.checked)} />
                      </td>
                      <td style={{ ...td, whiteSpace: 'pre-wrap', fontWeight: r.kind === 'title' ? 700 : 400 }}>
                        {r.description}
                        {r.kind === 'title' && <span style={{ color: color.muted, fontWeight: 400 }}> (section title)</span>}
                        {r.problem && <div style={{ color: color.danger, fontSize: font.size.xs }}>{r.problem}</div>}
                      </td>
                      <td style={td}>{r.qty}</td>
                      <td style={td}>{r.unit}</td>
                      <td style={{ ...td, textAlign: 'right' }}>{r.unitPrice}</td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        {r.kind === 'item' && !r.problem ? formatAmount(lineAmount(Number(r.qty), Number(r.unitPrice))) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div style={{ display: 'flex', gap: space.sm, flexWrap: 'wrap' }}>
        {grid.length > 0 && !missing && (
          <button type="button" disabled={!adding.length || disabled} onClick={add}
            style={{ ...btn, background: color.primary, borderColor: color.primary, color: '#fff' }}>
            Add {adding.length} {adding.length === 1 ? 'line' : 'lines'} · ${formatAmount(total)}
          </button>
        )}
        {grid.length > 0 && <button type="button" style={btn} onClick={reset}>Paste again</button>}
        <button type="button" style={btn} onClick={() => { reset(); setOpen(false); }}>Cancel</button>
      </div>
    </div>
  );
}
