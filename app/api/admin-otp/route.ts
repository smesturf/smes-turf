import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'crypto';
import { getStaffUser } from '../../lib/serverAuth';
import nodemailer from 'nodemailer';
import { whatsappRecipients, staffIdFromEmail, staffNameFromId } from '../../lib/otpRecipients';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY! 
);

const OTP_TTL_MINUTES = 10;
const GENERATE_COOLDOWN_SECONDS = 30; // minimum gap between two OTP requests
const MAX_WRONG_ATTEMPTS = 5; // wrong guesses before live codes are destroyed

// Every wrong guess counts against all live codes; after 5 they are deleted and a new one is needed.
// (Best effort: needs the `attempts` column from the SQL file, otherwise it quietly does nothing.)
async function registerWrongGuess() {
  try {
    const cutoff = new Date(Date.now() - OTP_TTL_MINUTES * 60 * 1000).toISOString();
    const { data } = await supabase.from('admin_otps').select('id, attempts').gte('created_at', cutoff);
    for (const row of data || []) {
      const next = (row.attempts || 0) + 1;
      if (next >= MAX_WRONG_ATTEMPTS) await supabase.from('admin_otps').delete().eq('id', row.id);
      else await supabase.from('admin_otps').update({ attempts: next }).eq('id', row.id);
    }
  } catch {
    /* ignore */
  }
}

// One-time use + expires after 10 minutes
async function consumeOtp(inputOtp: unknown): Promise<boolean> {
  if (typeof inputOtp !== 'string' || !/^\d{6}$/.test(inputOtp)) return false;
  const cutoff = new Date(Date.now() - OTP_TTL_MINUTES * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from('admin_otps')
    .select('id')
    .eq('otp_code', inputOtp)
    .gte('created_at', cutoff)
    .order('created_at', { ascending: false })
    .limit(1);

  if (error || !data || data.length === 0) {
    await registerWrongGuess();
    return false;
  }
  await supabase.from('admin_otps').delete().eq('id', data[0].id);
  return true;
}

// What each OTP request is for (shown in the email so admins know exactly what is being changed)
const ACTION_INFO: Record<string, { title: string; summary: string; color: string }> = {
  cancel_refund: {
    title: 'BOOKING CANCELLED — WITH REFUND',
    summary: 'A booking is being cancelled and deleted. A refund will be returned to the customer.',
    color: '#ef4444',
  },
  cancel_no_refund: {
    title: 'BOOKING CANCELLED — NO REFUND',
    summary: 'A booking is being cancelled and deleted. No refund will be issued.',
    color: '#ef4444',
  },
  reschedule: {
    title: 'BOOKING RESCHEDULED / MODIFIED',
    summary: 'A booking is being moved to a new date, time or court, or its duration / amount is being changed.',
    color: '#f59e0b',
  },
  extend: {
    title: 'BOOKING EXTENDED',
    summary: 'Extra time is being added to a booking.',
    color: '#f59e0b',
  },
  update_settings: {
    title: 'PRICING / ACADEMY HOURS CHANGE',
    summary: 'Turf prices and/or the hours blocked for the academy are being changed for customers.',
    color: '#a3e635',
  },
};

// ==========================================
// WhatsApp alerts (Meta templates: smes_turf_change_request + smes_turf_otp)
// ==========================================
// {{2}} in smes_turf_change_request: "<requester> has requested to {{2}} for the booking {{3}}"
const ACTION_VERB: Record<string, string> = {
  cancel_refund: 'cancel (with refund)',
  cancel_no_refund: 'cancel (no refund)',
  reschedule: 'reschedule',
  extend: 'extend',
  upgrade_full: 'upgrade to Full Court',
  update_settings: 'change pricing / academy hours',
};

const waClean = (v: unknown, max = 600) =>
  String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, max);

