import { NextResponse } from "next/server";
import { getStaffUser } from "../../lib/serverAuth";
import { sendBookingWhatsApp } from "../../lib/whatsappBooking";

// 🔐 Only a logged-in staff member may call this (the admin/subadmin "resend" buttons).
// The booking flow itself calls sendBookingWhatsApp() directly on the server.
export async function POST(req: Request) {
  const user = await getStaffUser(req);
  if (!user) return NextResponse.json({ error: "Not authorised" }, { status: 401 });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const result = await sendBookingWhatsApp(body);
  return NextResponse.json(result.body, { status: result.status });
}
