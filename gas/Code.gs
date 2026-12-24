/**
 * LWH Dock Appointments — email sender + shared calendar sync (Google Apps Script).
 *
 * The same file is pasted into TWO Apps Script projects:
 *
 *   A) EMAIL  — project owned by tjennings@logistics-warehouse.com (emails come from this account)
 *               Run setup() once.  Every minute it sends whatever is waiting in appt_outbox.
 *
 *   B) CALENDAR — project owned by administrator@logisticswarehouse.net (owns the dock calendar)
 *               Run setupCalendar() once.  Every minute it mirrors new/changed appointments
 *               onto the shared calendar (cancelled = removed).
 *
 * (If one account can both send the emails and edit the calendar, run both setups in one project.)
 *
 *   PHOTO ARCHIVE (v1.9.0) — in the CALENDAR project (administrator@logisticswarehouse.net), also run setupArchive() once.
 *               Hourly it moves full-size dock photos older than 6 months into Google Drive (see the bottom of this file).
 * In each project: put the mailer key in KEY_FOR_SETUP before running its setup function.
 */
const SB_URL = 'https://tjivcqxnkftujceumdtx.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRqaXZjcXhua2Z0dWpjZXVtZHR4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ4OTE5NDMsImV4cCI6MjEwMDQ2Nzk0M30.GzDc-_u92jvAHq7eG1X-1cet5Av9qF3ZDEVJMRKEP0E';
const FROM_NAME = 'Logistics Warehouse Dock Scheduling';
// Optional: send as this address instead of the script owner's. It must be set up as a "Send mail as" alias
// in the owner's Gmail (Settings > Accounts). Leave blank to send from the owner's address.
const FROM_ADDRESS = '';
// Shared Google Calendar that mirrors every appointment (used by the CALENDAR project).
const CAL_ID = 'c_9d6e701ea3c5be07a1e615b0974baf1d13e78f3c40ff22d99bf3b51a1525468c@group.calendar.google.com';
const SITE_ADDRESS = '8501 State Hwy 45, Fort Smith, AR 72916';
const KEY_FOR_SETUP = 'PASTE_MAILER_KEY_HERE';

// v3.1.0 — white, gray and black like the app. Red only for a cancelled appointment or a problem.
// Inbound = white box, outbound = black box, each with its arrow and word.
const INK = '#16181B', GRAY = '#565D64', LINE = '#E1E4E7', PAGE = '#F5F6F7', RED = '#A61B14';

function saveKey_() {
  if (KEY_FOR_SETUP && KEY_FOR_SETUP.indexOf('PASTE') !== 0) PropertiesService.getScriptProperties().setProperty('APPT_GAS_KEY', KEY_FOR_SETUP);
  const key = PropertiesService.getScriptProperties().getProperty('APPT_GAS_KEY');
  if (!key) throw new Error('Put the mailer key in KEY_FOR_SETUP first.');
  return key;
}
function everyMinute_(fn) {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === fn; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(fn).timeBased().everyMinutes(1).create();
}
/** EMAIL project: run once. */
function setup() { saveKey_(); everyMinute_('processOutbox'); processOutbox(); }
/** CALENDAR project: run once (as the account that can edit the dock calendar). */
function setupCalendar() {
  saveKey_();
  if (!CalendarApp.getCalendarById(CAL_ID)) throw new Error('This account cannot open the dock calendar (CAL_ID).');
  everyMinute_('syncCalendar'); syncCalendar();
}

function rpc_(fn, args) {
  const r = UrlFetchApp.fetch(SB_URL + '/rest/v1/rpc/' + fn, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON },
    payload: JSON.stringify(args || {}),
  });
  if (r.getResponseCode() >= 300) throw new Error(fn + ' ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText());
}

function processOutbox() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const key = PropertiesService.getScriptProperties().getProperty('APPT_GAS_KEY');
    if (!key) throw new Error('Run setup() first — the mailer key is not saved.');
    const res = rpc_('appt_gas_pull', { p_key: key });
    if (!res.ok) throw new Error(res.message || res.error);
    const replyTo = String(res.reply_to || '').split(',')[0].trim();
    const results = [];
    (res.items || []).forEach(function (it) {
      if (it.kind === 'cal') { results.push({ id: it.id, ok: true }); return; } // legacy rows
      try {
        PDF_ERR_ = null;
        const m = build_(it.kind, it.payload);
        const opts = { name: FROM_NAME, htmlBody: m.html };
        if (replyTo && it.kind.indexOf('team_') !== 0 && it.kind !== 'daily') opts.replyTo = replyTo;
        if (m.ics) opts.attachments = [Utilities.newBlob(m.ics, 'text/calendar', 'LWH-' + it.payload.conf_no + '.ics')];
        if (m.attach) opts.attachments = (opts.attachments || []).concat(m.attach);
        if (FROM_ADDRESS) opts.from = FROM_ADDRESS;
        GmailApp.sendEmail(it.to, m.subject, m.text, opts);
        results.push(PDF_ERR_ ? { id: it.id, ok: true, note: PDF_ERR_ } : { id: it.id, ok: true });
      } catch (e) {
        results.push({ id: it.id, ok: false, error: String(e && e.message || e) });
      }
    });
    if (results.length) rpc_('appt_gas_mark', { p_key: key, p_results: results });
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- shared calendar
var STATUS_ = { BOOKED: '', ARRIVED: 'Checked in', AT_DOOR: 'At door', DONE: 'Done', NO_SHOW: 'NO-SHOW', CANCELLED: 'Cancelled' };