// Sends the "change request" message and then the OTP message to Abhay + the person who requested it
// (just Abhay if Abhay is the requester).
// Never throws: returns how many numbers got both messages, so the email OTP still works as a backup.
async function sendWhatsAppOtp(opts: { to: string[]; otp: string; requestedBy: string; actionType: string; rows: { label: string; value: string }[] }) {
  const phoneId = process.env.META_PHONE_NUMBER_ID;
  const token = process.env.META_ACCESS_TOKEN;
  const numbers = Array.from(new Set(opts.to));
  if (!phoneId || !token || numbers.length === 0) {
    console.error('WhatsApp OTP skipped: missing META_PHONE_NUMBER_ID / META_ACCESS_TOKEN / recipients');
    return 0;
  }

  const metaUrl = `https://graph.facebook.com/v20.0/${phoneId}/messages`;
  const post = async (to: string, template: any) => {
    const res = await fetch(metaUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error?.message || 'Meta API error');
    }
  };

  const summary =
    opts.rows
      .filter((r) => r.label !== 'Requested by')
      .map((r) => `${r.label}: ${r.value}`)
      .join(' | ') || 'details not available';

  const results = await Promise.allSettled(
    numbers.map(async (to) => {
      // 1) who is asking for what
      await post(to, {
        name: 'smes_turf_change_request',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: waClean(opts.requestedBy || 'Staff', 80) }, // {{1}}
              { type: 'text', text: waClean(ACTION_VERB[opts.actionType] || 'make a change', 80) }, // {{2}}
              { type: 'text', text: waClean(summary) }, // {{3}}
            ],
          },
        ],
      });
      // 2) the code itself (authentication template with the Copy code button)
      await post(to, {
        name: 'smes_turf_otp',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: opts.otp }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: opts.otp }] },
        ],
      });
    })
  );
  results.forEach((r) => {
    if (r.status === 'rejected') console.error('WhatsApp OTP failed:', r.reason);
  });
  return results.filter((r) => r.status === 'fulfilled').length;
}

const esc = (v: unknown) =>
  String(v ?? '')
    .slice(0, 300)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const SLOT_RE = /^(0[5-9]|1[0-2]):(00|30) (AM|PM)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanPricing(p: any) {
  if (!p) return null;
  const out: Record<string, number> = {};
  for (const k of ['full_hour', 'full_regular', 'half_hour', 'half_regular']) {
    const n = Number(p[k]);
    if (!Number.isInteger(n) || n <= 0 || n > 100000) return null;
    out[k] = n;
  }
  return out;
}

