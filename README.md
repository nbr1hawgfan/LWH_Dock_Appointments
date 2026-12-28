# LWH Dock Appointments

Carrier dock appointment scheduling for **Logistics Warehouse** at 8501 State Hwy 45, Fort Smith, AR (ArcBest account).
Static PWA on GitHub Pages · data in Supabase (LWH Companion project, `appt_*`) · email sent by Google Apps Script.


## v4.0.0 (bold look, fix a check-in, Performance)
- `assets/css/bold.css` loads last and holds the whole look. Text on white is black or near black, weight 500 or more (bright offices).
- **Fix a check-in** (load window, checked-in and at-door loads): move the check-in to the right load, take it off the door, or undo it. **Run `supabase/undo_checkin.sql` before publishing.**
- **Performance** tab: trucks, time at the door, on-time share, outbound map. Reads `appt_admin_board`; nothing new is stored.
- Rollback: revert this commit. The two SQL functions can stay.

## Scheduler contact info (v4.6.0)
- Scheduler sign-ins: **Book a load** and **Book Several** start with the name, phone and email from the last booking on that device. **Clear** empties them. Kept in the browser only (`lwhappt_sched_contact`). Admin sign-ins start blank in Book a load, as before.

## How it fits together

| Piece | Where | What it does |
|---|---|---|
| PWA (`index.html`, `assets/`) | GitHub Pages → `schedule.logisticswarehouse.net` | Carrier booking / reschedule / cancel; LWH team dock board |
| Supabase RPCs `appt_*` | LWH Companion | All rules: slot length, capacity, dock hours, blocks, double-booking lock |
| `appt_outbox` table | LWH Companion | Every email to send (confirm, reschedule, cancel, reminder, team notices, 6 AM schedule) |
| `gas/Code.gs` | Apps Script | Runs every minute, sends whatever is in the outbox, marks it sent. A second copy run as the calendar owner mirrors every appointment onto the shared Google Calendar (new, moved, door/status, cancelled = removed) |
| `appt-push` edge function | LWH Companion | Web push to team (new / changed / cancelled / late) and carriers (2-hour reminder, door assigned, moved by LWH) |
| `appt-tick` pg_cron job | LWH Companion | Every 10 min: 24-hour reminder emails, 2-hour push reminders, late alerts, 6 AM daily schedule |

## Carrier flow
Inbound or Outbound → pick a day and time (only open times can be tapped) → PO/BOL, trailer type, carrier, contact → confirmation number + email with calendar invite and a private manage link.
Info is remembered on the device for the next booking. Carriers can reschedule or cancel until the change cutoff (Settings).

