// Shared WhatsApp fee-reminder sender (used by the manual button route AND the daily cron route)

export type ReminderStudent = { name: string; phone: string };

const formatPhone = (phone: string) => {
  const cleaned = String(phone || "").replace(/\D/g, "");
  return cleaned.length === 10 ? `91${cleaned}` : cleaned;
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
      throw new Error(data?.error?.message || "Meta API error");
    }
  };

  const failed: string[] = [];
  let sent = 0;
  for (let i = 0; i < opts.students.length; i += 10) {
    const batch = opts.students.slice(i, i + 10);
    const results = await Promise.allSettled(batch.map(sendOne));
    results.forEach((r, idx) => (r.status === "fulfilled" ? sent++ : failed.push(batch[idx].name)));
  }
  return { sent, failed };
}