function cleanAcademy(a: any) {
  if (!a || typeof a.enabled !== 'boolean') return null;
  if (typeof a.start_date !== 'string' || !DATE_RE.test(a.start_date)) return null;
  if (!Array.isArray(a.days) || !Array.isArray(a.slots)) return null;
  const days = Array.from(new Set(a.days.map(Number)));
  if (days.some((d: any) => !Number.isInteger(d) || d < 0 || d > 6)) return null;
  const slots = Array.from(new Set(a.slots)) as string[];
  if (slots.length > 40 || slots.some((s) => typeof s !== 'string' || !SLOT_RE.test(s))) return null;
  return { enabled: a.enabled, start_date: a.start_date, days, slots };
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    // 🔐 Every action needs a logged-in staff member (before this, anyone could call it)
    const staffUser = await getStaffUser(req, body.accessToken);
    if (!staffUser) {
      return NextResponse.json({ success: false, message: 'Please log in again.' }, { status: 401 });
    }

    // Action 1: Generate & Send OTP
    if (body.action === 'generate') {

      // Slow-down: no new code within 30 seconds of the last one
      const { data: lastOtp } = await supabase
        .from('admin_otps')
        .select('created_at')
        .order('created_at', { ascending: false })
        .limit(1);
      if (lastOtp?.[0]?.created_at && Date.now() - new Date(lastOtp[0].created_at).getTime() < GENERATE_COOLDOWN_SECONDS * 1000) {
        return NextResponse.json(
          { success: false, message: `Please wait ${GENERATE_COOLDOWN_SECONDS} seconds before requesting another code.` },
          { status: 429 }
        );
      }

      const otpCode = String(randomInt(100000, 1000000)); // cryptographically secure
      const info = ACTION_INFO[String(body.actionType)] || {
        title: 'ADMIN ACTION',
        summary: 'A protected action was started from the Command Center.',
        color: '#ef4444',
      };

      // Work out WHO is asking from their login token (can't be faked from the browser).
      // Unknown / missing token -> only Abhay gets the WhatsApp OTP.
      let requesterId: string | null = null;
      if (typeof body.accessToken === 'string' && body.accessToken) {
        const { data: userData } = await supabase.auth.getUser(body.accessToken);
        requesterId = staffIdFromEmail(userData?.user?.email);
      }
      // Name shown in the email + WhatsApp: the verified login name wins, with the role the page sent
      // (e.g. "Ravi (Sub-Admin)"). If the token is missing we fall back to whatever the page sent.
      const clientLabel = waClean(body.requestedBy || 'Staff', 80);
      const verifiedName = staffNameFromId(requesterId);
      const roleMatch = clientLabel.match(/\(([^)]+)\)\s*$/);
      const requestedBy = verifiedName
        ? waClean(roleMatch ? `${verifiedName} (${roleMatch[1]})` : verifiedName, 80)
        : clientLabel;

      // Detail rows sent by the admin page (customer, date, time, refund, etc.)
      const pageRows: { label: string; value: string }[] = Array.isArray(body.details)
        ? body.details
            .filter((r: any) => r && typeof r.label === 'string' && typeof r.value === 'string')
            .slice(0, 20)
        : [];
      // Always show WHO is making the change at the top of the email.
      // (Replaces the old hardcoded "Requested by: Sub-Admin" row from the sub-admin page.)
      const emailRows: { label: string; value: string }[] = [
        { label: 'Requested by', value: requestedBy },
        ...pageRows.filter((r) => r.label !== 'Requested by'),
      ];
      // WhatsApp builds its own "who" text, so it gets the rows without "Requested by".
      const rows = pageRows;

      const detailsHtml = emailRows.length
        ? `<table style="width:100%; border-collapse:collapse; margin:16px 0; font-size:13px;">
            ${emailRows
              .map(
                (r) => `<tr>
                  <td style="padding:8px 10px; border:1px solid #262626; color:#a3a3a3; width:38%; vertical-align:top;">${esc(r.label)}</td>
                  <td style="padding:8px 10px; border:1px solid #262626; color:#ffffff; font-weight:bold;">${esc(r.value)}</td>
                </tr>`
              )
              .join('')}
          </table>`
        : '';

      const requestedAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

      // Tidy up expired codes
      await supabase
        .from('admin_otps')
        .delete()
        .lt('created_at', new Date(Date.now() - OTP_TTL_MINUTES * 60 * 1000).toISOString());

      // 1. Save it to Supabase
      const { error: dbError } = await supabase
        .from('admin_otps')
        .insert([{ otp_code: otpCode }]);
        
      if (dbError) throw new Error("Failed to save OTP to database");

      // 2. Setup Nodemailer
      const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: {
          user: process.env.EMAIL_USERS, // This MUST be sports@smesturf.com
          pass: process.env.EMAIL_PASSWORD, // This MUST be the 16-digit App Password
        },
      });

      // 3. Send to all three admins (email) AND on WhatsApp to Abhay + the requester, in parallel
      const waTo = whatsappRecipients(requesterId);
      const emailPromise = transporter.sendMail({
        from: '"SMES Command Center" <sports@smesturf.com>', 
        to: "abhayispilot@gmail.com, anandsk551@gmail.com, rootdesign2019@gmail.com", // Multiple recipients
        subject: `🔒 OTP ${otpCode} — ${info.title} — by ${requestedBy}`,
        // Plain-text version (shown by some mail apps) — the code sits on its own line for easy copying
        text:
          `${info.title}\n${info.summary}\n\n` +
          emailRows.map((r) => `${r.label}: ${r.value}`).join('\n') +
          `\n\nRequested: ${requestedAt} (IST)\n\nOTP:\n${otpCode}\n\nThis code expires in ${OTP_TTL_MINUTES} minutes.`,
        html: `
          <div style="font-family: monospace; background: #0a0a0a; color: #fff; padding: 30px; border: 1px solid #333;">
            <h2 style="color: ${info.color}; margin-top: 0;">⚠️ ${esc(info.title)}</h2>
            <p style="color: #d4d4d4;">${esc(info.summary)}</p>
            ${detailsHtml}
            <p style="color: #666; font-size: 12px; margin: 0 0 16px;">Requested: ${esc(requestedAt)} (IST)</p>
            <p style="color: #a3a3a3;">To authorize this action, enter the following One-Time Password:</p>
            <div style="background: #171717; padding: 20px; font-size: 34px; font-weight: bold; text-align: center; border: 1px solid #262626; margin: 20px 0;">
              <span style="-webkit-user-select: all; user-select: all; color: #ffffff;">${otpCode}</span>
            </div>
            <p style="color: #a3a3a3; font-size: 12px;">📋 To copy: double-tap the code above, then tap <b>Copy</b>. In the admin panel, tap <b>Paste code from clipboard</b>.</p>
            <p style="color: #a3a3a3; font-size: 12px;">This code expires in ${OTP_TTL_MINUTES} minutes.</p>
            <p style="color: #666; font-size: 12px;">If you did not request this, do not share the code and please secure your admin panel immediately.</p>
          </div>
        `,
      });

      const [emailRes, waCount] = await Promise.all([
        emailPromise.then(() => true).catch((e) => { console.error('OTP email failed:', e); return false; }),
        sendWhatsAppOtp({ to: waTo, otp: otpCode, requestedBy, actionType: String(body.actionType), rows }),
      ]);
      // The OTP only counts as sent if at least one channel delivered it
      if (!emailRes && waCount === 0) throw new Error('OTP could not be delivered by email or WhatsApp');

      return NextResponse.json({ success: true, message: 'OTP Sent', email: emailRes, whatsapp: waCount });
    }

    // Action 2: Verify the OTP (used by booking actions)
    if (body.action === 'verify') {
      const ok = await consumeOtp(body.otp);
      if (!ok) return NextResponse.json({ success: false, message: 'Invalid or expired OTP' });
      return NextResponse.json({ success: true, message: 'Authorized' });
    }

    // Action 3: Save turf pricing / academy hours — the OTP is checked HERE on the server
    if (body.action === 'save_settings') {
      const pricing = cleanPricing(body.pricing);
      const academy = cleanAcademy(body.academy);
      if (!pricing || !academy) {
        return NextResponse.json({ success: false, message: 'Invalid settings values' }, { status: 400 });
      }

      const ok = await consumeOtp(body.otp);
      if (!ok) return NextResponse.json({ success: false, message: 'Invalid or expired OTP' });

      const now = new Date().toISOString();
      const { error } = await supabase.from('site_settings').upsert(
        [
          { key: 'pricing', value: pricing, updated_at: now },
          { key: 'academy_hours', value: academy, updated_at: now },
        ],
        { onConflict: 'key' }
      );
      if (error) throw new Error('Failed to save settings: ' + error.message);

      return NextResponse.json({ success: true, message: 'Settings saved' });
    }

    return NextResponse.json({ success: false, message: 'Invalid action' }, { status: 400 });

  } catch (error) {
    console.error("OTP API Error:", error);
    return NextResponse.json({ success: false, message: 'Internal Server Error' }, { status: 500 });
  }
}