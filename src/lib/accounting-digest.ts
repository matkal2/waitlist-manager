import { Resend } from 'resend';
import { createClient } from '@supabase/supabase-js';
import {
  buildAccountingDigestEmail,
  isAutoMoveOut,
  type AccountingParkingChange,
} from '@/lib/accounting-digest-email';

const FROM = 'Highpoint Living Hub <noreply@hpvgproperties.com>';

export const DEFAULT_ACCOUNTING_RECIPIENTS = [
  'Acomet@hpvgproperties.com',
  'jhutchison@hpvgproperties.com',
];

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

  const autoMoveOuts = changes.filter(isAutoMoveOut).length;
  const { subject, html } = buildAccountingDigestEmail(changes);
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
