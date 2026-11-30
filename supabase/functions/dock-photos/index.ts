/*===========================================================
  DOCK PHOTOS — trailer photos for dock appointments (v1)
  Private bucket "dock-photos", rows in appt_photos.
  Team sign-in (appt_sessions token) required for everything.
  Team "admin" role can add/delete; "viewer" can look and print.

  POST JSON { action, token, ... }
    list    { appt_id }                          -> { ok, photos:[{id,kind,note,taken_by,taken_at,url}] }
    upload  { appt_id, kind, note, data }        -> { ok, photo }      data = base64 JPEG (already resized in the app)
    delete  { id }                               -> { ok }
  verify_jwt = false: it does its own sign-in check.
===========================================================*/
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ALLOWED = ["https://schedule.logisticswarehouse.net", "https://nbr1hawgfan.github.io", "http://localhost:8766", "http://localhost:8080"];
const BUCKET = "dock-photos";
const KINDS = ["seal", "open", "load", "damage", "paperwork", "other"];
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_PER_APPT = 60;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED.includes(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization",
    "Vary": "Origin",
  };
}
const json = (b: unknown, s: number, o: string | null) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors(o), "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function who(token: string) {
  if (!token || token.length < 20) return null;
  const { data } = await db.rpc("appt_admin_of", { p_token: token });
  // deno-lint-ignore no-explicit-any
  const m: any = Array.isArray(data) ? data[0] : data;
  return m && m.id ? { name: String(m.name), role: String(m.role || "viewer") } : null;
}

// deno-lint-ignore no-explicit-any
async function signed(rows: any[]) {
  if (!rows.length) return [];
  const { data } = await db.storage.from(BUCKET).createSignedUrls(rows.map((r) => r.path), 60 * 60 * 3);
  const urls = new Map((data || []).map((d) => [d.path, d.signedUrl]));
  return rows.map((r) => ({ id: r.id, kind: r.kind, note: r.note, taken_by: r.taken_by, taken_at: r.taken_at, w: r.w, h: r.h, url: urls.get(r.path) || null }));
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ ok: false, message: "Method not allowed" }, 405, origin);
  try {
    const b = await req.json().catch(() => ({}));
    const me = await who(String(b.token || ""));
    if (!me) return json({ ok: false, error: "signed_out", message: "Please sign in again." }, 200, origin);
    const action = String(b.action || "");

    if (action === "list") {
      const appt = Number(b.appt_id);
      if (!Number.isSafeInteger(appt)) return json({ ok: false, message: "Bad appointment." }, 200, origin);
      const { data, error } = await db.from("appt_photos").select("*").eq("appt_id", appt).order("taken_at");
      if (error) throw error;
      return json({ ok: true, photos: await signed(data || []) }, 200, origin);
    }

    if (me.role !== "admin") return json({ ok: false, message: "View-only users can't change photos." }, 200, origin);

    if (action === "upload") {
      const appt = Number(b.appt_id);
      const { data: a } = await db.from("appt_appointments").select("id, conf_no").eq("id", appt).maybeSingle();
      if (!a) return json({ ok: false, message: "That appointment was not found." }, 200, origin);
      const { count } = await db.from("appt_photos").select("id", { count: "exact", head: true }).eq("appt_id", appt);
      if ((count || 0) >= MAX_PER_APPT) return json({ ok: false, message: `This load already has ${MAX_PER_APPT} photos.` }, 200, origin);
      const kind = KINDS.includes(String(b.kind)) ? String(b.kind) : "other";
      const raw = String(b.data || "").replace(/^data:image\/jpeg;base64,/, "");
      const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
      if (bytes.length < 1000 || bytes.length > MAX_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        return json({ ok: false, message: "That photo could not be read. Try again." }, 200, origin);
      }
      const d = new Date().toISOString().slice(0, 10);
      const path = `${d.slice(0, 7)}/${a.conf_no}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.jpg`;
      const up = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw up.error;
      const { data: row, error } = await db.from("appt_photos").insert({
        appt_id: appt, path, kind, note: String(b.note || "").trim().slice(0, 200) || null, taken_by: me.name,
        bytes: bytes.length, w: Number(b.w) || null, h: Number(b.h) || null,
      }).select("*").single();
      if (error) { await db.storage.from(BUCKET).remove([path]); throw error; }
      await db.rpc("appt_hist", { p_id: appt, p_action: "Photo added (" + kind + ")", p_actor: me.name, p_detail: { photo_id: row.id } });
      return json({ ok: true, photo: (await signed([row]))[0] }, 200, origin);
    }

    if (action === "delete") {
      const { data: row } = await db.from("appt_photos").select("*").eq("id", Number(b.id)).maybeSingle();
      if (!row) return json({ ok: true }, 200, origin);
      await db.storage.from(BUCKET).remove([row.path]);
      await db.from("appt_photos").delete().eq("id", row.id);
      await db.rpc("appt_hist", { p_id: row.appt_id, p_action: "Photo deleted (" + row.kind + ")", p_actor: me.name, p_detail: { photo_id: row.id } });
      return json({ ok: true }, 200, origin);
    }
    return json({ ok: false, message: "Unknown action" }, 200, origin);
  } catch (e) {
    console.error(e);
    return json({ ok: false, message: "Something went wrong saving the photo. Try again." }, 200, origin);
  }
});
