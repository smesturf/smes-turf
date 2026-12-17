// Pause / resume one month for a student (admin, sub-admin and coach screens)
import { supabase } from "./supabase";
import { getCurrentStaff } from "./staff";
import { logAudit } from "./audit";
import { PAUSED_METHOD, monthLabelOf } from "./staffShared";

type Student = { id: string | number; name: string };

export async function pauseStudentMonth(student: Student, ym: string, reload: () => unknown) {
  if (!window.confirm(`Pause ${student.name} for ${monthLabelOf(ym)}?\n\nNo fee will be due and no reminders will be sent for that month.`)) return;
  const { data: existing, error: findError } = await supabase
    .from("student_payments").select("id,status").eq("student_id", student.id).eq("month_year", ym).limit(1);
  if (findError) { alert(`Database Error: ${findError.message}`); return; }
  if (existing?.[0]?.status === "settled") { alert("This month is already paid, so it can't be paused."); reload(); return; }

  const payload = { status: "not_enrolled", amount_paid: 0, payment_method: PAUSED_METHOD };
  const { error } = existing?.[0]
    ? await supabase.from("student_payments").update(payload).eq("id", existing[0].id)
    : await supabase.from("student_payments").insert([{ student_id: student.id, month_year: ym, ...payload }]);
  if (error) { alert(`Database Error: ${error.message}`); return; }
  await logAudit(await getCurrentStaff(), { action: "student_paused", entityType: "student", entityId: String(student.id), summary: `Paused ${student.name} for ${monthLabelOf(ym)}` });
  reload();
}

export async function resumeStudentMonth(student: Student, ym: string, reload: () => unknown) {
  const { error } = await supabase.from("student_payments").delete()
    .eq("student_id", student.id).eq("month_year", ym).eq("status", "not_enrolled").eq("payment_method", PAUSED_METHOD);
  if (error) { alert(`Database Error: ${error.message}`); return; }
  await logAudit(await getCurrentStaff(), { action: "student_resumed", entityType: "student", entityId: String(student.id), summary: `Resumed ${student.name} for ${monthLabelOf(ym)}` });
  reload();
}