/** CALENDAR project trigger: mirror every new/changed appointment onto the shared calendar. */
function syncCalendar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const key = PropertiesService.getScriptProperties().getProperty('APPT_GAS_KEY');
    if (!key) throw new Error('Run setupCalendar() first — the mailer key is not saved.');
    const res = rpc_('appt_gas_cal_pull', { p_key: key });
    if (!res.ok) throw new Error(res.message || res.error);
    if (!(res.items || []).length) return;
    const cal = CalendarApp.getCalendarById(CAL_ID);
    if (!cal) throw new Error('This account cannot open the dock calendar (CAL_ID).');
    const done = [];
    res.items.forEach(function (a) {
      try { done.push({ id: a.id, updated_at: a.updated_at, event_id: syncOne_(cal, a) }); }
      catch (e) { console.error('Calendar sync failed for ' + a.conf_no + ': ' + (e && e.message || e)); }
    });
    if (done.length) rpc_('appt_gas_cal_done', { p_key: key, p_results: done });
  } finally {
    lock.releaseLock();
  }
}

function syncOne_(cal, a) {
  var ev = null;
  if (a.cal_event_id) { try { ev = cal.getEventById(a.cal_event_id); } catch (e) { ev = null; } }
  if (a.status === 'CANCELLED') { if (ev) ev.deleteEvent(); return ''; }
  var st = new Date(a.start_at), en = new Date(st.getTime() + (a.slot_minutes || 30) * 60000);
  var title = (Number(a.site_id || 1) !== 1 && a.site_short ? a.site_short + ' · ' : '') + (a.direction === 'IN' ? 'IN' : 'OUT') + ' · ' + carrier_(a) + ' · ' + a.ref_no +
    (a.door ? ' · Door ' + a.door : '') + (STATUS_[a.status] ? ' [' + STATUS_[a.status] + ']' : '');
  var desc = [dirName_(a.direction) + ' appointment ' + a.conf_no, 'PO/BOL: ' + a.ref_no, 'Trailer: ' + a.trailer_type + (a.trailer_no ? ' #' + a.trailer_no : ''),
    'Carrier: ' + carrierLong_(a) + (a.scac ? ' (' + a.scac + ')' : ''), 'Contact: ' + a.contact_name + (a.phone ? ' · ' + a.phone : ''),
    (a.driver_name || a.driver_phone) ? 'Driver: ' + [a.driver_name, a.driver_phone].filter(String).join(' · ') : '',
    a.email ? 'Email: ' + a.email : '', a.notes ? 'Carrier notes: ' + a.notes : '', a.team_notes ? 'Team notes: ' + a.team_notes : '',
    'Booked by: ' + (a.booked_by === 'carrier' ? 'carrier online' : a.booked_by)].filter(String).join('\n');
  if (!ev) ev = cal.createEvent(title, st, en, { location: a.site_address || SITE_ADDRESS, description: desc });
  else { ev.setTitle(title); ev.setTime(st, en); ev.setDescription(desc); ev.setLocation(a.site_address || SITE_ADDRESS); }
  try { ev.setColor(a.status === 'NO_SHOW' ? CalendarApp.EventColor.GRAY : a.direction === 'IN' ? CalendarApp.EventColor.BLUE : CalendarApp.EventColor.ORANGE); } catch (e) { /* optional */ }
  return ev.getId();
}

// ---------------------------------------------------------------- formatting
function esc_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function dirName_(d) { return d === 'IN' ? 'Inbound' : 'Outbound'; }
// Real trucking company (entered by LWH at check-in) when it differs from the name on the booking (often a broker)
function carrier_(a) { return a.actual_carrier || a.carrier_name; }
function carrierLong_(a) {
  return a.actual_carrier && String(a.actual_carrier).toLowerCase() !== String(a.carrier_name || '').toLowerCase()
    ? a.actual_carrier + ' (booked by ' + a.carrier_name + ')' : a.carrier_name;
}
function fmtT_(t) { var p = String(t).split(':'), h = +p[0], ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + p[1] + ' ' + ap; }
function baseUrl_(p) { return String(p.manage_url || p.app_url || '').split('?')[0]; }

