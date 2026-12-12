import { NextResponse } from "next/server";
import Razorpay from "razorpay";
import { createClient } from "@supabase/supabase-js";
import { findCourtAvailability } from "../../lib/booking-rules";

// Initialize Server Supabase
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const razorpay = new Razorpay({
  key_id: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID!,
  key_secret: process.env.RAZORPAY_KEY_SECRET!,
});

// Loyalty rules (keep in sync with the booking page and /api/verify-booking)
const LOYALTY_START_DATE = "2026-09-21";
const LOYALTY_STEP = 11000;
const LOYALTY_REWARD = 1000;

export async function POST(req: Request) {
  try {
    const {
      bookingDate, startTime, duration, bookingType, amount,
      totalAmount, name, phone, email, sport
      // (the page also sends loyaltyDiscount, but we never trust it: eligibility is rebuilt below)
    } = await req.json();

    // ---------------------------------------------------------------
    // 🔒 Never trust the browser for money: rebuild the price on the server
    // ---------------------------------------------------------------
    const mins = Number(duration);
    if (![60, 90, 120, 150, 180].includes(mins) || !["Full Court", "Half Court"].includes(bookingType)) {
      return NextResponse.json({ error: "Invalid booking details. Please refresh and try again." }, { status: 400 });
    }

    const cleanEmail = String(email || "").trim().toLowerCase();

    // Live hourly rates set by admin (falls back to the original rates)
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

    const baseAmount = Math.round((mins / 60) * (bookingType === "Half Court" ? rates.half_hour : rates.full_hour));

    // Special percentage offer (same lookup the booking page does)
    let offerCheckOk = true;
    let specialDiscount = 0;
    let offerApplies = false;
    try {
      const { data: offerRows, error: offerError } = await supabase
        .from("customer_discounts")
        .select("discount_percent, start_date, end_date")
        .ilike("email", cleanEmail)
        .eq("phone", phone)
        .order("created_at", { ascending: false })
        .limit(1);
      if (offerError) throw offerError;
      const offer = offerRows?.[0];
      if (offer && bookingDate >= offer.start_date && bookingDate <= offer.end_date) {
        offerApplies = true;
        specialDiscount = Math.round((baseAmount * Number(offer.discount_percent || 0)) / 100);
      }
    } catch {
      offerCheckOk = false; // can't verify offers right now → skip the strict total check
    }

    // 👑 Loyalty reward eligibility (only matters when no special offer applies)
    let loyaltyCheckOk = true;
    let loyaltyEligible = false;
    if (offerCheckOk && !offerApplies) {
      try {
        const { data: vipRows, error: vipError } = await supabase
          .from("regular_customers")
          .select("id")
          .ilike("email", cleanEmail)
          .eq("phone", phone)
          .limit(1);
        if (vipError) throw vipError;

        if (vipRows && vipRows.length > 0) {
          const { data: pastRows, error: pastError } = await supabase
            .from("bookings")
            .select("duration_minutes, booking_type, total_amount, loyalty_discount, booking_status")
            .ilike("email", cleanEmail)
            .eq("phone", phone)
            .gte("booking_date", LOYALTY_START_DATE);
          if (pastError) throw pastError;

          let totalSpend = 0;
          let loyaltyGivenTotal = 0;
          (pastRows || []).forEach((b: any) => {
            // Cancelled bookings don't count toward spend, and their reward is given back
            if (String(b.booking_status || "").toLowerCase().includes("cancel")) return;

            const m = b.duration_minutes || 60;
            const rate = b.booking_type === "Half Court" ? rates.half_hour : rates.full_hour;
            let pastBase = Math.round((m / 60) * rate);
            if (b.total_amount !== null && b.total_amount !== undefined && b.total_amount > pastBase) {
              pastBase = b.total_amount;
            }
            totalSpend += pastBase;
            loyaltyGivenTotal += Number(b.loyalty_discount || 0);
          });

          // Includes the booking being made now (same rule as the booking page)
          const earned = Math.floor((totalSpend + baseAmount - 1) / LOYALTY_STEP);
          const used = Math.floor(loyaltyGivenTotal / LOYALTY_REWARD);
          loyaltyEligible = earned > used;
        }
      } catch {
        loyaltyCheckOk = false; // can't verify loyalty right now → accept either total
      }
    }

    const loyaltyTotal = Math.max(0, baseAmount - LOYALTY_REWARD);

    let expectedTotals: number[];
    if (offerApplies) {
      expectedTotals = [Math.max(0, baseAmount - specialDiscount)];
    } else if (!loyaltyCheckOk) {
      expectedTotals = [baseAmount, loyaltyTotal];
    } else {
      expectedTotals = [loyaltyEligible ? loyaltyTotal : baseAmount];
    }

    if (offerCheckOk && !expectedTotals.includes(Number(totalAmount))) {
      return NextResponse.json(
        { error: "Prices have been updated. Please refresh the page and try again." },
        { status: 409 }
      );
    }

    const expectedAdvance = Number(totalAmount) > 0 ? Math.min(200, Number(totalAmount)) + 5 : 0;
    if (Number(amount) !== expectedAdvance || expectedAdvance <= 0) {
      return NextResponse.json(
        { error: "Payment amount mismatch. Please refresh the page and try again." },
        { status: 409 }
      );
    }

    const selectedDate = new Date(bookingDate);
    const prevDate = new Date(selectedDate);
    prevDate.setDate(prevDate.getDate() - 1);
    const prevDateStr = prevDate.toISOString().split("T")[0];

    const nextDate = new Date(selectedDate);
    nextDate.setDate(nextDate.getDate() + 1);
    const nextDateStr = nextDate.toISOString().split("T")[0];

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

    const availability = findCourtAvailability(
      startTime,
      Number(duration),
      bookingType,
      existingBookings,
      nextDayBookings,
      blockedSlotsData,
      previousDayBookings,
      previousDayBlockedSlots,
      nextDayBlockedSlots
    ) ?? { isAvailable: false, error: "Availability check failed" };

    if (!availability.isAvailable) {
      return NextResponse.json({ error: availability.error }, { status: 409 });
    }

    const options = {
      amount: amount * 100,
      currency: "INR",
      receipt: `rcpt_${Date.now()}`,
      notes: {
        name,
        phone,
        email,
        sport,
        bookingType,
        bookingDate,
        startTime,
        duration: String(duration),
        totalAmount: String(totalAmount),
      },
    };

    const order = await razorpay.orders.create(options);
    return NextResponse.json(order);

  } catch (error: any) {
    console.error("Order Creation Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}