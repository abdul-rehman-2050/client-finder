/**
 * Client Finder: Google Sheet as the database.
 *
 * Paste this into Extensions > Apps Script of the "Mock project pile" sheet,
 * or into a new project at script.new and set SHEET_ID below.
 *
 * Setup:
 * 1. Project Settings > Script properties > add API_KEY = a long random string you make up.
 * 2. Deploy > New deployment > type "Web app"
 *    - Execute as: Me
 *    - Who has access: Anyone (the API_KEY protects the data)
 * 3. Copy the web app URL into CONFIG.SHEET_API_URL in client-finder.html,
 *    and the same key into CONFIG.API_KEY.
 *
 * Endpoints (GET only, so the browser needs no CORS preflight):
 *   ?action=list&key=KEY
 *   ?action=update&key=KEY&title=EXACT TITLE&status=Shortlisted
 */

const SHEET_ID = "1V2DgxzJcx-6fqGbMKuG2mj2Rl0cubvJyE8JK1hRFd8U";
const STATUS_VALUES = ["New", "Shortlisted", "Bidding", "Skipped"];

// Header text in the sheet -> field name used by the web page.
const FIELDS = {
  "Date found": "date",
  "Source": "source",
  "Title": "title",
  "Country": "country",
  "Requirements": "requirements",
  "Skills": "skills",
  "Resources": "resources",
  "Status": "status",
  "Notes": "notes"
};

function doGet(e) {
  try {
    const p = e.parameter || {};
    const key = PropertiesService.getScriptProperties().getProperty("API_KEY");
    if (!key || p.key !== key) return json({ ok: false, error: "Wrong or missing key" });

    const sheet = SpreadsheetApp.openById(SHEET_ID).getSheets()[0];
    const table = readTable(sheet);

    if (p.action === "list") return json({ ok: true, rows: table.rows });
    if (p.action === "update") return json(updateStatus(sheet, table, p.title, p.status));
    return json({ ok: false, error: "Unknown action" });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

/** Finds the header row (the row that contains "Title" and "Status") and returns rows as objects. */
function readTable(sheet) {
  const values = sheet.getDataRange().getValues();
  let headerRow = -1;
  for (let r = 0; r < values.length; r++) {
    const cells = values[r].map(v => String(v).trim());
    if (cells.indexOf("Title") !== -1 && cells.indexOf("Status") !== -1) { headerRow = r; break; }
  }
  if (headerRow === -1) throw new Error("Header row with Title and Status not found");

  const headers = values[headerRow].map(v => String(v).trim());
  const colOf = {}; // field -> column index
  Object.keys(FIELDS).forEach(h => {
    const idx = headers.indexOf(h);
    if (idx !== -1) colOf[FIELDS[h]] = idx;
  });

  const rows = [];
  for (let r = headerRow + 1; r < values.length; r++) {
    const row = values[r];
    if (!row[colOf.title]) continue;            // skip empty lines
    const obj = { row: r + 1 };                 // 1-based sheet row, used for updates
    Object.keys(colOf).forEach(f => {
      let v = row[colOf[f]];
      if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), "d MMM yyyy");
      obj[f] = String(v ?? "");
    });
    rows.push(obj);
  }
  return { headerRow: headerRow + 1, colOf: colOf, rows: rows };
}

function updateStatus(sheet, table, title, status) {
  if (!title) return { ok: false, error: "Missing title" };
  if (STATUS_VALUES.indexOf(status) === -1) return { ok: false, error: "Status must be one of: " + STATUS_VALUES.join(", ") };
  if (table.colOf.status === undefined) return { ok: false, error: "No Status column" };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const match = table.rows.filter(r => r.title === title);
    if (match.length !== 1) return { ok: false, error: match.length ? "Title is not unique" : "Title not found" };
    sheet.getRange(match[0].row, table.colOf.status + 1).setValue(status);
    return { ok: true, row: match[0].row, status: status };
  } finally {
    lock.releaseLock();
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