## Team (footer link "LWH team sign in", or `?view=board`)
- **Dock Board** — week strip + day lanes (inbound / outbound), check in, at door (door #), done, no-show, cancel, reschedule (with override), team notes, history
- **Book** — book for a carrier who called (override allowed)
- **Block Time** — training, inventory, holidays; all day or a time window, one or both directions, date ranges
- **Settings** — appointment length (15 / 20 / 30 / 60), trucks per slot (in / out), notice & change cutoff, doors, dock hours by day (weekends), team + ArcBest email lists, arrival instructions, users & PINs, notifications

Changing the appointment length never moves existing bookings; the overlap check keeps a 30-min booking from being double-booked by new 20-min slots.

## Changing the colors
App: the variables at the top of `assets/css/app.css` and `assets/css/clean.css`. Emails: the color line near the top of `gas/Code.gs`. Printed sheets: the `<style>` text in each `print...` function in `assets/js/app.js`.

## Email + calendar setup (one time)
`gas/Code.gs` goes into **two** Apps Script projects (same file):
1. **Email** — script.google.com signed in as **tjennings@logistics-warehouse.com** → new project → paste `gas/Code.gs` → set `KEY_FOR_SETUP` → run **`setup()`**. Emails come from this account.
2. **Calendar** — script.google.com signed in as **administrator@logisticswarehouse.net** (owns the dock calendar) → new project → paste the same file → set `KEY_FOR_SETUP` → run **`setupCalendar()`**.

Both run every minute. The mailer key is `appt_settings.gas_key` in Supabase. After an email change, paste the new `gas/Code.gs` over the old one in the **Email** project and save; the key and the timer stay as they are, so nothing has to be run again.

## Trailer photos — storage (v1.9.0)
- The app shrinks every photo to 1600px (about 220 KB) and also saves a 360px thumbnail (about 20 KB). The board grid shows the thumbnails; tap one to see the full photo.
- **Retention (v2.0.0):** full photos stay in Supabase **13 months** (`photo_archive_days` = 395; ArcBest requires 6, prefers 12) so the customer photo viewer can show them. After that they move to Drive.
- **Archive:** `archivePhotos()` in `gas/Code.gs` runs every hour in the CALENDAR project (administrator@logisticswarehouse.net). It moves full-size photos older than `appt_settings.photo_archive_days` (180) into Drive → **LWH Dock Photos - ArcBest / YYYY-MM / date IN|OUT PO … TRL … (conf #)**, then removes them from Supabase. Thumbnails and photo records stay, so search on the board still finds the load; archived photos show a **Drive** tag and open in Google Drive (the viewer needs access to that Drive folder).
- Drive month folders older than `DRIVE_KEEP_MONTHS` (36) go to Drive trash. Set it to 0 to keep them forever.
- One-time setup: paste the updated `gas/Code.gs` into the CALENDAR project and run **`setupArchive()`** (it asks for Drive permission the first time).

## Ask (v4.5.0)
**Ask** tab in the full app (team only) and an **Ask** button at the top of the dock app: type, tap or speak a question ("How many inbound today?", "What's left to stage?", "Is 801360256 here yet?").
- `assets/js/ask.js` + `assets/css/ask.css`, shared by both apps. **It only reads**: nothing in it can check in, move or change a load. No AI service and no cost; it matches words it knows (`answer()` is plain logic, testable in Node). Speech uses the browser's own speech-to-text.
- Every answer says how the question was read. Unit answers name ArcBest's order list date, loads with no unit list, and the look-alike model that was not counted. California-only units are called out.
- Units to stage follows the Dock Board's rule: that day's outbound loads that are booked or checked in, not at a door.
- Dates covered: full app 14 days back and ahead; dock app 7 back, 14 ahead.
- Questions it could not answer are in the usage log as `ask miss: ...`. Add the wording to `ask.js`.
- One read-only database function: `appt_ask_extra` (order list date, photo kinds). **Rollback:** revert this commit; the function can stay.

## Dock app: schedule.logisticswarehouse.net/dock/ (v4.4.0)
A phone app for the crew: check in, doors, truck details, photos, Done. No booking, moving, cancelling, reports or settings. Folder `dock/`, installs as its own app (**LWH Dock**; keep `"id": "/dock/"` in its manifest).
- **Logins:** Settings > Team users > Access **Dock**. Give each person their own name and PIN so photos and check-ins carry the right name. Admins can use it too. A Dock login does not work in the full app: `appt_admin_of()` ignores it, and only `appt_dock_*` functions and `dock-photos` accept it (`supabase/migrations/20261227_appt_dock_role.sql`).
- **Today** shows what is here now (whatever day it was booked for), due today, **Didn't show** (last 7 days, no-shows included) and **Coming up** (next 4 days). Any other day is a tap on the date; search looks at every date. Checking in a late or early load keeps its booked date; the real arrival time is recorded.
- Dock users can fix their own mistakes (take off a door, undo a check-in) and delete photos they took in the last day.
- Typed details save when the box is left. With no signal they and the photos stay on the phone and go out later; the list shows the last copy.
- **Shared code:** `assets/js/photos.js` (shot list, photo queue, camera) and `assets/js/units.js` (unit pictures) are used by both apps. **Release: raise the one version number everywhere together** (`app.js`, `dock/dock.js`, both `index.html`, both `sw.js`).
- **Unit pictures** come from ArcBest's open-orders list, on outbound loads in both apps. New models: add them to `read()` at the end of `units.js` and a drawing above it.

## Camera that stays open (v4.3.0)
**Open camera** on a load keeps the camera up: pick what the photo shows, tap the shutter as many times as needed, change the type, keep going, then Done. Each shot goes through the same queue as before (stamped, stored on the phone, uploaded in the background). Delete last removes a wrong shot, even one already uploaded. Light, .5x and 2x show only on phones that offer them to web apps. The one-at-a-time buttons stay as a backup and use the phone's own camera app. Code: `openCamera()` in photos.js.

## Photo shot list and saved-on-the-phone photos (v4.2.0)
- **Buttons:** Seal · Truck name · Trailer # · Product · Trailer loaded · Doors and plate · Damage. **Seal, Truck name, Product and Trailer loaded** are asked for
  before Done; the message names what is missing and can be passed. Trailer # says "if shown", Doors and plate "if you can". Change the lists at `SHOTS`, `PHOTO_NEED` and `PHOTO_HINT` in `photos.js`.
- "Trailer open" is gone from the buttons. Old photos keep that name, and count as Trailer loaded on a load that was in progress at the change.
- **Every photo is written to the phone (IndexedDB `lwhappt_photos`) before anything else**, then uploaded in the background. It stays there until the server says it has it: closing the
  load, closing the app, losing signal or being signed out doesn't lose it. A yellow bar on every team page and a tag on the board card show what is waiting. It retries by itself.
- The `dock-photos` function saves a resent photo once (`client_id`) and keeps the time it was taken (`taken_at`), not the time it uploaded.
- iPhones only upload while the app is open on screen.
- A new photo type must be added in `app.js`, in `KINDS` in the `dock-photos` function, and in `KINDS` in the LWH_Load_Photos viewer.

## Taking photos (v2.0.0)
- Photos are at the **top** of the load window: four big buttons — **Seal · Trailer open · Product/Loaded · Damage**. One tap opens the camera already tagged; each turns green with a count once taken.
- Photos save in the background ("Saving 2 photos… keep shooting"), so you can take the next one right away. If one fails it shows a **Retry** button.
- **Seal #** sits next to the buttons, is saved with the load, burned into every photo stamp, printed on the photo record and searchable.
- BOL/paperwork, Other, and Add from library are under **More photo types**.
- **Quick check-in from the board:** today's booked loads show a **✓ Check in** bar under the card. Tap it, fix the trailer # if needed, tap the dock door → the load is checked in and **At door** in one step (or "Check in only — no door yet"). Checked-in loads show **Assign door →**.

## Look and layout (v3.0.0)
White, gray and black on every screen (team and carrier). v3.2.0: near-black, larger text for bright offices, a dark top bar, tinted rows and solid status labels (green = done). Styles live in `assets/css/clean.css`, loaded after `theme.css` and `app.css`.
- **Color only says how a truck is doing:** amber = checked in and waiting · blue = at a door · red = late, no-show or a problem · green = done. Inbound and outbound are told apart by arrow and word; the booking banners are white (inbound) and black (outbound) so nobody books the wrong way.
- **Dock Board, PC:** the week, counts and doors sit in one strip on top; the schedule uses the full width. Print and Email WMS list are under **Print and email**. Past times nobody booked are hidden behind a link. **Show cancelled loads** (v4.5.1) is a link above the schedule, or under the loads on phones, on days that have any.
- **Doors:** each door shows once, even when it is set up for both inbound and outbound. A door still holding a load from an earlier day turns amber.
- **Dock Board, phones:** menu along the bottom (Board / Book / Search / More). Loads still to work come first; finished loads and open times are one tap away. Tap the "on site / late / doors" line for the week, counts, doors and printing. Tap the date to jump to another day. Each phone/PC remembers Both / Inbound / Outbound.
- **Units to stage (v3.3.0):** one line above the schedule opens into the day's outbound units added up by model, from ArcBest's open-orders list. Counts loads that are booked or checked in; loads at a door are listed apart; done, no-show and cancelled drop off. Orders with no unit info are called out. Each phone/PC remembers whether it is open. It can be printed.
- **Load window (v3.4.0):** driver check-in starts with trucking company (a load can't be marked Done without it; one-tap "Same as booking"), then trailer # and seal # side by side, then dock door, then the optional driver name / phone.
- **Typing on iPhones:** every box is 16px or larger (iPhones zoom the page on anything smaller). Tapping outside a window no longer closes it once something was typed. Capitals and phone formatting keep the cursor in place (`retype`). Windows fill the screen with the main button always showing.
- The Dock TV stays dark so it reads across the dock, with the same status colors. Printed sheets and emails match (v3.1.0): inbound has a white heading or box, outbound a solid black one, so they stay easy to tell apart on a black-and-white printer.

## Load summary (v2.7.0)
- Board **Print load summary** (replaces the board's "Print staging sheets"): one quick-glance page for the day's inbound loads and
  one for outbound, no write-in lines. Outbound: time, order #, carrier/trucking, trailer, ship-to (dealer, city/state/zip), the
  units on the load (qty × model, item #, CA ONLY flags), unit count, door. Inbound: time, PO/SO, carrier, trailer, origin and
  units from ArcBest's shipment upload. Cancelled and no-show loads are left off.
- The detailed per-load staging sheet (serial write-ins, pulled/loaded) is still in each outbound load's window.

## Team batch booking + trucking company (v2.6.0)
- **Book Several** in the team nav (admins): the same batch page on the LWH side. Carrier/broker is the only required contact field;
  email optional (confirmations go there if entered). **Override** allows full, blocked, short-notice and past-cutoff times and a
  repeat order #, the same as the single team Book form. Rows show the full open order (dealer, city, units, CA units).
- **Trucking company** per load (carrier page single + batch, team single + batch) is saved as the load's trucking company
  (actual carrier), shows on the board and prints on the driver check-in sheet, so the dock doesn't write it in.
  Paste a list: load #, then trucking company, then trailer # (any of the extra columns can be left off).
- Open bookings per email raised to 300 (`appt_settings.max_open_per_email`).
- SQL: `supabase/migrations/20261211b_appt_batch_team_trucking.sql`.

## Book several loads (v2.5.0)
- Carrier page: **Booking several loads?** (home and Book). One day and one direction at a time, all 53' dry vans. Contact info once,
  then a row per load: order # / PO, a time (only open times; a time used on one row drops off the others), trailer # if known.
  **Paste a list** (straight from a spreadsheet column, with trailer # after it if they have it) and **Fill open times for me**.
  Outbound rows show the open-orders check as they type.
- Up to the location's daily limit per batch (20 at Hwy 45; a building set to 30 allows 30; never more than 40).
- Server (`appt_book_batch`) books each load through every single-booking check and reports the ones it couldn't; those stay in the
  list to fix. Each load gets its own confirmation email and change/cancel link; the team gets one push for the batch.
- Open bookings per email: was a hard 25 (brokers were hitting it); now `appt_settings.max_open_per_email` (300 since v2.6.0).
- SQL: `supabase/migrations/20261211_appt_batch_booking.sql`.

## Location details (v2.13.0)
- Dock TV, printed dock sheet, driver check-in sheet, photo record, emails, calendar events and the emailed PDF use each location's own
  address, doors and **Dock phone** (Settings, per location). Door lists such as `1,2,3,4,5,6,7,8` print as "Doors 1–8".
- The Hwy 45 entrance photo and door note go only in Hwy 45 emails. Team email subjects and calendar titles name the location, except Hwy 45.
- Needs `gas/Code.gs` pasted into both Apps Script projects before a second location is switched on.
- SQL: `supabase/migrations/20261219_appt_site_phone_doors.sql` (also sets up Zero St: docks 1–8, Jan 1 closed, WMS code LWHZE).

## Team roles (v2.12.0)
- **Full** (admin): everything. **View only**: look, edit details, check trucks in.
- **Scheduler** (ArcBest): board, calendar, shipments, search and Dock TV; book one or several, move and cancel loads that are still Booked, edit load details.
  No Override, check-in / door / status, photo changes, uploads, Block Time, Settings, users, Who's Booking or WMS email. Enforced in the database.
- SQL: `supabase/migrations/20261216d_appt_scheduler_role.sql`.

## Who's Booking (v2.11.0)
- Team tab listing each person who booked (or was refused) in the last 7 / 30 / 90 days: phone, email, counts, last refusal and latest loads.
- `appt_admins.shared` marks a login several people use (ArcBest). Its bookings are credited to the contact name typed on the booking, and it can't open this tab.
  Give someone their own team login and their bookings are credited to that login.
- SQL: `supabase/migrations/20261216c_appt_people.sql`.

## Easier booking (v2.10.0)
- **Team Book and Reschedule time lists** start on the next open time; full, blocked and past times are grayed out (Override opens full and blocked ones).
  The list re-checks every minute while the window is open: if the picked time is taken or passes, it is cleared and the next open time is offered.
- **Book Several is offered** on the carrier's "You're booked" page (53' dry vans) and at the top of the team Book window, with the info already filled in.
- **Cancel asks "Just need a different time?" first**, for carriers and the team. Moving keeps the same confirmation number.
- **Every refusal has a next step**: use the next open time, see all times, or open the existing booking. Carriers also get the phone number.

## Refused bookings log (v2.9.0)
- Every booking, Book Several row, reschedule or edit the server refuses is recorded in `appt_refusals` (who, order/PO, time wanted, exact message; kept 90 days).
  The team sees the last 7 days on **Search**. Missing-field messages caught on the form itself never reach the server, so they aren't listed.
- The booking logic now lives in the `*_core` functions; the public names are thin wrappers that add the log. **Change booking rules in the `*_core` functions.**
- SQL: `supabase/migrations/20261216b_appt_refusal_log.sql`.

## Outbound open orders + staging sheets (v2.4.0)
- Outbound bookings are checked against ArcBest's open-orders list (the "Orders Submitted Rolling" sheet uploaded in the CFMoto inventory app or on the Shipments page). Both apps take ArcBest's two layouts (Arcbest Ref / Load ID, or 801 Numbers / LD Number) and fix swapped Email / Phone (v2.13.1); change both parsers together. Before saving, the dock app lists the unshipped orders Replace would remove; if there are any, Add is preselected and Replace asks again (v2.14.0, `appt_admin_orders_check`).
  As a carrier types the 801 number they see "found: 4 units going to St. Cloud, MN", nothing if it isn't on the list
  (since 2026-12-16; the list always lags new orders), or the existing one-truck-per-order stop. Carriers see only the unit count and city/state.
- Board cards for outbound loads show where they're going and how many units, plus a **CA units** flag.
  The load window and the team Book form show the dealer, ship-to address, receiving hours and the item lines.
- **Print staging sheets** (board, for the day's open outbound loads) or **Print staging sheet** (one load's window): order #, appt, door,
  ship-to, and one line per unit to write the serial and location and tick Pulled / Loaded. Two short loads share a page.
- SQL: `supabase/migrations/20261210_appt_open_order_check.sql`, `20261216_appt_never_warn_not_on_list.sql`.

## Locations (v2.2.0 — groundwork for a second ArcBest building)
- Each row of `appt_settings` is now a **location** (Hwy 45 = id 1, code `hwy45`). Hours, doors, slot length, trucks per slot, daily limits, lunch, notice/cutoff rules, blocked time, team/ArcBest/WMS emails, address and map pin are all **per location**. Appointments and blocks carry `site_id`.
- Every database call defaults to Hwy 45, so with one location nothing looks or works differently. The location picker and switcher only show once there are two.
- **Add a location:** Settings → Locations → Add a location (all-locations admins only). It copies Hwy 45's slot rules and hours, starts with no doors and no team emails, and is **off for carriers**. Switch to it with the dropdown at the top, fill in its settings, then tick **Live for carriers**.
- **Carriers:** once two locations are live, Home asks "Which location?" first and remembers the answer on that phone ("Change location" to switch). A direct link skips the question: `schedule.logisticswarehouse.net/?site=hwy45`.
- **Team:** the location dropdown in the header switches the Dock Board, Calendar, Block Time, Settings, WMS email and Dock TV. Search shows every location the user can see. Settings → Team users → **Locations** limits a person to certain buildings (none checked = all).
- Daily 3 PM / 5 AM WMS / 6 AM emails go out per location to that location's lists. Team push notices get " · <location>" added once there are two live locations.
- Still shared across locations: ArcBest shipment uploads (matched by PO/BOL), photo archive settings, the GAS mailer key and the shared Google Calendar.

## TLand sync (v2.2.1+)
`tland-sync/` copies loads, the event timeline, ArcBest shipment lines and locations into TLand on APP02 every 15 minutes (standalone PowerShell + scheduled task, same pattern as the PTO / Customer Footage syncs). Setup steps are in `tland-sync/README.md`. Supabase side: `appt_export()` (read-only, export-key protected).

## Automatic no-show (Dec 2026)
Two hours after a location's dock closes, any load still **Booked** (never checked in) **with no photos** is marked **No-show**, with a team note "Auto no-show: not checked in by ..." and a history entry by *Auto*. No emails go out. Starts with appointments on Dec 9, 2026; older loads are left as they are. If a load was actually worked, open it and set the right status. Change the wait with `update appt_settings set auto_noshow_hours = 3 where id = 1;` (0 = off).

## Outbound order numbers (v2.2.2)
On outbound bookings the reference is the **ArcBest order #**: 9 digits starting with 8 (801… now, 802… later). The carrier page labels it "ArcBest order # (one per truck)", keeps digits only and checks the format. **One order = one truck:** a number can't be booked again while a booking with it is open or done (cancelled / no-show frees it). The team Book screen enforces the same rules; tick **Override** to book anyway. Inbound PO/BOL is unchanged. In TLand, `ApptAppointments.RefNo` on `Direction = 'OUT'` is the order number.
