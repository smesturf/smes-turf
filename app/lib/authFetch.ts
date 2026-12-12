// Browser helper: JSON headers + the logged-in staff member's token, for calling protected /api routes.
import { supabase } from "./supabase";

export async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}
