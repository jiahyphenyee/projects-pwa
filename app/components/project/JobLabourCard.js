'use client';

// "Own labour (timesheets)": what the job's own workers cost, from the approved timesheets
// the WhatsApp bot costs into its feed sheet. By trade, then by worker: days, OT hours and
// cost. A figure resting on any row the bot could not fully cost (no rate yet, Sunday rate
// not set…) is marked Estimate. Read-only, like every Summary panel.
//
// `labour`: summariseJobLabour() for this job, { error } when the feed is unreadable, or
// null while loading.

import Panel from '@/app/components/dashboard/Panel';
import Tag from '@/app/components/Tag';
import { scrollBox, table, th, td, firstCol, lastCol, rowRule, totalRule } from '@/app/components/dashboard/table';
import { formatIsoDate } from '@/lib/dates';
import { color, font, space } from '@/lib/theme';
import { money } from './format';

const TITLE = 'Own labour (timesheets)';
const days = n => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const hours = n => (n ? (Number.isInteger(n) ? String(n) : n.toFixed(1)) : '–');
const note = text => <p style={{ margin: 0, fontSize: font.size.sm, color: color.muted }}>{text}</p>;
const Estimate = ({ on }) => (on ? <Tag variant="notInvoiced">Estimate</Tag> : null);

function FiguresTable({ label, rows, total, nameOf, metaOf }) {
  return (
    <div style={scrollBox}>
      <table style={{ ...table, minWidth: 480 }}>
        <thead>
          <tr>
            <th style={{ ...th, ...firstCol }}>{label}</th>
            <th style={th}>Days</th>
            <th style={th}>OT hours</th>
            <th style={th}>Cost</th>
            <th style={{ ...th, ...lastCol }} aria-label="Estimate" />
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={`${nameOf(r)}|${r.trade}`} style={rowRule}>
              <td style={{ ...td, ...firstCol, fontWeight: 600 }}>
                {nameOf(r)}
                {metaOf && <span style={{ fontWeight: 400, color: color.muted }}> · {metaOf(r)}</span>}
              </td>
              <td style={td}>{days(r.days)}</td>
              <td style={td}>{hours(r.otHours)}</td>
              <td style={td}>{money(r.cost)}</td>
              <td style={{ ...td, ...lastCol }}><Estimate on={r.estimate} /></td>
            </tr>
          ))}
          {total && (
            <tr style={totalRule}>
              <td style={{ ...td, ...firstCol }}>Total</td>
              <td style={td}>{days(total.days)}</td>
              <td style={td}>{hours(total.otHours)}</td>
              <td style={td}>{money(total.cost)}</td>
              <td style={{ ...td, ...lastCol }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export default function JobLabourCard({ labour }) {
  if (!labour) return <Panel title={TITLE}>{note('Loading…')}</Panel>;
  if (labour.error) {
    return (
      <Panel title={TITLE}>
        {note('Timesheet labour unavailable. Cost, profit and margin on this screen leave it out.')}
      </Panel>
    );
  }
  if (!labour.byWorker?.length) {
    return <Panel title={TITLE}>{note('No timesheet labour on this job yet. Timesheets are costed from 12 Dec 2026.')}</Panel>;
  }

  const span = labour.firstDate
    ? `${formatIsoDate(labour.firstDate)} to ${formatIsoDate(labour.lastDate || labour.firstDate)}`
    : '';
  return (
    <Panel
      title={TITLE}
      subtitle={[span, labour.estimate && 'Some figures are estimates until rates are set and the month closes',
        'Included in Own labour above'].filter(Boolean).join(' · ')}
    >
      <FiguresTable label="Trade" rows={labour.byTrade} total={labour} nameOf={r => r.trade} />
      <div style={{ height: space.lg }} />
      <FiguresTable label="Worker" rows={labour.byWorker} nameOf={r => r.worker} metaOf={r => r.trade} />
    </Panel>
  );
}
