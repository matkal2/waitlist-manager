import { AUTO_MOVEOUT_SUBMITTER } from '@/lib/parking-auto-moveout';

export interface AccountingParkingChange {
  id: string | number;
  type: string;
  tenant_name: string;
  tenant_unit: string;
  tenant_code: string | null;
  effective_date: string;
  primary_space: string;
  transfer_to_space: string | null;
  submitter: string;
  other_notes: string | null;
  submission_date: string;
}

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://waitlist-hpvg.vercel.app';
const LOGO_URL = 'https://waitlist-hpvg.vercel.app/highpoint-logo.png';

const escapeHtml = (value: string | null | undefined) =>
  (value || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const formatDay = (value: string | null | undefined) => {
  if (!value) return '';
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return value;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

const formatCentralTimestamp = (value: string | null | undefined) => {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Chicago',
  });
};

const pill = (text: string, background: string, color: string) =>
  `<span style="display: inline-block; background: ${background}; color: ${color}; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; vertical-align: middle;">${escapeHtml(text)}</span>`;

function typeBadge(type: string): string {
  const lower = type.toLowerCase();
  if (lower === 'add' || lower === 'new lease signed') return pill(type, '#dcfce7', '#166534');
  if (lower === 'transfer') return pill(type, '#dbeafe', '#1d4ed8');
  if (lower === 'termination') return pill(type, '#fee2e2', '#991b1b');
  return pill(type, '#f3f4f6', '#374151');
}

export const isAutoMoveOut = (change: Pick<AccountingParkingChange, 'submitter'>) =>
  change.submitter === AUTO_MOVEOUT_SUBMITTER;

export interface ProratedAmount {
  amount: number;
  days: number;
  daysInMonth: number;
}

const roundCents = (value: number) => Math.round(value * 100) / 100;

export function computeAmountChange(
  change: Pick<AccountingParkingChange, 'type' | 'primary_space' | 'transfer_to_space'>,
  spotPrices?: Map<string, number>
): number | null {
  if (!spotPrices || spotPrices.size === 0) return null;
  const lookup = (space: string | null | undefined) => {
    if (!space) return undefined;
    return spotPrices.get(space.trim().toLowerCase());
  };

  const lowerType = change.type.toLowerCase();
  const primaryPrice = lookup(change.primary_space);

  if (lowerType === 'transfer') {
    const transferPrice = lookup(change.transfer_to_space);
    if (primaryPrice === undefined || transferPrice === undefined) return null;
    return transferPrice - primaryPrice;
  }
  if (lowerType === 'termination') {
    return primaryPrice === undefined ? null : -primaryPrice;
  }
  if (lowerType === 'add' || lowerType === 'new lease signed') {
    return primaryPrice === undefined ? null : primaryPrice;
  }
  return null;
}

export function computeProratedAmount(
  change: Pick<AccountingParkingChange, 'type' | 'primary_space' | 'transfer_to_space' | 'effective_date'>,
  spotPrices?: Map<string, number>
): ProratedAmount | null {
  if (!spotPrices || spotPrices.size === 0 || !change.effective_date) return null;
  const lowerType = change.type.toLowerCase();
  // Terminations are charged through the end of the month (no proration).
  if (lowerType === 'termination') return null;

  const [year, month, day] = change.effective_date.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day || month < 1 || month > 12) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day <= 1 || day > daysInMonth) return null;

  const days = daysInMonth - day + 1;
  const lookup = (space: string | null | undefined) => {
    if (!space) return undefined;
    return spotPrices.get(space.trim().toLowerCase());
  };
  const primaryPrice = lookup(change.primary_space);

  if (lowerType === 'transfer') {
    const transferPrice = lookup(change.transfer_to_space);
    if (primaryPrice === undefined || transferPrice === undefined || transferPrice === primaryPrice) return null;
    const proratedOld = roundCents((primaryPrice * days) / daysInMonth);
    const proratedNew = roundCents((transferPrice * days) / daysInMonth);
    return { amount: roundCents(proratedNew - proratedOld), days, daysInMonth };
  }

  if (lowerType === 'add' || lowerType === 'new lease signed') {
    if (primaryPrice === undefined || primaryPrice === 0) return null;
    return { amount: roundCents((primaryPrice * days) / daysInMonth), days, daysInMonth };
  }

  return null;
}

