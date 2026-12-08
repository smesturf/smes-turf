// Shared WhatsApp fee-reminder sender (used by the manual button route AND the daily cron route)

export type ReminderStudent = { name: string; phone: string };

const formatPhone = (phone: string) => {
  const cleaned = String(phone || "").replace(/\D/g, "");
  return cleaned.length === 10 ? `91${cleaned}` : cleaned;
};
// Turns Meta's error into a short, readable reason (with a hint for the common ones)
const explainMetaError = (err: any) => {
  const code = err?.code;
  const msg = String(err?.error_user_msg || err?.message || "Meta API error");
  const hint =
    code === 132001 || code === 132000 ? " → template not approved yet (or name/language mismatch)" :
    code === 132015 || code === 132016 ? " → template is paused/disabled in WhatsApp Manager" :
    code === 131053 ? " → QR image link could not be loaded (check FEE_QR_IMAGE_URL is public)" :
    code === 131030 ? " → number not allowed (add it as a test recipient, or the app is not live)" :
    code === 131047 ? " → outside 24h window; only approved templates can be sent" :
    code === 190 ? " → access token expired/invalid (update META_ACCESS_TOKEN)" :
    "";
  return `${msg}${code ? ` [code ${code}]` : ""}${hint}`;
};
const clean = (val: any) => String(val ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();

export async function sendFeeReminders(opts: {
  students: ReminderStudent[];
  month: string;   // e.g. "December 2026"
  fee: number | string;
  dueDay?: number; // e.g. 5
}) {
  const metaPhoneId = process.env.META_PHONE_NUMBER_ID;
  const metaToken = process.env.META_ACCESS_TOKEN;
  const qrImageUrl = process.env.FEE_QR_IMAGE_URL;
  if (!metaPhoneId || !metaToken) throw new Error("Missing Meta credentials");
  if (!qrImageUrl) throw new Error("Missing FEE_QR_IMAGE_URL env variable");

  const metaUrl = `https://graph.facebook.com/v20.0/${metaPhoneId}/messages`;
  const dueText = `${opts.dueDay || 5}th ${String(opts.month || "").split(" ")[0]}`; // "5th December"

  const sendOne = async (s: ReminderStudent) => {
    const res = await fetch(metaUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${metaToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: formatPhone(s.phone),
        type: "template",
        template: {
          name: "fee_reminder_v2",
          language: { code: "en" },
          components: [
            { type: "header", parameters: [{ type: "image", image: { link: qrImageUrl } }] },
            {
              type: "body",
              parameters: [
                { type: "text", text: clean(s.name || "Student") }, // {{1}}
                { type: "text", text: clean(opts.fee) },            // {{2}}
                { type: "text", text: clean(opts.month) },          // {{3}}
                { type: "text", text: clean(dueText) },             // {{4}}
              ],
            },
          ],
        },
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      console.error(`Fee reminder failed for ${s.name}:`, data?.error);
      throw new Error(explainMetaError(data?.error));
    }
  };

  const failed: string[] = [];
  const reasonSet = new Set<string>(); // distinct reasons Meta gave (so you can see WHY it failed)
  let sent = 0;
  for (let i = 0; i < opts.students.length; i += 10) {
    const batch = opts.students.slice(i, i + 10);
    const results = await Promise.allSettled(batch.map(sendOne));
    results.forEach((r, idx) => {
      if (r.status === "fulfilled") sent++;
      else {
        failed.push(batch[idx].name);
        reasonSet.add(String((r.reason as any)?.message || r.reason || "Unknown error"));
      }
    });
  }
  return { sent, failed, reasons: Array.from(reasonSet).slice(0, 3) };
}