// v2.13.0 — footer address of the location the email is about (set by build_)
var FOOT_ADDR_ = '', BASE_ = '';   // BASE_ = the app's web address, for the logo
function shell_(title, color, inner, footer) {
  var logo = (BASE_ || 'https://schedule.logisticswarehouse.net/') + 'assets/img/logo.png';
  return '<!DOCTYPE html><html><body style="margin:0;padding:0;background:' + PAGE + ';">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + PAGE + ';"><tr><td align="center" style="padding:20px 10px;">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#FFFFFF;border:1px solid ' + LINE + ';border-radius:10px;">' +
    '<tr><td style="padding:16px 24px;border-bottom:1px solid ' + LINE + ';"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td style="padding-right:12px;"><img src="' + esc_(logo) + '" width="56" alt="" style="display:block;width:56px;height:auto;border:0;"></td>' +
    '<td style="font-family:Arial,Helvetica,sans-serif;color:' + INK + ';"><div style="font-size:19px;font-weight:bold;">Logistics Warehouse</div>' +
    '<div style="font-size:14px;color:' + GRAY + ';margin-top:2px;">Dock Appointments &middot; ArcBest</div></td></tr></table></td></tr>' +
    '<tr><td style="padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:17px;line-height:1.5;color:' + INK + ';">' +
    '<div style="font-size:24px;font-weight:bold;margin-bottom:12px;color:' + color + ';">' + esc_(title) + '</div>' + inner + '</td></tr>' +
    '<tr><td style="padding:14px 24px;border-top:1px solid ' + LINE + ';font-family:Arial,Helvetica,sans-serif;font-size:13px;color:' + GRAY + ';">' +
    (footer || 'Logistics Warehouse, Inc. &middot; ' + esc_(FOOT_ADDR_ || SITE_ADDRESS)) + '</td></tr>' +
    '</table></td></tr></table></body></html>';
}
function rows_(pairs) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #E1E4E7;margin:12px 0;">' +
    pairs.filter(function (p) { return p[1]; }).map(function (p) {
      return '<tr><td style="padding:9px 0;border-bottom:1px solid #E1E4E7;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#565D64;width:38%;">' + esc_(p[0]) +
        '</td><td style="padding:9px 0;border-bottom:1px solid #E1E4E7;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#16181B;">' + esc_(p[1]) + '</td></tr>';
    }).join('') + '</table>';
}
function button_(label, url) {
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0;"><tr><td style="background:' + INK + ';border-radius:7px;">' +
    '<a href="' + esc_(url) + '" style="display:inline-block;padding:14px 26px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#FFFFFF;text-decoration:none;">' + esc_(label) + '</a></td></tr></table>';
}
function whenBox_(p, off) {   // off = cancelled: gray box
  var out = p.direction === 'OUT' && !off, fg = out ? '#FFFFFF' : off ? GRAY : INK;
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 6px;"><tr><td bgcolor="' + (out ? INK : off ? PAGE : '#FFFFFF') + '" style="border:2px solid ' + (off ? LINE : INK) + ';border-radius:8px;background:' + (out ? INK : off ? PAGE : '#FFFFFF') + ';padding:14px 18px;font-family:Arial,Helvetica,sans-serif;color:' + fg + ';">' +
    '<div style="font-size:16px;font-weight:bold;color:' + fg + ';">' + (p.direction === 'OUT' ? '&uarr; Outbound &middot; picking up from us' : '&darr; Inbound &middot; delivering to us') + '</div>' +
    '<div style="font-size:21px;font-weight:bold;margin-top:6px;color:' + fg + ';">' + esc_(p.pretty_date) + ' at ' + esc_(p.pretty_time) + '</div>' +
    '<div style="font-size:15px;margin-top:6px;color:' + fg + ';">Confirmation <b style="font-size:22px;letter-spacing:2px;">' + esc_(p.conf_no) + '</b></div></td></tr></table>';
}
function details_(p) {
  return rows_([['PO / BOL', p.ref_no], ['Trailer', p.trailer_type + (p.trailer_no ? ' #' + p.trailer_no : '')], ['Carrier', p.carrier_name + (p.scac ? ' (' + p.scac + ')' : '')],
    ['Contact', p.contact_name], ['Phone', p.phone], ['Email', p.email], ['Notes', p.notes], ['Location', p.site_address]]);
}
function linkPhones_(t) { return esc_(t).replace(/\(?\b\d{3}\)?[-.\s]?\d{3}[-.\s]\d{4}\b/g, function (m) { return '<a href="tel:+1' + m.replace(/\D/g, '') + '" style="color:' + INK + ';font-weight:bold;">' + m + '</a>'; }); }
function mapsUrl_(p) { return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(p.map_q || p.site_address); }
function textOf_(p, lead) {
  return lead + '\n\nConfirmation: ' + p.conf_no + '\n' + dirName_(p.direction) + ' - ' + p.pretty_date + ' at ' + p.pretty_time +
    '\nPO/BOL: ' + p.ref_no + '\nTrailer: ' + p.trailer_type + '\nCarrier: ' + p.carrier_name + '\nLocation: ' + p.site_address +
    (p.manage_url ? '\n\nReschedule or cancel: ' + p.manage_url : '') + '\n\nLogistics Warehouse';
}
function ics_(p, cancel) {
  var st = new Date(p.start_at), en = new Date(st.getTime() + (p.slot_minutes || 30) * 60000);
  var z = function (d) { return Utilities.formatDate(d, 'UTC', "yyyyMMdd'T'HHmmss'Z'"); };
  var e = function (s) { return String(s || '').replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n'); };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Logistics Warehouse//Dock Appointments//EN', 'METHOD:' + (cancel ? 'CANCEL' : 'PUBLISH'), 'BEGIN:VEVENT',
    'UID:' + p.conf_no + '@logisticswarehouse.net', 'SEQUENCE:' + Math.floor(Date.now() / 60000), 'DTSTAMP:' + z(new Date()), 'DTSTART:' + z(st), 'DTEND:' + z(en),
    'SUMMARY:' + e(dirName_(p.direction) + ' dock appt ' + p.conf_no + ' - Logistics Warehouse'), 'LOCATION:' + e(p.site_address),
    'DESCRIPTION:' + e('Confirmation ' + p.conf_no + '\nPO/BOL ' + p.ref_no + '\n' + p.instructions + '\nManage: ' + p.manage_url),
    'STATUS:' + (cancel ? 'CANCELLED' : 'CONFIRMED'), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}

// ---------------------------------------------------------------- WMS load list (5 AM + on demand)
function shipTxt_(list) { return (list || []).map(function (s) { return [s.origin, s.model].filter(String).join(' / ') + ' x ' + s.qty; }).join(', '); }
function wmsEmail_(p) {
  var items = p.items || [];
  var ins = items.filter(function (a) { return a.direction === 'IN'; }), outs = items.filter(function (a) { return a.direction === 'OUT'; });
  var th = function (t) { return '<td style="padding:8px;border-bottom:2px solid ' + INK + ';color:' + INK + ';font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;">' + t + '</td>'; };
  var td = function (v, b) { return '<td style="padding:8px;border-bottom:1px solid #E1E4E7;font-family:Arial,Helvetica,sans-serif;font-size:15px;' + (b ? 'font-weight:bold;' : '') + '">' + esc_(v) + '</td>'; };
  var table = function (title, list) {
    return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:17px;font-weight:bold;margin:18px 0 6px;color:' + INK + ';">' + title + ' (' + list.length + ')</div>' +
      (list.length ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E1E4E7;"><tr>' + th('Time') + th('PO / BOL') + th('Origin / Model / Qty') + th('Carrier') + th('Trailer') + th('Conf #') + '</tr>' +
        list.map(function (a) { return '<tr>' + td(fmtT_(a.local_time), true) + td(a.ref_no, true) + td(shipTxt_(a.ship) || 'No shipment info', !!shipTxt_(a.ship)) + td(carrierLong_(a) + (a.scac ? ' (' + a.scac + ')' : '')) + td(a.trailer_type + (a.trailer_no ? ' #' + a.trailer_no : '')) + td(a.conf_no) + '</tr>'; }).join('') + '</table>'
        : '<p style="margin:0;color:#565D64;font-size:15px;">None booked.</p>');
  };
  var sj = function (a, k) { return (a.ship || []).map(function (s) { return s[k]; }).join('; '); };
  var csv = [['Date', 'Time', 'Direction', 'PO/BOL', 'Origin', 'Model', 'Qty', 'Carrier', 'SCAC', 'Trailer type', 'Trailer #', 'Confirmation', 'Status', 'Notes', 'Actual carrier']].concat(items.map(function (a) {
    return [p.date, fmtT_(a.local_time), dirName_(a.direction), a.ref_no, sj(a, 'origin'), sj(a, 'model'), sj(a, 'qty'), a.carrier_name, a.scac, a.trailer_type, a.trailer_no, a.conf_no, a.status, a.notes, a.actual_carrier || ''];
  })).map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
  var text = 'Loads to build - ' + p.pretty_date + '\n\nINBOUND (' + ins.length + ')\n' + ins.map(function (a) { return fmtT_(a.local_time) + '  ' + a.ref_no + '  ' + (shipTxt_(a.ship) ? shipTxt_(a.ship) + '  ' : '') + carrierLong_(a); }).join('\n') +
    '\n\nOUTBOUND (' + outs.length + ')\n' + outs.map(function (a) { return fmtT_(a.local_time) + '  ' + a.ref_no + '  ' + carrierLong_(a); }).join('\n');
  return {
    subject: '[WMS] ' + siteTag_(p) + 'Loads to build - ' + p.pretty_date + ': ' + ins.length + ' inbound, ' + outs.length + ' outbound',
    html: shell_('Loads to build in WMS', INK, '<p style="margin:0 0 4px;"><b>' + esc_(p.pretty_date) + '</b> &middot; ' + ins.length + ' inbound &middot; ' + outs.length + ' outbound</p>' +
      '<p style="margin:0;font-size:14px;color:#565D64;">Appointment times, carriers and the PO/BOL numbers carriers entered. Attached: spreadsheet copy and a printable dock sheet (PDF, inbound and outbound pages with check-off boxes).' + (p.requested_by ? ' Sent by ' + esc_(p.requested_by) + '.' : '') + '</p>' +
      table('&darr; Inbound', ins) + table('&uarr; Outbound', outs) + button_('Open dock board', baseUrl_(p) + '?view=board')),
    text: text,
    attach: [Utilities.newBlob('\ufeff' + csv, 'text/csv', 'LWH-ArcBest-loads-' + p.date + '.csv')].concat(safePdf_(p)),
  };
}

// Printable dock sheet PDF: letter landscape, page 1 inbound, page 2 outbound, check-off column.
// Built as a temporary Google Doc (trashed right after), so it needs Docs + Drive permission:
// after pasting this version, run setup() once more and approve.
var PDF_ERR_ = null;
function safePdf_(p) {
  try { return [dockSheetPdf_(p)]; } catch (e) { PDF_ERR_ = 'PDF: ' + (e && e.message || e); console.error(PDF_ERR_); return []; }
}
// Paragraph styling goes through editAsText() (Paragraph itself has no font methods)
function fmtPara_(para, size, bold, color, after) {
  para.editAsText().setFontFamily('Arial').setFontSize(size).setBold(bold).setForegroundColor(color);
  para.setSpacingAfter(after).setSpacingBefore(0);
  return para;
}
// team emails: name the location in the subject, except Hwy 45
function siteTag_(p) { return Number(p.site_id || 1) !== 1 && p.site_short ? p.site_short + ' - ' : ''; }
function siteLine_(p) {
  var doors = p.doors_label || (Number(p.site_id || 1) === 1 ? 'Doors 34–41' : '');
  return (doors ? ' · ' + doors : '') + ' · Dock ' + (p.dock_phone || '479-651-0823');
}
function dockSheetPdf_(p) {
  var items = p.items || [];
  var doc = DocumentApp.create('LWH dock sheet ' + p.date);
  var body = doc.getBody();
  body.setPageWidth(792).setPageHeight(612).setMarginTop(26).setMarginBottom(22).setMarginLeft(26).setMarginRight(26);
  var widths = [46, 52, 92, 48, 48, 32, 150, 82, 38, 66, 52, 70];
  [['IN', 'Inbound', 'Arrived'], ['OUT', 'Outbound', 'Loaded']].forEach(function (d, i) {
    var list = items.filter(function (a) { return a.direction === d[0]; });
    var units = 0; list.forEach(function (a) { (a.ship || []).forEach(function (s) { units += Number(s.qty || 0); }); });
    var head = i === 0 ? body.getParagraphs()[0] : body.appendParagraph('');
    head.setText('Logistics Warehouse · ArcBest');
    fmtPara_(head, 8, true, INK, 0);
    fmtPara_(body.appendParagraph((d[0] === 'IN' ? '↓ ' : '↑ ') + d[1] + ' Dock Sheet — ' + p.pretty_date), 17, true, INK, 0);
    fmtPara_(body.appendParagraph(list.length + ' load' + (list.length === 1 ? '' : 's') + (units ? ' · ' + units + ' units' : '') + siteLine_(p)), 9, false, '#444444', 6);
    var j = function (a, k) { return (a.ship || []).map(function (s) { return s[k]; }).filter(function (v) { return v !== '' && v != null; }).join(' / '); };
    var rows = [[d[2] + ' ✓', 'Time', 'PO / BOL', 'Origin', 'Model', 'Qty', 'Carrier', 'Trailer', 'Door', 'Time ' + d[2].toLowerCase(), 'Initials', 'Conf #']];
    list.forEach(function (a) {
      rows.push(['☐', fmtT_(a.local_time), a.ref_no, j(a, 'origin'), j(a, 'model'), String(j(a, 'qty')), carrierLong_(a), a.trailer_type + (a.trailer_no ? ' #' + a.trailer_no : ''), '', '', '', a.conf_no]);
    });
    if (!list.length) rows.push(['', '', 'None booked', '', '', '', '', '', '', '', '', '']);
    var t = body.appendTable(rows);
    t.setBorderColor('#999999').setBorderWidth(0.5);
    for (var c = 0; c < widths.length; c++) t.setColumnWidth(c, widths[c]);
    for (var r = 0; r < t.getNumRows(); r++) {
      var row = t.getRow(r);
      row.setMinimumHeight(r ? 24 : 16);
      for (var c2 = 0; c2 < row.getNumCells(); c2++) {
        var cell = row.getCell(c2);
        cell.setPaddingTop(3).setPaddingBottom(3).setPaddingLeft(3).setPaddingRight(3).setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
        var tx = cell.editAsText().setFontFamily('Arial').setFontSize(r ? 9 : 8);
        if (r === 0) { cell.setBackgroundColor(d[0] === 'IN' ? '#E1E4E7' : INK); tx.setForegroundColor(d[0] === 'IN' ? INK : '#FFFFFF').setBold(true); }
        else {
          if (r % 2 === 0) cell.setBackgroundColor('#F5F6F7');
          tx.setBold(c2 === 1 || c2 === 2);
          if (c2 === 0) tx.setFontSize(16);
        }
        if (c2 === 0 || c2 === 5 || c2 === 8) cell.getChild(0).asParagraph().setAlignment(DocumentApp.HorizontalAlignment.CENTER);
      }
    }
    if (i === 0) body.appendPageBreak();
  });
  doc.saveAndClose();
  var pdf = DriveApp.getFileById(doc.getId()).getAs('application/pdf').setName('LWH-ArcBest-dock-sheet-' + p.date + '.pdf');
  DriveApp.getFileById(doc.getId()).setTrashed(true);
  return pdf;
}

// ---------------------------------------------------------------- templates
function build_(kind, p) {
  FOOT_ADDR_ = p.site_address || ''; BASE_ = baseUrl_(p);
  var arrive = '<p style="margin:14px 0 0;padding:12px 14px;background:' + PAGE + ';border-radius:8px;font-size:15px;"><b>When you arrive:</b> ' + linkPhones_(p.instructions) + '</p>';
  var photo = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 0;border:1px solid #E1E4E7;"><tr><td style="padding:0;">' +
    '<img src="' + esc_(baseUrl_(p) + 'assets/img/entrance.jpg?v=3') + '" width="550" alt="Logistics Warehouse - ArcBest dock doors" style="display:block;width:100%;max-width:550px;height:auto;border:0;"></td></tr>' +
    '<tr><td style="padding:10px 12px;border-top:1px solid ' + LINE + ';font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#565D64;">' +
    linkPhones_('Doors 34–41 are used for loading and unloading. Call 479-651-0823 for your door assignment. Paperwork may say 8501 State Hwy 45; we are the building just south of Americold.') + '</td></tr></table>';
  if (Number(p.site_id || 1) === 1) arrive += photo;   // the photo and door numbers are the Hwy 45 building
  var manage = button_('Reschedule or cancel', p.manage_url) +
    '<p style="font-size:14px;color:#565D64;margin:0;"><a href="' + mapsUrl_(p) + '" style="color:' + INK + ';">Directions to ' + esc_(p.site_address) + '</a></p>';
  var board = baseUrl_(p) + '?view=board';
  var by = p.booked_by && p.booked_by !== 'carrier' ? ' (booked by ' + p.booked_by + ')' : ' (booked online)';

  switch (kind) {
    case 'confirm':
      return { subject: 'Confirmed: ' + dirName_(p.direction) + ' appointment ' + p.conf_no + ' - ' + p.pretty_date + ' ' + p.pretty_time,
        html: shell_('Your appointment is confirmed', INK, '<p style="margin:0 0 10px;">Thank you, ' + esc_(p.contact_name) + '. Your dock appointment is booked.</p>' + whenBox_(p) + details_(p) + arrive + manage),
        text: textOf_(p, 'Your dock appointment is confirmed.'), ics: ics_(p) };
    case 'reschedule':
      return { subject: 'Rescheduled: ' + p.conf_no + ' now ' + p.pretty_date + ' ' + p.pretty_time,
        html: shell_('Your appointment was moved', INK, '<p style="margin:0 0 10px;">' + (p.by_team ? 'Logistics Warehouse moved your appointment.' : 'Your appointment was rescheduled.') +
          (p.old_pretty ? ' It was <s>' + esc_(p.old_pretty) + '</s>.' : '') + '</p>' + whenBox_(p) + details_(p) + arrive + manage),
        text: textOf_(p, 'Your appointment was moved' + (p.old_pretty ? ' from ' + p.old_pretty : '') + '.'), ics: ics_(p) };
    case 'cancel':
      return { subject: 'Cancelled: ' + dirName_(p.direction) + ' appointment ' + p.conf_no,
        html: shell_('Appointment cancelled', RED, '<p style="margin:0 0 10px;">' + (p.by_team ? 'Logistics Warehouse cancelled this appointment.' : 'Your appointment has been cancelled.') + '</p>' +
          whenBox_(p, true) + rows_([['PO / BOL', p.ref_no], ['Carrier', p.carrier_name], ['Reason', p.cancel_reason]]) +
          button_('Book a new time', baseUrl_(p))),
        text: textOf_(p, 'This appointment has been cancelled.' + (p.cancel_reason ? ' Reason: ' + p.cancel_reason : '')), ics: ics_(p, true) };
    case 'reminder':
      return { subject: 'Reminder: ' + dirName_(p.direction) + ' appointment ' + p.conf_no + ' - ' + p.pretty_date + ' ' + p.pretty_time,
        html: shell_('Appointment reminder', INK, '<p style="margin:0 0 10px;">This is a reminder of your upcoming dock appointment.</p>' + whenBox_(p) + details_(p) + arrive +
          '<p style="font-size:15px;">Can\'t make it? Please reschedule or cancel so the time can go to another carrier.</p>' + manage),
        text: textOf_(p, 'Reminder of your upcoming dock appointment.') };
    case 'team_new':
    case 'team_change':
    case 'team_cancel':
      var lbl = kind === 'team_new' ? 'New' : kind === 'team_change' ? 'Rescheduled' : 'Cancelled';
      var c2 = kind === 'team_cancel' ? RED : INK;
      return { subject: '[Dock] ' + siteTag_(p) + lbl + ' ' + dirName_(p.direction).toLowerCase() + ': ' + p.carrier_name + ' - ' + p.pretty_date + ' ' + p.pretty_time + ' - ' + p.ref_no,
        html: shell_(lbl + ' ' + dirName_(p.direction).toLowerCase() + ' appointment', c2,
          (p.old_pretty ? '<p style="margin:0 0 10px;">Was <s>' + esc_(p.old_pretty) + '</s></p>' : '') +
          (kind === 'team_cancel' && p.cancel_reason ? '<p style="margin:0 0 10px;"><b>Reason:</b> ' + esc_(p.cancel_reason) + '</p>' : '') +
          whenBox_(p, kind === 'team_cancel') + details_(p) + '<p style="font-size:13px;color:#565D64;margin:0;">' + esc_(by) + '</p>' + button_('Open dock board', board)),
        text: lbl + ' ' + dirName_(p.direction) + ' appointment ' + p.conf_no + by + '\n' + p.pretty_date + ' at ' + p.pretty_time + '\nPO/BOL ' + p.ref_no + '\nCarrier ' + p.carrier_name + '\n' + board };
    case 'daily':
      var items = p.items || [];
      var tr = function (a) {
        return '<tr><td style="padding:9px 8px;border-bottom:1px solid #E1E4E7;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;white-space:nowrap;">' + fmtT_(a.local_time) + '</td>' +
          '<td style="padding:9px 8px;border-bottom:1px solid #E1E4E7;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;white-space:nowrap;color:' + INK + ';">' + (a.direction === 'IN' ? '&darr; In' : '&uarr; Out') + '</td>' +
          '<td style="padding:9px 8px;border-bottom:1px solid #E1E4E7;font-family:Arial,Helvetica,sans-serif;font-size:15px;">' + esc_(carrierLong_(a)) + '<br><span style="font-size:13px;color:#565D64;">' + esc_(a.ref_no) + ' &middot; ' + esc_(a.trailer_type) + '</span></td></tr>';
      };
      var nIn = items.filter(function (a) { return a.direction === 'IN'; }).length;
      var lbl2 = p.label || 'Today';
      return { subject: '[Dock] ' + siteTag_(p) + lbl2 + ' ' + p.pretty_date + ': ' + nIn + ' inbound, ' + (items.length - nIn) + ' outbound',
        html: shell_(lbl2 + '\'s dock schedule', INK, '<p style="margin:0 0 10px;">' + esc_(p.pretty_date) + ' &middot; <b>' + nIn + '</b> inbound &middot; <b>' + (items.length - nIn) + '</b> outbound</p>' +
          '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:2px solid ' + INK + ';">' + items.map(tr).join('') + '</table>' +
          button_('Open dock board', baseUrl_(p) + '?view=board')),
        text: 'Dock schedule ' + p.pretty_date + '\n\n' + items.map(function (a) { return fmtT_(a.local_time) + '  ' + a.direction + '  ' + carrierLong_(a) + '  ' + a.ref_no; }).join('\n') };
  }
  if (kind === 'wms') return wmsEmail_(p);
  if (kind === 'alert') {   // TLand sync watch (APP02 -> TLand)
    if (p.recovered) return { subject: '[Dock] TLand sync is running again',
      html: shell_('TLand sync is running again', INK, '<p style="margin:0 0 10px;">The dock appointment sync to TLand on APP02 completed successfully. It had stopped after ' + esc_(p.down_since || '') + '.</p>' +
        (p.msg ? '<p style="font-size:14px;color:#565D64;margin:0;">' + esc_(p.msg) + '</p>' : '')),
      text: 'TLand sync is running again. It had stopped after ' + (p.down_since || '') + '.' };
    return { subject: '[Dock] TLand sync has not run since ' + (p.last_ok || '?'),
      html: shell_('TLand sync has stopped', RED, '<p style="margin:0 0 10px;">The dock appointment sync to TLand on APP02 has not finished a run in over ' + esc_(String(p.minutes || 60)) + ' minutes.</p>' +
        rows_([['Last good run', p.last_ok], ['Last failed run', p.last_fail], ['Last error', p.msg]]) +
        '<p style="font-size:14px;color:#565D64;margin:12px 0 0;">Check on APP02: Task Scheduler &rarr; <b>LWH Appt Sync to TLand</b>, and the newest line in C:\\Scripts\\ApptSync-TLand\\logs. You will get one more email when it runs again.</p>'),
      text: 'TLand sync has not finished a run since ' + (p.last_ok || '?') + '. Last error: ' + (p.msg || 'none') + '. Check Task Scheduler (LWH Appt Sync to TLand) and C:\\Scripts\\ApptSync-TLand\\logs on APP02.' };
  }
  throw new Error('Unknown email kind: ' + kind);
}

/* ===================================================================================================
 * PHOTO ARCHIVE (v1.9.0) — moves full-size dock photos older than appt_settings.photo_archive_days
 * (default 180) from Supabase into Google Drive. The small thumbnail and the photo record stay in Supabase,
 * so the dock board still shows every load's photos; tapping an archived one opens it in Drive.
 *
 * Run setupArchive() once, in the project whose Google account should hold the archive
 * (recommended: administrator@logisticswarehouse.net, the CALENDAR project — Drive for Desktop shows it on the PC).
 * It runs hourly; each run moves as many photos as fit in ~4.5 minutes.
 *
 * Drive layout:  LWH Dock Photos - ArcBest / 2026-06 / 2026-06-14 IN PO 4500123 TRL 53812 (A7K2Q) / seal_0832_p4521.jpg
 * Folder names carry the date, direction, PO/BOL, trailer # and confirmation #, so Drive search finds a load by any of them.
 * =================================================================================================== */
const ARCHIVE_FOLDER = 'LWH Dock Photos - ArcBest';
// Month folders older than this are moved to Drive trash (Drive empties trash after 30 days). 0 = keep forever.
const DRIVE_KEEP_MONTHS = 36;   // v2.0.0: photos now stay 13 months in Supabase first, so Drive keeps them to ~3 years total
const PHOTO_FN = SB_URL + '/functions/v1/dock-photos';

/** ARCHIVE: run once (as the Google account that should store the photos). */
function setupArchive() {
  saveKey_();
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'archivePhotos'; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('archivePhotos').timeBased().everyHours(1).create();
  archiveRoot_();
  archivePhotos();
}

function photoFn_(body) {
  const r = UrlFetchApp.fetch(PHOTO_FN, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON }, payload: JSON.stringify(body),
  });
  if (r.getResponseCode() >= 300) throw new Error('dock-photos ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  const j = JSON.parse(r.getContentText());
  if (!j.ok) throw new Error('dock-photos: ' + (j.message || j.error));
  return j;
}

