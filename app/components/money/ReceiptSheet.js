'use client';

// A receipted expense's facts and its receipt, read-only, for the Money screen. The
// receipt is streamed from the expense's Xero bill by /api/costs/receipt, the same route
// the Costs screen's CostDetail uses; nothing is stored. Unlike CostDetail it carries no
// billing choice: the Money screen is a dashboard, and dashboards never edit in place.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Tag from '@/app/components/Tag';
import { money } from '@/app/components/project/format';
import { formatIsoDate } from '@/lib/dates';
import { button, card, color, font, radius, space } from '@/lib/theme';

const fact = { display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr)', gap: `4px ${space.md}px`, fontSize: font.size.sm, margin: 0 };
const dt = { color: color.muted };
const dd = { margin: 0, minWidth: 0, overflowWrap: 'anywhere' };
const small = { fontSize: font.size.xs, color: color.muted };

export default function ReceiptSheet({ row, onClose }) {
  const [files, setFiles] = useState(null);       // null loading · [] none · { error }

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let live = true;
    fetch(`/api/costs/receipt?expense=${encodeURIComponent(row.id)}`, { cache: 'no-store' })
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load the receipt'); return d.files; })
      .then(f => { if (live) setFiles(f); })
      .catch(err => { if (live) setFiles({ error: err instanceof TypeError ? 'Offline — the receipt cannot be loaded' : err.message }); });
    return () => { live = false; };
  }, [row.id]);

  const fileUrl = f => `/api/costs/receipt?expense=${encodeURIComponent(row.id)}&file=${encodeURIComponent(f.id)}`;

  return (
    <div role="dialog" aria-modal="true" aria-label="Expense receipt" onClick={e => { if (e.target === e.currentTarget) onClose(); }} style={{
      position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(16,24,40,0.45)',
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
    }}>
      <div style={{
        ...card, width: '100%', maxWidth: 640, maxHeight: '92vh', overflowY: 'auto',
        borderBottomLeftRadius: 0, borderBottomRightRadius: 0, padding: space.lg,
        display: 'flex', flexDirection: 'column', gap: space.md,
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: space.md }}>
          <h2 style={{ margin: 0, flex: 1, minWidth: 0, fontSize: font.size.md, fontWeight: 700, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
            {row.description || row.categoryCode || row.id}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" style={{ ...button.secondary, minHeight: 40, padding: '0 12px' }}>Close</button>
        </div>

        <dl style={fact}>
          <dt style={dt}>Amount</dt><dd style={{ ...dd, fontWeight: 700 }}>{money(row.amount)}</dd>
          <dt style={dt}>Date</dt><dd style={dd}>{formatIsoDate(row.date) || '—'}</dd>
          <dt style={dt}>Project</dt>
          <dd style={dd}>
            {row.projectCode
              ? <Link href={`/projects/${encodeURIComponent(row.projectCode)}/costs`} style={{ color: color.primary, fontWeight: 600 }}>{row.address || row.projectCode}</Link>
              : <Tag variant="notInvoiced">No project</Tag>}
          </dd>
          <dt style={dt}>Category</dt><dd style={dd}>{row.categoryCode || '—'}</dd>
          {row.payee && <><dt style={dt}>Paid to / by</dt><dd style={dd}>{row.payee}</dd></>}
          {row.submittedBy && <><dt style={dt}>Submitted by</dt><dd style={dd}>{row.submittedBy}</dd></>}
          <dt style={dt}>Source</dt><dd style={dd}>Expense app · {row.id}</dd>
          <dt style={dt}>Status</dt><dd style={dd}>{row.status === 'pending' ? <Tag variant="notInvoiced">Pending review</Tag> : (row.status || '—')}</dd>
        </dl>

        <section aria-label="Receipt" style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
          <span style={{ fontSize: font.size.sm, fontWeight: 600 }}>Receipt</span>
          {files === null && <span style={small}>Loading from Xero…</span>}
          {files?.error && <span style={{ ...small, color: color.danger }}>{files.error}</span>}
          {Array.isArray(files) && files.length === 0 && <span style={small}>No receipt is attached to this expense in Xero.</span>}
          {Array.isArray(files) && files.map(f => f.mime.startsWith('image/') ? (
            <a key={f.id} href={fileUrl(f)} target="_blank" rel="noopener noreferrer" title="Open full size">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fileUrl(f)} alt={`Receipt: ${f.name}`} style={{ width: '100%', borderRadius: radius.md, border: `1px solid ${color.border}`, background: '#F3F5F6' }} />
            </a>
          ) : (
            <a key={f.id} href={fileUrl(f)} target="_blank" rel="noopener noreferrer" style={{ ...button.secondary, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}>
              Open {f.name}
            </a>
          ))}
        </section>
      </div>
    </div>
  );
}
