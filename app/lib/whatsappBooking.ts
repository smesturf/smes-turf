// SERVER-ONLY: sends the booking WhatsApp messages (customer + staff alerts).
// Called directly by /api/verify-booking and the Razorpay webhook, and through the
// login-protected /api/whatsapp route for the admin "resend" buttons.
import { STAFF_WHATSAPP } from "./otpRecipients";

export type WhatsAppResult = { status: number; body: any };

export async function sendBookingWhatsApp(body: any): Promise<WhatsAppResult> {
  try {
    // Destructure all required variables from the frontend payload
    const {
      customerPhone, customerName, email, date, time, duration, 
      court, sport, bookingId, referenceId, totalAmount, 
      advanceAmount, balanceAmount
    } = body;

    const metaPhoneId = process.env.META_PHONE_NUMBER_ID;
    const metaToken = process.env.META_ACCESS_TOKEN;
    const adminNumber = process.env.ADMIN_WHATSAPP_NUMBER;
    const ownerNumber = process.env.OWNER_WHATSAPP_NUMBER;
    const subAdminNumber = process.env.SUB_ADMIN_WHATSAPP_NUMBER;
    // Ullas also gets every booking alert. Env var overrides; falls back to the number in otpRecipients.
    const ullasNumber = process.env.ULLAS_WHATSAPP_NUMBER || STAFF_WHATSAPP.ullas;

    // Failsafe check for critical credentials
    if (!metaPhoneId || !metaToken) {
      return { status: 500, body: { error: "Server Configuration Error: Missing Meta Credentials" } };
    }

    // Helper to format phone numbers (removes spaces/symbols, adds 91 for India)
    const formatPhone = (phone: string) => {
      if (!phone) return "";
      let cleaned = phone.replace(/\D/g, "");
      return cleaned.length === 10 ? `91${cleaned}` : cleaned;
    };

    // ⚡ META'S ULTIMATE CLEANER: Forces all variables into a safe, flat string
    const clean = (val: any) => String(val || "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();

    const metaUrl = `https://graph.facebook.com/v20.0/${metaPhoneId}/messages`;

    // ⚡ DYNAMIC CRICKET WARNING INJECTION
    const customerSportText = sport === "Cricket"
      ? `${sport} (${court}) - *NOTE: All equipment provided EXCEPT tennis balls. Please bring your own!*`
      : `${sport} (${court})`;

    // --- 1. CUSTOMER MESSAGE PROMISE (smes_turf template) ---
    const sendCustomerMessage = fetch(metaUrl, {
      method: "POST",
      headers: { "Authorization": `Bearer ${metaToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: formatPhone(customerPhone),
        type: "template",
        template: {
          name: "smes_turf", 
          language: { code: "en" },
          components: [{
            type: "body",
            parameters: [
              { type: "text", text: clean(customerName || "Guest") },
              { type: "text", text: clean(date || "N/A") },
              { type: "text", text: clean(time || "N/A") },
              { type: "text", text: clean(customerSportText) }, // ⚡ INJECTED HERE
              { type: "text", text: clean(bookingId) },
              { type: "text", text: clean(referenceId) },
              { type: "text", text: clean(totalAmount) },
              { type: "text", text: clean(advanceAmount) },
              { type: "text", text: clean(balanceAmount) },
            ],
          }],
        },
      }),
    });

    // --- 2. STAFF MESSAGE PROMISE HELPER (admin_booking_alert template) ---
    const sendStaffAlert = (targetPhone: string) => fetch(metaUrl, {
      method: "POST",
      headers: { "Authorization": `Bearer ${metaToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: formatPhone(targetPhone),
        type: "template",
        template: {
          name: "admin_booking_alert", 
          language: { code: "en" },
          components: [{
            type: "body",
            parameters: [
              { type: "text", text: clean(customerName || "Guest") }, // {{1}}
              { type: "text", text: clean(customerPhone || "N/A") },  // {{2}}
              { type: "text", text: clean(email || "N/A") },          // {{3}}
              { type: "text", text: clean(date || "N/A") },           // {{4}}
              { type: "text", text: clean(time || "N/A") },           // {{5}}
              { type: "text", text: clean(duration || "60") },        // {{6}}
              { type: "text", text: clean(sport || "N/A") },          // {{7}}
              { type: "text", text: clean(court || "N/A") },          // {{8}}
              { type: "text", text: clean(totalAmount || "0") },      // {{9}}
              { type: "text", text: clean(advanceAmount || "0") },    // {{10}}
              { type: "text", text: clean(balanceAmount || "0") },    // {{11}}
              { type: "text", text: clean(`${bookingId || ""} | ${referenceId || ""}`) }, // {{12}}
            ],
          }],
        },
      }),
    });

    // --- 3. EXECUTE ALL 5 REQUESTS CONCURRENTLY ---
    const [customerRes, adminRes, subAdminRes, ownerRes, ullasRes] = await Promise.allSettled([
      customerPhone ? sendCustomerMessage : Promise.resolve(null),
      adminNumber ? sendStaffAlert(adminNumber) : Promise.resolve(null),
      subAdminNumber ? sendStaffAlert(subAdminNumber) : Promise.resolve(null),
      ownerNumber ? sendStaffAlert(ownerNumber) : Promise.resolve(null),
      ullasNumber ? sendStaffAlert(ullasNumber) : Promise.resolve(null)
    ]);

    // --- 4. ERROR LOGGING & RESPONSE ---
    let isCustomerSuccess = false;
    let customerError = null;

    if (customerRes.status === "fulfilled" && customerRes.value) {
      const data = await customerRes.value.json();
      if (customerRes.value.ok) {
        isCustomerSuccess = true;
      } else {
        customerError = data.error?.message;
        console.error("Customer Meta API Error:", data.error);
      }
    } else if (customerRes.status === "rejected") {
      console.error("Customer Fetch Error:", customerRes.reason);
    }

    // (Optional) Debugging logs for Vercel if any staff messages fail
    const checkStaffResponse = async (res: any, role: string) => {
        if (res.status === "fulfilled" && res.value && !res.value.ok) {
            const data = await res.value.json();
            console.error(`${role} Meta API Error:`, data.error);
        }
    };
    
    await checkStaffResponse(adminRes, "Admin");
    await checkStaffResponse(subAdminRes, "Sub-Admin");
    await checkStaffResponse(ownerRes, "Owner");
    await checkStaffResponse(ullasRes, "Ullas");

    return {
      status: 200,
      body: { success: true, metaSent: isCustomerSuccess, metaError: customerError },
    };

  } catch (error) {
    console.error("WhatsApp Route Fatal Error:", error);
    return { status: 500, body: { error: "Internal Server Error" } };
  }
}