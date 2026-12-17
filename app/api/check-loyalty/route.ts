import { NextResponse } from "next/server";
import { supabaseAdmin as supabase } from "../../lib/supabaseAdmin";
import { LOYALTY_START_DATE, LOYALTY_BOOKING_COLUMNS, summarizeLoyalty } from "../../lib/loyalty";

// Server-side VIP + loyalty lookup for the booking page. The browser (anon key) can be blocked
// by Row Level Security on regular_customers / bookings, which made VIP silently disappear.
// This uses the same service-role client and the same maths as /api/create-order.
export async function POST(req: Request) {
  const none = { isRegularVIP: false, totalSpend: 0, loyaltyGivenTotal: 0 };
  try {
    const { email, phone } = await req.json();
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanPhone = String(phone || "").trim();

    if (!cleanEmail.includes("@") || !/^\d{10}$/.test(cleanPhone)) {
      return NextResponse.json(none);
    }

    const { data: vipRows, error: vipError } = await supabase
      .from("regular_customers")
      .select("id")
      .ilike("email", cleanEmail)
      .eq("phone", cleanPhone)
      .limit(1);

    if (vipError) {
      console.error("VIP lookup failed:", vipError);
      return NextResponse.json(none);
    }
    if (!vipRows || vipRows.length === 0) return NextResponse.json(none);

    // Live hourly rates set by admin (same lookup as create-order)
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

    const { data: bookings, error: bookingError } = await supabase
      .from("bookings")
      .select(LOYALTY_BOOKING_COLUMNS)
      .ilike("email", cleanEmail)
      .eq("phone", cleanPhone)
      .gte("booking_date", LOYALTY_START_DATE);

    if (bookingError) {
      console.error("Loyalty bookings lookup failed:", bookingError);
      return NextResponse.json({ ...none, isRegularVIP: true });
    }

    const { totalSpend, loyaltyGivenTotal } = summarizeLoyalty(bookings, rates);
    return NextResponse.json({ isRegularVIP: true, totalSpend, loyaltyGivenTotal });
  } catch (err) {
    console.error("check-loyalty failed:", err);
    return NextResponse.json(none);
  }
}