function archiveRoot_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('APPT_ARCHIVE_FOLDER');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* recreate below */ } }
  const it = DriveApp.getRootFolder().getFoldersByName(ARCHIVE_FOLDER);
  const f = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(ARCHIVE_FOLDER);
  f.setDescription('Dock photos archived from the LWH Dock Appointments app (full-size photos older than 6 months). Managed by Apps Script — folder names: date, IN/OUT, PO/BOL, trailer, confirmation #.');
  props.setProperty('APPT_ARCHIVE_FOLDER', f.getId());
  return f;
}
function child_(parent, name, cache) {
  const k = parent.getId() + '/' + name;
  if (cache[k]) return cache[k];
  const it = parent.getFoldersByName(name);
  return (cache[k] = it.hasNext() ? it.next() : parent.createFolder(name));
}
function clean_(s) { return String(s == null ? '' : s).replace(/[\\/:*?"<>|#]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60); }

function archivePhotos() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const key = PropertiesService.getScriptProperties().getProperty('APPT_GAS_KEY');
    if (!key) throw new Error('Run setupArchive() first.');
    const t0 = Date.now(), root = archiveRoot_(), cache = {};
    let moved = 0;
    while (Date.now() - t0 < 270000) {
      const res = photoFn_({ action: 'archive_due', key: key, limit: 60 });
      const items = res.items || [];
      if (!items.length) break;
      const done = [];
      for (let i = 0; i < items.length && Date.now() - t0 < 300000; i++) {
        const p = items[i], a = p.appt || {};
        if (!p.url) continue;
        try {
          const when = new Date(a.start_at || p.taken_at);
          const day = Utilities.formatDate(when, 'America/Chicago', 'yyyy-MM-dd');
          const load = clean_([day, a.direction, 'PO ' + (a.ref_no || '?'), a.trailer_no ? 'TRL ' + a.trailer_no : ''].filter(String).join(' ')) + ' (' + clean_(a.conf_no) + ')';
          const folder = child_(child_(root, day.slice(0, 7), cache), load, cache);
          const name = clean_(p.kind) + '_' + Utilities.formatDate(new Date(p.taken_at), 'America/Chicago', 'HHmm') + '_p' + p.id + '.jpg';
          const same = folder.getFilesByName(name);   // a run that stopped half-way may already have saved it
          let file = same.hasNext() ? same.next() : null;
          if (!file) {
            const blob = UrlFetchApp.fetch(p.url).getBlob().setName(name);
            file = folder.createFile(blob);
            file.setDescription([a.conf_no, a.direction, 'PO/BOL ' + a.ref_no, a.trailer_no ? 'Trailer ' + a.trailer_no : '', a.actual_carrier || a.carrier_name, p.kind, p.taken_by, p.note].filter(Boolean).join(' · '));
          }
          done.push({ id: p.id, drive_id: file.getId() });
        } catch (e) { console.warn('Photo ' + p.id + ': ' + e); }
      }
      if (done.length) { photoFn_({ action: 'archive_done', key: key, items: done }); moved += done.length; }
      if (done.length < items.length) break;   // something failed — try again next hour instead of looping
    }
    if (moved) console.log('Archived ' + moved + ' photo(s) to Drive.');
    purgeArchive_(root);
  } finally { lock.releaseLock(); }
}

// Once a day: trash month folders older than DRIVE_KEEP_MONTHS.
function purgeArchive_(root) {
  if (!DRIVE_KEEP_MONTHS) return;
  const props = PropertiesService.getScriptProperties(), today = Utilities.formatDate(new Date(), 'America/Chicago', 'yyyy-MM-dd');
  if (props.getProperty('APPT_ARCHIVE_PURGED') === today) return;
  const d = new Date(); d.setMonth(d.getMonth() - DRIVE_KEEP_MONTHS);
  const oldest = Utilities.formatDate(d, 'America/Chicago', 'yyyy-MM');
  const it = root.getFolders();
  while (it.hasNext()) {
    const f = it.next(), n = f.getName();
    if (/^\d{4}-\d{2}$/.test(n) && n < oldest) { f.setTrashed(true); console.log('Trashed archive month ' + n); }
  }
  props.setProperty('APPT_ARCHIVE_PURGED', today);
}
