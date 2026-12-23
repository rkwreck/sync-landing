/** Google Sheet → Extensions → Apps Script.
 * Script properties: SPREADSHEET_ID, WAITLIST_SECRET.
 * Deploy as Web app: execute as yourself; access Anyone.
 * Keep the sheet private. The secret is checked before sheet access.
 */
function doPost(e) {
  function reply(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
  const config = PropertiesService.getScriptProperties();
  const expected = config.getProperty('WAITLIST_SECRET');
  let payload;
  try { payload = JSON.parse(e.postData.contents); } catch (_) { return reply({ ok: false }); }
  if (!expected || payload.secret !== expected) return reply({ ok: false });
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  const method = payload.method;
  const contact = typeof payload.contact === 'string' ? payload.contact.trim() : '';
  if (!name || name.length > 100 || /[\x00-\x1f]/.test(name) || contact.length > 254) return reply({ ok: false });
  if (method === 'email' ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) : method !== 'phone' || !/^\+[1-9]\d{6,14}$/.test(contact)) return reply({ ok: false });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(12000)) return reply({ ok: false });
  try {
    const spreadsheet = SpreadsheetApp.openById(config.getProperty('SPREADSHEET_ID'));
    const sheet = spreadsheet.getSheetByName('Waitlist') || spreadsheet.insertSheet('Waitlist');
    if (!sheet.getLastRow()) {
      sheet.appendRow(['Joined at (UTC)', 'Name', 'Email', 'Phone', 'Contact preference', 'Consent', 'Consent version', 'Source']);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, 8).setFontWeight('bold').setBackground('#e9e0f2');
    }
    const column = method === 'email' ? 3 : 4;
    const normalized = method === 'email' ? contact.toLowerCase() : contact;
    if (sheet.getLastRow() > 1) {
      const existing = sheet.getRange(2, column, sheet.getLastRow() - 1, 1).getDisplayValues();
      if (existing.some(function(row) { return String(row[0]).toLowerCase() === normalized; })) return reply({ ok: true });
    }
    // Force formula-like input and international phone numbers to plain text.
    function text(value) { return /^[\s]*[=+@\-]/.test(value) ? "'" + value : value; }
    sheet.appendRow([new Date().toISOString(), text(name), method === 'email' ? text(normalized) : '', method === 'phone' ? text(normalized) : '', method, 'Sync launch updates', '1', 'sync-landing']);
    SpreadsheetApp.flush();
    return reply({ ok: true });
  } catch (_) { return reply({ ok: false }); }
  finally { lock.releaseLock(); }
}
