// SERVER-ONLY: automatic refund for a payment that was captured but could not be turned into a booking
// (for example the slot was taken a few seconds earlier by someone else).
import Razorpay from "razorpay";

export async function refundPayment(paymentId: string, reason: string): Promise<{ ok: boolean; refundId?: string }> {
  try {
    const rz = new Razorpay({
      key_id: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID!,
      key_secret: process.env.RAZORPAY_KEY_SECRET!,
    });
    const refund: any = await (rz.payments as any).refund(paymentId, {
      speed: "optimal",
      notes: { reason },
    });
    console.info(`Auto-refund started for ${paymentId}: ${refund?.id}`);
    return { ok: true, refundId: refund?.id };
  } catch (e: any) {
    // Razorpay answers with an error if the payment was already refunded; treat that as fine.
    const msg = JSON.stringify(e?.error || e?.message || e);
    if (/already.*refund|fully refunded/i.test(msg)) return { ok: true };
    console.error(`⚠️ AUTO-REFUND FAILED for payment ${paymentId} — refund it manually in the Razorpay dashboard.`, msg);
    return { ok: false };
  }
}
