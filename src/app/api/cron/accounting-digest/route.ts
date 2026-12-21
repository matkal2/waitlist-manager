import { NextResponse } from 'next/server';
import { runAccountingDigest } from '@/lib/accounting-digest';

// Called daily at 9:00 AM CST (15:00 UTC) by Vercel Cron (see vercel.json):
// sends one summary email to Accounting if any synced, non-reverted parking changes occurred since the last digest.
export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (process.env.NODE_ENV === 'production' && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await runAccountingDigest();
    return NextResponse.json({
      success: true,
      triggeredAt: new Date().toISOString(),
      source: 'cron',
      ...result,
    });
  } catch (error) {
    console.error('Cron accounting-digest error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to run accounting digest',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
