/*===========================================================
  DOCK PHOTOS — trailer photos for dock appointments (v1)
  Private bucket "dock-photos", rows in appt_photos.
  Team sign-in (appt_sessions token) required for everything.
  Team "admin" role can add/delete; "viewer" can look and print.

  POST JSON { action, token, ... }
    list    { appt_id }                          -> { ok, photos:[{id,kind,note,taken_by,taken_at,url}] }
    upload  { appt_id, kind, note, data }        -> { ok, photo }      data = base64 JPEG (already resized in the app)
    delete  { id }                               -> { ok }
    upload also takes thumb = base64 JPEG (~360px) kept for the board grid.

  Archive (Apps Script, mailer key instead of a team token; v1.9.0):
    archive_due   { key, limit }                 -> { ok, days, items:[{id,url,kind,note,taken_at,taken_by,appt:{...}}] }
    archive_done  { key, items:[{id,drive_id}] } -> { ok, done }   full photo removed from the bucket, thumb kept
  verify_jwt = false: it does its own sign-in check.
===========================================================*/
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ALLOWED = ["https://schedule.logisticswarehouse.net", "https://nbr1hawgfan.github.io", "http://localhost:8766", "http://localhost:8080"];
const BUCKET = "dock-photos";
const KINDS = ["seal", "open", "load", "damage", "paperwork", "other"];
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_THUMB = 200 * 1024;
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

function jpeg(b64: unknown, max: number) {
  const raw = String(b64 || "").replace(/^data:image\/jpeg;base64,/, "");
  if (!raw) return null;
  const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  return bytes.length < 500 || bytes.length > max || bytes[0] !== 0xff || bytes[1] !== 0xd8 ? null : bytes;
}

// Full photos still in the bucket get a signed URL; archived ones point at their Google Drive copy.
// The small thumb stays in Supabase either way so the board grid keeps working.
// deno-lint-ignore no-explicit-any
async function signed(rows: any[]) {
  if (!rows.length) return [];
  const paths = [...new Set(rows.flatMap((r) => [r.archived_at ? null : r.path, r.thumb_path]).filter(Boolean))] as string[];
  const { data } = paths.length ? await db.storage.from(BUCKET).createSignedUrls(paths, 60 * 60 * 3) : { data: [] };
  const urls = new Map((data || []).map((d) => [d.path, d.signedUrl]));
  return rows.map((r) => {
    const thumb = r.thumb_path ? urls.get(r.thumb_path) || null : null;
    const drive = r.archived_at && r.drive_id ? String(r.drive_id) : null;
    const url = drive ? `https://drive.google.com/file/d/${drive}/view` : urls.get(r.path) || null;
    return {
      id: r.id, kind: r.kind, note: r.note, taken_by: r.taken_by, taken_at: r.taken_at, w: r.w, h: r.h,
      url, thumb: thumb || (drive ? null : url),
      print: drive ? `https://drive.google.com/thumbnail?id=${drive}&sz=w1600` : url,
      archived: !!r.archived_at, drive_id: drive,
    };
  });
}

async function keyOk(key: string) {
  if (!key || key.length < 10) return false;
  const { data } = await db.from("appt_settings").select("gas_key").eq("id", 1).maybeSingle();
  return !!data && data.gas_key === key;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ ok: false, message: "Method not allowed" }, 405, origin);
  try {
    const b = await req.json().catch(() => ({}));

    // ---- Archive job (Apps Script) ----
    if (b.action === "archive_due" || b.action === "archive_done") {
      if (!(await keyOk(String(b.key || "")))) return json({ ok: false, error: "forbidden", message: "Bad key." }, 200, origin);
      const { data: st } = await db.from("appt_settings").select("photo_archive_days").eq("id", 1).maybeSingle();
      const days = Number(st?.photo_archive_days ?? 180);

      if (b.action === "archive_due") {
        if (!days) return json({ ok: true, days, items: [] }, 200, origin);
        const limit = Math.min(Math.max(Number(b.limit) || 100, 1), 300);
        const cutoff = new Date(Date.now() - days * 864e5).toISOString();
        const { data, error } = await db.from("appt_photos")
          .select("id, path, kind, note, taken_at, taken_by, appt:appt_appointments(id, conf_no, ref_no, direction, start_at, trailer_no, carrier_name, actual_carrier)")
          .is("archived_at", null).lt("taken_at", cutoff).order("taken_at").limit(limit);
        if (error) throw error;
        const rows = data || [];
        const { data: su } = rows.length ? await db.storage.from(BUCKET).createSignedUrls(rows.map((r) => r.path), 60 * 60) : { data: [] };
        const urls = new Map((su || []).map((d) => [d.path, d.signedUrl]));
        return json({ ok: true, days, items: rows.map((r) => ({ ...r, path: undefined, url: urls.get(r.path) || null })) }, 200, origin);
      }

      // archive_done: Drive has the file — drop the full photo from the bucket, keep the row and the thumb.
      // deno-lint-ignore no-explicit-any
      const items = (Array.isArray(b.items) ? b.items : []).filter((x: any) => Number.isSafeInteger(Number(x.id)) && /^[\w-]{10,}$/.test(String(x.drive_id || ""))).slice(0, 300);
      if (!items.length) return json({ ok: true, done: 0 }, 200, origin);
      // deno-lint-ignore no-explicit-any
      const { data: rows } = await db.from("appt_photos").select("id, path").in("id", items.map((x: any) => Number(x.id))).is("archived_at", null);
      let done = 0;
      for (const r of rows || []) {
        // deno-lint-ignore no-explicit-any
        const drive_id = String(items.find((x: any) => Number(x.id) === r.id).drive_id);
        const { error } = await db.from("appt_photos").update({ archived_at: new Date().toISOString(), drive_id }).eq("id", r.id);
        if (error) continue;
        await db.storage.from(BUCKET).remove([r.path]);
        done++;
      }
      return json({ ok: true, done }, 200, origin);
    }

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
      const bytes = jpeg(b.data, MAX_BYTES);
      if (!bytes) return json({ ok: false, message: "That photo could not be read. Try again." }, 200, origin);
      const tb = jpeg(b.thumb, MAX_THUMB);
      const d = new Date().toISOString().slice(0, 10);
      const name = `${a.conf_no}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.jpg`;
      const path = `${d.slice(0, 7)}/${name}`;
      const up = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw up.error;
      let thumb_path: string | null = `thumbs/${d.slice(0, 7)}/${name}`;
      if (!tb || (await db.storage.from(BUCKET).upload(thumb_path, tb, { contentType: "image/jpeg", upsert: false })).error) thumb_path = null;
      const { data: row, error } = await db.from("appt_photos").insert({
        appt_id: appt, path, thumb_path, kind, note: String(b.note || "").trim().slice(0, 200) || null, taken_by: me.name,
        bytes: bytes.length, w: Number(b.w) || null, h: Number(b.h) || null,
      }).select("*").single();
      if (error) { await db.storage.from(BUCKET).remove([path, thumb_path].filter(Boolean) as string[]); throw error; }
      await db.rpc("appt_hist", { p_id: appt, p_action: "Photo added (" + kind + ")", p_actor: me.name, p_detail: { photo_id: row.id } });
      return json({ ok: true, photo: (await signed([row]))[0] }, 200, origin);
    }

    if (action === "delete") {
      const { data: row } = await db.from("appt_photos").select("*").eq("id", Number(b.id)).maybeSingle();
      if (!row) return json({ ok: true }, 200, origin);
      await db.storage.from(BUCKET).remove([row.archived_at ? null : row.path, row.thumb_path].filter(Boolean) as string[]);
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