function formatMoney(amount: number): string {
  const abs = Math.abs(amount);
  return Number.isInteger(abs)
    ? abs.toLocaleString('en-US')
    : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function renderAmountChange(delta: number | null, prorated: ProratedAmount | null): string {
  if (delta === null || Number.isNaN(delta)) {
    return '<span style="color: #9ca3af;">&mdash;</span>';
  }
  const monthlyHtml =
    delta > 0
      ? `<span style="color: #166534; font-weight: 600;">+$${formatMoney(delta)}/mo</span>`
      : delta < 0
        ? `<span style="color: #991b1b; font-weight: 600;">-$${formatMoney(delta)}/mo</span>`
        : '<span style="color: #6b7280; font-weight: 500;">$0/mo</span>';

  if (!prorated) return `<div>${monthlyHtml}</div>`;

  const sign = prorated.amount > 0 ? '+' : prorated.amount < 0 ? '-' : '';
  const proratedText = `${sign}$${formatMoney(prorated.amount)} prorated (${prorated.days}/${prorated.daysInMonth} days)`;
  return `<div>${monthlyHtml}</div><div style="font-size: 11px; color: #6b7280; margin-top: 2px;">${proratedText}</div>`;
}

// parking_changes stores "Property: <name>. <notes>" or "Property: <name>" in other_notes;
// strip that redundant prefix when tenant_unit already includes the property name.
function cleanNotes(notes: string | null | undefined): string {
  if (!notes) return '';
  return notes.replace(/^Property:\s*[^.]+\.?\s*/i, '').trim();
}

function renderChangeRow(change: AccountingParkingChange, spotPrices?: Map<string, number>): string {
  const autoMoveOut = isAutoMoveOut(change);
  const spaceDisplay =
    change.type.toLowerCase() === 'transfer' && change.transfer_to_space
      ? `${escapeHtml(change.primary_space)} &rarr; ${escapeHtml(change.transfer_to_space)}`
      : escapeHtml(change.primary_space);

  const amountDelta = computeAmountChange(change, spotPrices);
  const proratedAmount = computeProratedAmount(change, spotPrices);
  const tenantMeta = [change.tenant_unit, change.tenant_code].filter(Boolean).map(escapeHtml).join(' &middot; ');
  const notes = cleanNotes(change.other_notes);
  const submittedLabel = autoMoveOut
    ? `Auto move-out &middot; ${escapeHtml(formatCentralTimestamp(change.submission_date))} CT`
    : `${escapeHtml(change.submitter)} &middot; ${escapeHtml(formatCentralTimestamp(change.submission_date))} CT`;

  return `
    <tr>
      <td style="padding: 14px 12px; border-top: 1px solid #e5e7eb; vertical-align: top; white-space: nowrap;">
        <div>${typeBadge(change.type)}</div>
        ${autoMoveOut ? `<div style="margin-top: 6px;">${pill('Auto move-out', '#fef3c7', '#92400e')}</div>` : ''}
      </td>
      <td style="padding: 14px 12px; border-top: 1px solid #e5e7eb; vertical-align: top;">
        <div style="font-size: 14px; font-weight: 600; color: #111827;">${escapeHtml(change.tenant_name)}</div>
        ${tenantMeta ? `<div style="font-size: 12px; color: #6b7280; margin-top: 2px;">${tenantMeta}</div>` : ''}
      </td>
      <td style="padding: 14px 12px; border-top: 1px solid #e5e7eb; vertical-align: top; font-size: 13px; color: #111827; font-weight: 500;">
        ${spaceDisplay}
      </td>
      <td style="padding: 14px 12px; border-top: 1px solid #e5e7eb; vertical-align: top; font-size: 13px; white-space: nowrap;">
        ${renderAmountChange(amountDelta, proratedAmount)}
      </td>
      <td style="padding: 14px 12px; border-top: 1px solid #e5e7eb; vertical-align: top; font-size: 13px; color: #111827; white-space: nowrap;">
        ${escapeHtml(formatDay(change.effective_date))}
      </td>
      <td style="padding: 14px 12px; border-top: 1px solid #e5e7eb; vertical-align: top; font-size: 12px; color: #4b5563;">
        <div>${submittedLabel}</div>
        ${notes ? `<div style="color: #374151; margin-top: 4px;">${escapeHtml(notes)}</div>` : ''}
      </td>
    </tr>`;
}

export function buildAccountingDigestEmail(
  changes: AccountingParkingChange[],
  reportDate: Date = new Date(),
  spotPrices?: Map<string, number>
): { subject: string; html: string } {
  const dateLabel = reportDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/Chicago',
  });

  const count = changes.length;
  const countsByType = new Map<string, number>();
  let autoMoveOutCount = 0;

  for (const c of changes) {
    countsByType.set(c.type, (countsByType.get(c.type) || 0) + 1);
    if (isAutoMoveOut(c)) autoMoveOutCount += 1;
  }

  const summaryParts = Array.from(countsByType.entries()).map(
    ([type, n]) => `${n} ${type}${n === 1 ? '' : 's'}`
  );
  if (autoMoveOutCount > 0) {
    summaryParts.push(`${autoMoveOutCount} auto move-out${autoMoveOutCount === 1 ? '' : 's'}`);
  }

  const autoMoveOutBanner =
    autoMoveOutCount > 0
      ? `<div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 12px 14px; margin: 0 0 20px; font-size: 13px; color: #92400e; line-height: 1.5;">
          <strong>Auto move-out notice:</strong> ${autoMoveOutCount === 1 ? '1 termination below was' : `${autoMoveOutCount} terminations below were`} generated automatically because the resident is listed as <strong>Past</strong> in the Directory.
        </div>`
      : '';

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 0; background-color: #f5f5f5;">
  <div style="max-width: 760px; margin: 0 auto; padding: 32px 16px;">
    <div style="background: #ffffff; border-radius: 12px; padding: 32px; box-shadow: 0 2px 8px rgba(0,0,0,0.08);">
      <div style="text-align: center; margin-bottom: 20px;">
        <img src="${LOGO_URL}" alt="Highpoint Living" width="84" style="width: 84px; height: auto;">
      </div>
      <h1 style="color: #111827; margin: 0 0 8px; text-align: center; font-size: 22px;">Daily Parking Changes Summary</h1>
      <p style="color: #6b7280; font-size: 14px; text-align: center; margin: 0 0 24px;">
        ${escapeHtml(dateLabel)} &nbsp;&middot;&nbsp; ${escapeHtml(summaryParts.join(' · '))}
      </p>
      <p style="color: #374151; font-size: 14px; line-height: 1.6; margin: 0 0 20px;">
        Here ${count === 1 ? 'is the parking change' : `are the ${count} parking changes`} submitted through the Parking Manager and synced to the sheet since the last summary (reserved spots are excluded):
      </p>
      ${autoMoveOutBanner}
      <div style="border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse; width: 100%;">
          <thead>
            <tr style="background: #f9fafb; text-align: left;">
              <th style="padding: 10px 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280;">Type</th>
              <th style="padding: 10px 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280;">Tenant</th>
              <th style="padding: 10px 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280;">Space</th>
              <th style="padding: 10px 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280; white-space: nowrap;">Amount Change</th>
              <th style="padding: 10px 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280;">Effective</th>
              <th style="padding: 10px 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280;">Submitted / Notes</th>
            </tr>
          </thead>
          <tbody>
            ${changes.map(c => renderChangeRow(c, spotPrices)).join('')}
          </tbody>
        </table>
      </div>
      <div style="text-align: center; margin: 28px 0 8px;">
        <a href="${APP_URL}/parking" style="display: inline-block; background: #2563eb; color: #ffffff; padding: 12px 26px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 14px;">
          Open Parking Manager
        </a>
      </div>
      <hr style="border: none; border-top: 1px solid #eeeeee; margin: 28px 0 16px;">
      <p style="color: #9ca3af; font-size: 12px; margin: 0; text-align: center;">
        Highpoint Living Hub &bull; Parking and Waitlist Management
      </p>
    </div>
  </div>
</body>
</html>`;

  const subject = `Parking Changes Summary — ${count} ${count === 1 ? 'change' : 'changes'} (${dateLabel})`;
  return { subject, html };
}
