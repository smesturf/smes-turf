import { NextResponse } from "next/server";
import crypto from "crypto";
import nodemailer from "nodemailer";
import { convert12to24, findCourtAvailability } from "../../lib/booking-rules";
import {
  LOYALTY_START_DATE,
  LOYALTY_REWARD,
  LOYALTY_BOOKING_COLUMNS,
  summarizeLoyalty,
  isRewardAvailable,
} from "../../lib/loyalty";

import { supabaseAdmin as supabase } from "../../lib/supabaseAdmin";
import { sendBookingWhatsApp } from "../../lib/whatsappBooking";
import { refundPayment } from "../../lib/razorpayRefund";

// The customer already paid when we get here. If the slot can no longer be given to them,
// refund the payment automatically instead of leaving them charged with no booking.
async function slotTakenResponse(paymentData: any, reason?: string | null) {
  const paymentId = paymentData?.razorpay_payment_id;
  const refund = paymentId ? await refundPayment(paymentId, "Slot no longer available") : { ok: false };
  const why = reason || "This slot was just booked by someone else.";
  return NextResponse.json(
    {
      error: refund.ok
        ? `${why} Your payment has been refunded automatically (it can take 5-7 working days to show in your account).`
        : `${why} We could not refund your payment automatically. Please contact us and we will refund it right away.`,
      refunded: refund.ok,
    },
    { status: 409 }
  );
}

