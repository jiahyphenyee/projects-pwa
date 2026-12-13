'use client';

// "Own labour (timesheets)": what the job's own workers cost, from the approved timesheets
// the WhatsApp bot costs into its feed sheet. By trade, then by worker: days, OT hours and
// cost. A figure resting on any row the bot could not fully cost (no rate yet, Sunday rate
// not set…) is marked Estimate. Read-only, like every Summary panel.
//
// `labour`: summariseJobLabour() for this job, { error } when the feed is unreadable, or
// null while loading. `budget`: { byTrade: { trade: planned days } } from the
// `Job labour budget` tab; each trade's days are shown against it, flagged Watch / Over
// at the job's own thresholds. The budget is set on its own screen, linked from here.

import Panel from '@/app/components/dashboard/Panel';
import Tag from '@/app/components/Tag';
import { scrollBox, table, th, td, firstCol, lastCol, rowRule, totalRule } from '@/app/components/dashboard/table';
import { formatIsoDate } from '@/lib/dates';
import { budgetVsActual } from '@/lib/labourBudget.mjs';
import { color, font, space } from '@/lib/theme';
import { money } from './format';

const TITLE = 'Own labour (timesheets)';
const days = n => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const hours = n => (n ? (Number.isInteger(n) ? String(n) : n.toFixed(1)) : '–');
const note = text => <p style={{ margin: 0, fontSize: font.size.sm, color: color.muted }}>{text}</p>;
const Estimate = ({ on }) => (on ? <Tag variant="notInvoiced">Estimate</Tag> : null);
const BUDGET_FLAG = { over: ['Over', 'danger'], watch: ['Watch', 'notInvoiced'] };
const BudgetFlag = ({ flag }) => (BUDGET_FLAG[flag]
  ? <Tag variant={BUDGET_FLAG[flag][1]}>{BUDGET_FLAG[flag][0]}</Tag> : null);

function FiguresTable({ label, rows, total, nameOf, metaOf, budgeted = false }) {
  return (
    <div style={scrollBox}>
      <table style={{ ...table, minWidth: budgeted ? 640 : 480 }}>
        <thead>
          <tr>
            <th style={{ ...th, ...firstCol }}>{label}</th>
            <th style={th}>Days</th>
            {budgeted && <th style={th}>Budget days</th>}
            {budgeted && <th style={th}>Days left</th>}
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
              {budgeted && <td style={td}>{r.budgetDays === null ? '–' : days(r.budgetDays)}</td>}
              {budgeted && <td style={td}>{r.daysLeft === null ? '–' : days(r.daysLeft)}</td>}
              <td style={td}>{hours(r.otHours)}</td>
              <td style={td}>{money(r.cost)}</td>
              <td style={{ ...td, ...lastCol }}>
                <span style={{ display: 'inline-flex', gap: space.xs }}><BudgetFlag flag={r.flag} /><Estimate on={r.estimate} /></span>
              </td>
            </tr>
          ))}
          {total && (
            <tr style={totalRule}>
              <td style={{ ...td, ...firstCol }}>Total</td>
              <td style={td}>{days(total.days)}</td>
              {budgeted && <td style={td}>{total.budgetDays ? days(total.budgetDays) : '–'}</td>}
              {budgeted && <td style={td} />}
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

/** Each trade's figures with its budget beside them: trades with either appear. */
function tradeRows(labour, budget, settings) {
  const byTrade = labour.byTrade || [];
  const budgets = new Map(Object.entries(budget?.byTrade || {}));
  return budgetVsActual(budgets, byTrade, settings).map(r => {
    const t = byTrade.find(x => x.trade === r.trade);
    return { ...r, days: r.actualDays, otHours: t?.otHours || 0, cost: t?.cost || 0, estimate: !!t?.estimate };
  });
}

export default function JobLabourCard({ labour, budget, settings, code }) {
  const action = code ? { href: `/projects/${encodeURIComponent(code)}/labour-budget`, label: 'Labour budget' } : undefined;
  const budgetCount = Object.keys(budget?.byTrade || {}).length;
  if (!labour) return <Panel title={TITLE} action={action}>{note('Loading…')}</Panel>;
  if (labour.error) {
    return (
      <Panel title={TITLE} action={action}>
        {note('Timesheet labour unavailable. Cost, profit and margin on this screen leave it out.'
          + (budgetCount ? ` Budget set for ${budgetCount} trade${budgetCount === 1 ? '' : 's'}.` : ''))}
      </Panel>
    );
  }
  const trades = tradeRows(labour, budget, settings);
  const budgeted = budgetCount > 0;
  if (!labour.byWorker?.length && !budgeted) {
    return (
      <Panel title={TITLE} action={action}>
        {note('No timesheet labour on this job yet. Timesheets are costed from 12 Dec 2026.')}
      </Panel>
    );
  }

  const span = labour.firstDate
    ? `${formatIsoDate(labour.firstDate)} to ${formatIsoDate(labour.lastDate || labour.firstDate)}`
    : '';
  return (
    <Panel
      title={TITLE}
      action={action}
      subtitle={[span, labour.estimate && 'Some figures are estimates until rates are set and the month closes',
        labour.byWorker.length && 'Included in Own labour above'].filter(Boolean).join(' · ')}
    >
      <FiguresTable
        label="Trade" rows={trades} nameOf={r => r.trade} budgeted={budgeted}
        total={{ ...labour, budgetDays: trades.reduce((a, r) => a + (r.budgetDays || 0), 0) }}
      />
      {labour.byWorker.length > 0 && (
        <>
          <div style={{ height: space.lg }} />
          <FiguresTable label="Worker" rows={labour.byWorker} nameOf={r => r.worker} metaOf={r => r.trade} />
        </>
      )}
    </Panel>
  );
}
