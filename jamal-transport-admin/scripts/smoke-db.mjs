// Test rapide de la connexion Supabase (lecture seule)
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://kuesdjrmeyhfyuismzvw.supabase.co";
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const s = createClient(url, key);

const r1 = await s.from("companies").select("*");
console.log("select companies:", r1.error ?? `${r1.data.length} rows`);

const r2 = await s.from("vehicles").select("id", { count: "exact", head: true });
console.log("count vehicles:", JSON.stringify({ count: r2.count, error: r2.error, status: r2.status }));

const r3 = await s.from("employees").select("*, companies(name), sites(name)").limit(2);
console.log("embed employees:", r3.error ?? JSON.stringify(r3.data[0]).slice(0, 160));
