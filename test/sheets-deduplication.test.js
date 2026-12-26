import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { validateEntry } from '../api/waitlist.js';

function scriptHarness() {
  const rows = [];
  const state = { held: false, allowLock: true, released: 0, opened: 0 };
  const sheet = {
    getLastRow() { assert.equal(state.held, true); return rows.length; },
    appendRow(row) { assert.equal(state.held, true); rows.push(row); },
    setFrozenRows() {},
    getRange(start, column, count) { return {
      setFontWeight() { return this; }, setBackground() { return this; },
      getDisplayValues() { assert.equal(state.held, true); return rows.slice(start - 1, start - 1 + count).map(row => [String(row[column - 1] ?? '').replace(/^'/, '')]); }
    }; }
  };
  const context = vm.createContext({
    PropertiesService: { getScriptProperties() { return { getProperty(key) { return key === 'WAITLIST_SECRET' ? 'fixture-sheet-secret' : 'fixture-sheet-id'; } }; } },
    LockService: { getScriptLock() { return { tryLock() { if (!state.allowLock) return false; state.held = true; return true; }, releaseLock() { state.held = false; state.released++; } }; } },
    SpreadsheetApp: { openById() { assert.equal(state.held, true); state.opened++; return { getSheetByName() { return sheet; } }; }, flush() {} },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput(text) { return { text, setMimeType() { return this; } }; } }
  });
  vm.runInContext(readFileSync(new URL('../scripts/google-apps-script.gs', import.meta.url), 'utf8'), context);
  function submit(contact, name = 'Alex', secret = 'fixture-sheet-secret') {
    const entry = validateEntry({ name, contact });
    return JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ ...entry, secret }) } }).text);
  }
  return { rows, state, submit };
}

test('Sheets duplicate check uses normalized contact, ignores name changes, and releases lock on duplicates', () => {
  const { rows, state, submit } = scriptHarness();
  assert.equal(submit('Alex@Example.com').ok, true);
  assert.equal(submit(' alex@example.com ', 'Different name').ok, true);
  assert.equal(rows.length, 2); // Header + one signup.
  assert.equal(submit('+1 (202) 555-0199').ok, true);
  assert.equal(submit('+12025550199', 'Different name').ok, true);
  assert.equal(rows.length, 3); // One email signup + one phone signup.
  assert.equal(state.held, false); assert.equal(state.released, 4);
  assert.equal(submit('alex+another@example.com').ok, true);
  assert.equal(rows.length, 4); // Plus aliases intentionally remain separate contacts.
});

test('wrong webhook credentials and unavailable lock cannot access or change the sheet', () => {
  const { rows, state, submit } = scriptHarness();
  assert.equal(submit('alex@example.com', 'Alex', 'wrong-secret').ok, false);
  assert.equal(state.opened, 0); assert.equal(rows.length, 0);
  state.allowLock = false;
  assert.equal(submit('alex@example.com').ok, false);
  assert.equal(state.opened, 0); assert.equal(rows.length, 0);
});
