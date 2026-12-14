import { test } from "node:test";
import assert from "node:assert/strict";
import { STRINGS, translator } from "../src/i18n.mjs";

test("every language has exactly the English keys, and the same {placeholders}", () => {
  const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [lang, table] of Object.entries(STRINGS)) {
    assert.deepEqual(Object.keys(table).sort(), Object.keys(STRINGS.en).sort(), lang);
    for (const key of Object.keys(STRINGS.en)) assert.deepEqual(holes(table[key]), holes(STRINGS.en[key]), `${lang}.${key}`);
  }
});

test("translator fills placeholders, leaves unknown ones as they are, and falls back to English", () => {
  assert.equal(translator("es")("doctor_files", { count: 3 }), "3 archivos");
  assert.equal(translator("en")("doctor_files"), "{count} files");
  assert.equal(translator(/** @type {any} */ ("fr"))("status_idle"), "idle");
});
