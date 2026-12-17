import { NextResponse } from "next/server";
import { supabaseAdmin as supabase } from "../../lib/supabaseAdmin";

// The booking page used to read `customer_discounts` straight from the browser (anon key).
// If that table has Row Level Security without a public read policy, the page sees no offer
// while the payment APIs (service role) do, so the discount never shows. This route reads it
// on the server, exactly like /api/create-order and /api/verify-booking do.
export async function POST(req: Request) {
  try {
    const { email, phone } = await req.json();
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanPhone = String(phone || "").trim();

    if (!cleanEmail.includes("@") || !/^\d{10}$/.test(cleanPhone)) {
      return NextResponse.json({ offer: null });
    }

    const { data, error } = await supabase
      .from("customer_discounts")
      .select("discount_percent, start_date, end_date, reason")
      .ilike("email", cleanEmail)
      .eq("phone", cleanPhone)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error) {
      console.error("Special offer lookup failed:", error);
      return NextResponse.json({ offer: null });
    }

    return NextResponse.json({ offer: data && data.length > 0 ? data[0] : null });
  } catch (err) {
    console.error("check-offer failed:", err);
    return NextResponse.json({ offer: null });
  }
}