export async function POST(req: Request) {
  try {
    const { paymentData, bookingDetails } = await req.json();

    // 1. CRYPTOGRAPHIC VERIFICATION
    const secret = process.env.RAZORPAY_KEY_SECRET!;

    if (paymentData !== "CHECK_ONLY") {
      const generatedSignature = crypto
        .createHmac("sha256", secret)
        .update(paymentData.razorpay_order_id + "|" + paymentData.razorpay_payment_id)
        .digest("hex");

      if (generatedSignature !== paymentData.razorpay_signature) {
        return NextResponse.json({ error: "Payment verification failed. Invalid Signature." }, { status: 400 });
      }

      const { data: existingOrder } = await supabase
        .from("bookings")
        .select("*")
        .or(`razorpay_order_id.eq.${paymentData.razorpay_order_id},razorpay_payment_id.eq.${paymentData.razorpay_payment_id},booking_reference.eq.${paymentData.razorpay_payment_id}`)
        .limit(1)
        .maybeSingle();

      if (existingOrder) {
        console.info("Duplicate prevented: Order already processed by webhook or client.");
        return NextResponse.json({ success: true, booking: existingOrder });
      }
    }

    // 2. CALCULATE ADJACENT DATES
    const bookingDate = bookingDetails.bookingDate;
    const selectedDate = new Date(bookingDate);

    const prevDate = new Date(selectedDate);
    prevDate.setDate(prevDate.getDate() - 1);
    const prevDateStr = prevDate.toISOString().split("T")[0];

    const nextDate = new Date(selectedDate);
    nextDate.setDate(nextDate.getDate() + 1);
    const nextDateStr = nextDate.toISOString().split("T")[0];

    // 3. FETCH ALL RELEVANT DATA
    const { data: allBookings, error: checkError } = await supabase
      .from("bookings")
      .select("start_time, duration_minutes, booking_type, court_number, booking_date")
      .in("booking_date", [prevDateStr, bookingDate, nextDateStr]);

    const { data: allBlockedSlots } = await supabase
      .from("blocked_slots")
      .select("start_time, duration_minutes, court_number, booking_date")
      .in("booking_date", [prevDateStr, bookingDate, nextDateStr]);

    if (checkError) throw checkError;

    const existingBookings = allBookings?.filter(b => b.booking_date === bookingDate) || [];
    const previousDayBookings = allBookings?.filter(b => b.booking_date === prevDateStr) || [];
    const nextDayBookings = allBookings?.filter(b => b.booking_date === nextDateStr) || [];

    const blockedSlotsData = allBlockedSlots?.filter(b => b.booking_date === bookingDate) || [];
    const previousDayBlockedSlots = allBlockedSlots?.filter(b => b.booking_date === prevDateStr) || [];
    const nextDayBlockedSlots = allBlockedSlots?.filter(b => b.booking_date === nextDateStr) || [];

    // 4. ASSIGN COURT SECURELY
    const availability = findCourtAvailability(
      bookingDetails.startTime,
      Number(bookingDetails.duration),
      bookingDetails.bookingType,
      existingBookings,
      nextDayBookings,
      blockedSlotsData,
      previousDayBookings,
      previousDayBlockedSlots,
      nextDayBlockedSlots
    );

    if (!availability || !availability.isAvailable) {
      return await slotTakenResponse(paymentData, availability?.error);
    }

    // ⚡ 5. BULLETPROOF SERVER-SIDE MATH (Overrides old cached tabs)
    const mins = Number(bookingDetails.duration);
    const cleanEmail = String(bookingDetails.email || "").trim().toLowerCase();

    // Hourly rates come from the admin-controlled settings (falls back to the original rates)
    let rates = { full_hour: 2200, half_hour: 1100 };
    try {
      const { data: priceRow } = await supabase
        .from("site_settings")
        .select("value")
        .eq("key", "pricing")
        .maybeSingle();
      if (priceRow?.value) {
        rates = {
          full_hour: Number(priceRow.value.full_hour) || rates.full_hour,
          half_hour: Number(priceRow.value.half_hour) || rates.half_hour,
        };
      }
    } catch {
      /* keep defaults */
    }

    const basePrice = Math.round(
      (mins / 60) * (bookingDetails.bookingType === "Half Court" ? rates.half_hour : rates.full_hour)
    );

    // 🏷️ Special percentage offer (same rule the booking page uses)
    let specialApplies = false;
    let specialDiscount = 0;
    try {
      const { data: offerRows } = await supabase
        .from("customer_discounts")
        .select("discount_percent, start_date, end_date")
        .ilike("email", cleanEmail)
        .eq("phone", bookingDetails.phone)
        .order("created_at", { ascending: false })
        .limit(1);
      const offer = offerRows?.[0];
      if (offer && bookingDetails.bookingDate >= offer.start_date && bookingDetails.bookingDate <= offer.end_date) {
        specialApplies = true;
        specialDiscount = Math.round((basePrice * Number(offer.discount_percent || 0)) / 100);
      }
    } catch {
      /* no offer */
    }

    // ⚡ Check VIP status + loyalty reward in the backend
    const { data: vipData } = await supabase
      .from("regular_customers")
      .select("id")
      .ilike("email", cleanEmail)
      .eq("phone", bookingDetails.phone)
      .limit(1);

    // Loyalty ₹1000 only applies when no special offer is active (same as the booking page)
    let discount = specialDiscount;
    let loyaltyDiscount = 0; // ✅ saved on the booking so the reward counts as "used"

    if (!specialApplies && vipData && vipData.length > 0) {
      const { data: pastBookings, error: pastError } = await supabase
        .from("bookings")
        .select(LOYALTY_BOOKING_COLUMNS)
        .ilike("email", cleanEmail)
        .eq("phone", bookingDetails.phone)
        .gte("booking_date", LOYALTY_START_DATE);

      if (pastError) {
        // Never give a discount we could not verify
        console.error("Loyalty lookup failed, no loyalty discount applied:", pastError);
      } else {
        const { totalSpend, loyaltyGivenTotal } = summarizeLoyalty(pastBookings, rates);

        // Includes the booking being made now (same rule as the booking page)
        if (isRewardAvailable(totalSpend, basePrice, loyaltyGivenTotal)) {
          loyaltyDiscount = Math.min(LOYALTY_REWARD, basePrice);
          discount = loyaltyDiscount;
        }
      }
    }

    // Force the correct mathematical totals
    const fullTotal = Math.max(0, basePrice - discount);
    const advancePaid = Math.min(200, fullTotal);
    const balanceDue = fullTotal - advancePaid;

    // 6. SECURE SERVER-SIDE DATABASE INSERTION
    const datePart = bookingDetails.bookingDate.replace(/-/g, "");
    const timePart = bookingDetails.startTime.substring(0, 5).replace(":", "");
    const randomTag = Math.floor(1000 + Math.random() * 9000);
    const bookingReference = `SMES-${datePart}-${timePart}-${randomTag}`;

    const { data: insertedData, error } = await supabase.from("bookings").insert([
      {
        booking_reference: bookingReference,
        customer_name: bookingDetails.name,
        phone: bookingDetails.phone,
        email: bookingDetails.email,
        booking_type: bookingDetails.bookingType,
        court_number: availability.court,
        sport: bookingDetails.sport,
        booking_date: bookingDetails.bookingDate,
        start_time: convert12to24(bookingDetails.startTime),
        duration_minutes: Number(bookingDetails.duration),
        total_amount: fullTotal,
        loyalty_discount: loyaltyDiscount, // ✅ NEW: records the ₹1000 reward when given
        advance_amount: advancePaid,
        balance_amount: balanceDue,
        payment_method: "UPI",
        upi_received: advancePaid,
        cash_received: 0,
        payment_completed: balanceDue <= 0,
        payment_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
        payment_status: "paid",
        razorpay_order_id: paymentData.razorpay_order_id || null,
        razorpay_payment_id: paymentData.razorpay_payment_id || null,
      },
    ]).select();

    if (error) {
      console.error("Supabase Database Insert Error:", error);
      // 23P01 = overlapping booking, 23505 = this payment was already saved.
      if (error.code === "23P01" || error.code === "23505") {
        const { data: dup } = await supabase
          .from("bookings")
          .select("*")
          .or(`razorpay_order_id.eq.${paymentData.razorpay_order_id},razorpay_payment_id.eq.${paymentData.razorpay_payment_id}`)
          .limit(1)
          .maybeSingle();
        if (dup) return NextResponse.json({ success: true, booking: dup }); // webhook saved it first
        return await slotTakenResponse(paymentData, null);
      }
      throw error;
    }

    // 7. SEND CONFIRMATION WHATSAPP & EMAIL
    try {
      const [timeStr, ampm] = bookingDetails.startTime.split(" ");
      let [h, m] = timeStr.split(":").map(Number);
      if (ampm === "PM" && h !== 12) h += 12;
      if (ampm === "AM" && h === 12) h = 0;

      const totalMins = h * 60 + m + Number(bookingDetails.duration);
      const endH24 = Math.floor(totalMins / 60) % 24;
      const endM = totalMins % 60;
      const endH12 = endH24 % 12 === 0 ? 12 : endH24 % 12;
      const endAMPM = endH24 >= 12 ? "PM" : "AM";

      const endTime = `${String(endH12).padStart(2, "0")}:${String(endM).padStart(2, "0")} ${endAMPM}`;
      const sanitize = (str: string) => str.replace(/[\n\t]/g, ' ').replace(/\s{2,}/g, ' ').trim();
      const safeTimeFormat = sanitize(`${bookingDetails.startTime} - ${endTime}`);
      const safeName = sanitize(bookingDetails.name);
      const safeSport = sanitize(bookingDetails.sport);

      const waResponse = await sendBookingWhatsApp({
          customerPhone: bookingDetails.phone,
          customerName: safeName,
          email: bookingDetails.email,
          date: bookingDetails.bookingDate,
          time: safeTimeFormat,
          duration: bookingDetails.duration,
          sport: safeSport,
          court: availability.court,
          bookingId: `#${insertedData[0].id}`,
          referenceId: bookingReference,
          totalAmount: fullTotal,
          advanceAmount: advancePaid,
          balanceAmount: balanceDue
      });

      if (waResponse.status >= 400) console.error(`❌ WhatsApp not sent for ${bookingReference}`, waResponse.body);
    } catch(waErr) {
      console.error("❌ Server WA Dispatch Failed", waErr);
    }

    if (bookingDetails.email) {
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: process.env.EMAIL_USER,
          pass: process.env.EMAIL_APP_PASSWORD,
        },
      });

      const mailOptions = {
        from: `"SMES Sports Turf" <${process.env.EMAIL_USER}>`,
        to: bookingDetails.email,
        subject: "🎟️ Your SMES Turf Booking is Confirmed!",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; background-color: #0a0a0a; color: #ffffff; padding: 30px; border-top: 5px solid #a3e635;">
            <h2 style="color: #ffffff; text-transform: uppercase; letter-spacing: 2px;">SMES Sports Academy</h2>
            <p style="color: #a3a3a3; font-size: 14px;">Booking Confirmed</p>

            <div style="background-color: #171717; padding: 20px; border-left: 4px solid #a3e635; margin-top: 25px;">
              <h3 style="margin-top: 0; color: #ffffff;">Hello ${bookingDetails.name},</h3>
              <p style="color: #d4d4d4; line-height: 1.6;">Your turf slot has been successfully locked and verified. Please find your match details below.</p>
            </div>

            <table style="width: 100%; margin-top: 25px; border-collapse: collapse;">
              <tr style="background-color: #171717; border-bottom: 1px solid #262626;">
                <td style="padding: 15px; color: #a3a3a3; text-transform: uppercase; font-size: 12px; letter-spacing: 1px;">Date</td>
                <td style="padding: 15px; font-weight: bold; color: #ffffff; text-align: right;">${new Date(bookingDetails.bookingDate).toLocaleDateString("en-GB")}</td>
              </tr>
              <tr style="background-color: #171717; border-bottom: 1px solid #262626;">
                <td style="padding: 15px; color: #a3a3a3; text-transform: uppercase; font-size: 12px; letter-spacing: 1px;">Kickoff Time</td>
                <td style="padding: 15px; font-weight: bold; color: #ffffff; text-align: right;">${bookingDetails.startTime} (${bookingDetails.duration} Mins)</td>
              </tr>
              <tr style="background-color: #171717; border-bottom: 1px solid #262626;">
                <td style="padding: 15px; color: #a3a3a3; text-transform: uppercase; font-size: 12px; letter-spacing: 1px;">Gross Total</td>
                <td style="padding: 15px; font-weight: bold; color: #ffffff; text-align: right;">₹${fullTotal}</td>
              </tr>
              <tr style="background-color: #171717; border-bottom: 1px solid #262626;">
                <td style="padding: 15px; color: #a3a3a3; text-transform: uppercase; font-size: 12px; letter-spacing: 1px;">Advance Paid</td>
                <td style="padding: 15px; font-weight: bold; color: #a3e635; text-align: right;">₹${advancePaid} (+ ₹5 Fee)</td>
              </tr>
              <tr style="background-color: #171717;">
                <td style="padding: 15px; color: #a3a3a3; text-transform: uppercase; font-size: 12px; letter-spacing: 1px;">Balance Due at Venue</td>
                <td style="padding: 15px; font-weight: bold; color: #ef4444; font-size: 18px; text-align: right;">₹${balanceDue}</td>
              </tr>
            </table>
          </div>
        `,
      };

      await transporter.sendMail(mailOptions).catch(err => console.error("Email dispatch failed:", err));
    }

    return NextResponse.json({ success: true, booking: insertedData[0] });

  } catch (error: any) {
    console.error("Verification Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}