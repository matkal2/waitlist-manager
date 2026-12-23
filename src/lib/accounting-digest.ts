import { Resend } from 'resend';
import { createClient } from '@supabase/supabase-js';
import {
  buildAccountingDigestEmail,
  isAutoMoveOut,
  type AccountingParkingChange,
} from '@/lib/accounting-digest-email';

const FROM = 'Highpoint Living Hub <noreply@hpvgproperties.com>';
const PARKING_SPREADSHEET_ID = '1w78XH8yuyuoZm_l1PtHIFzXygwEjS56lV0rZwEQvNwM';

export const DEFAULT_ACCOUNTING_RECIPIENTS = [
  'Acomet@hpvgproperties.com',
  'jhutchison@hpvgproperties.com',
];

// Fetches final monthly prices (Import tab column I) keyed by lowercased full space code
export async function fetchSpotPricesFromSheet(): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  const url = `https://docs.google.com/spreadsheets/d/${PARKING_SPREADSHEET_ID}/gviz/tq?tqx=out:json&sheet=Import`;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Failed to fetch Import tab (${response.status})`);
  }
  const text = await response.text();
  const jsonStr = text.replace(/^[^(]*\(/, '').replace(/\);?$/, '');
  const data = JSON.parse(jsonStr);
  const rows = (data?.table?.rows || []).slice(2);

  for (const row of rows) {
    const cells = row?.c;
    if (!cells) continue;
    const type = cells[1]?.v || '';
    if (type.toString().toLowerCase() !== 'parking') continue;
    const fullSpaceCode = (cells[4]?.v?.toString() || cells[4]?.f || '').trim();
    if (!fullSpaceCode) continue;
    const rawPrice = cells[8]?.v;
    const price = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);
    if (!Number.isNaN(price)) {
      prices.set(fullSpaceCode.toLowerCase(), price);
    }
  }

  return prices;
}

export function getAccountingRecipients(): string[] {
  const configured = process.env.ACCOUNTING_DIGEST_RECIPIENTS;
  if (!configured) return DEFAULT_ACCOUNTING_RECIPIENTS;
  const parsed = configured
    .split(',')
    .map(email => email.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_ACCOUNTING_RECIPIENTS;
}

export interface AccountingDigestResult {
  sent: boolean;
  count: number;
  autoMoveOuts: number;
  recipients: string[];
  messageId?: string;
  message: string;
}

// Sends one morning summary email to Accounting for synced, non-reverted parking_changes
// that have not yet been emailed. Sends nothing when there are zero new changes.
export async function runAccountingDigest(): Promise<AccountingDigestResult> {
  const recipients = getAccountingRecipients();

  if (!process.env.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is not configured');
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const { data, error } = await supabase
    .from('parking_changes')
    .select(
      'id, type, tenant_name, tenant_unit, tenant_code, effective_date, primary_space, transfer_to_space, submitter, other_notes, submission_date'
    )
    .eq('synced_to_sheet', true)
    .eq('reverted', false)
    .is('accounting_emailed_at', null)
    .order('submission_date', { ascending: true });

  if (error) {
    throw new Error(`Failed to fetch unsent parking changes: ${error.message}`);
  }

  const changes: AccountingParkingChange[] = data || [];
  if (changes.length === 0) {
    return {
      sent: false,
      count: 0,
      autoMoveOuts: 0,
      recipients,
      message: 'No new parking changes to report',
    };
  }

  let spotPrices: Map<string, number> | undefined;
  try {
    spotPrices = await fetchSpotPricesFromSheet();
  } catch (priceError) {
    console.error('[Accounting digest] Failed to fetch spot prices from Import tab:', priceError);
  }

  const autoMoveOuts = changes.filter(isAutoMoveOut).length;
  const { subject, html } = buildAccountingDigestEmail(changes, new Date(), spotPrices);
  const resend = new Resend(process.env.RESEND_API_KEY);

  const { data: sendData, error: sendError } = await resend.emails.send({
    from: FROM,
    to: recipients,
    subject,
    html,
  });

  if (sendError) {
    throw new Error(`Failed to send accounting digest email: ${sendError.message}`);
  }

  const now = new Date().toISOString();
  const ids = changes.map(c => c.id);
  const { error: updateError } = await supabase
    .from('parking_changes')
    .update({ accounting_emailed_at: now })
    .in('id', ids)
    .is('accounting_emailed_at', null);

  if (updateError) {
    console.error('[Accounting digest] Sent email but failed to stamp accounting_emailed_at:', updateError);
    throw new Error(`Email sent (${sendData?.id || 'unknown'}), but failed to mark rows as emailed: ${updateError.message}`);
  }

  return {
    sent: true,
    count: changes.length,
    autoMoveOuts,
    recipients,
    messageId: sendData?.id,
    message: `Sent accounting digest for ${changes.length} parking change${changes.length === 1 ? '' : 's'}`,
  };
}
