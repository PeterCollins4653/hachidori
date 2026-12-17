// Canonical 506-case German deinflection + Komposita compound splitter test suite.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { splitGermanCompound } from "../extension/german-compound.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const PACK_DIR = join(REPO_ROOT, "extension", "vendor", "languages", "de");
const FIXTURES_PATH = join(HERE, "data", "german_parser_fixtures.json");

const fixtures = JSON.parse(readFileSync(FIXTURES_PATH, "utf8"));

function preprocessGerman(text) {
  const base = text.normalize("NFKC").replace(/\u00AD/g, "").replace(/[’ʼ]/g, "'");
  const lower = base.toLowerCase();
  const upperFirst = base.length ? base[0].toUpperCase() + base.slice(1) : base;
  const titleFromLower = lower.length ? lower[0].toUpperCase() + lower.slice(1) : lower;
  const caseVariants = [...new Set([base, lower, upperFirst, titleFromLower])];
  const all = new Set();
  for (const v of caseVariants) {
    all.add(v);
    all.add(v.replaceAll("ẞ", "SS").replaceAll("ß", "ss"));
    all.add(v.replaceAll("SS", "ẞ").replaceAll("ss", "ß"));
  }
  return [...all];
}

test("Hachidori WASM German parser passes all canonical fixtures with lean candidate count", async () => {
  const { default: createHoshidicts } = await import(
    "file:///" + join(REPO_ROOT, "extension", "vendor", "hoshidicts.mjs").replace(/\\/g, "/")
  );
  const M = await createHoshidicts();
  const call = (name, ret, types, args) => M.ccall(name, ret, types, args);
  call("hdw_init_storage", "number", ["number"], [0]);

  const langJson = readFileSync(join(PACK_DIR, "language.json"), "utf8");
  const transformsJson = readFileSync(join(PACK_DIR, "transforms.json"), "utf8");
  const loaded = call("hdw_language_load", "number", ["string", "string"], [langJson, transformsJson]);
  assert.equal(loaded, 1, `Failed to load DE pack: ${call("hdw_last_error", "string", [], [])}`);

  const failures = [];
  let totalCandidates = 0;

  for (const { cat, input, expected } of fixtures.deinflectCases) {
    const candidates = new Set();
    for (const variant of preprocessGerman(input)) {
      const raw = JSON.parse(call("hdw_deinflect", "string", ["string", "string"], [variant, "de"]));
      for (const r of raw.results || []) candidates.add(r.text);
    }
    totalCandidates += candidates.size;
    if (!candidates.has(expected)) {
      failures.push(`[${cat}] "${input}" -> expected "${expected}", got [${[...candidates].slice(0, 6).join(", ")}]`);
    }
  }

  assert.equal(failures.length, 0, `German deinflection failures (${failures.length}):\n${failures.join("\n")}`);
  const avgCandidates = totalCandidates / fixtures.deinflectCases.length;
  assert.ok(avgCandidates < 15, `Average candidate count too high: ${avgCandidates.toFixed(2)}`);
});

test("German compound splitter (Komposita) passes all canonical compound cases", () => {
  const lexicon = new Set(fixtures.compoundLexicon);
  const hasEntry = (term) => lexicon.has(term);

  for (const { input, expectedHead, expectedModifier } of fixtures.compoundCases) {
    const split = splitGermanCompound(input, hasEntry);
    assert.ok(split, `Expected compound split for "${input}", got null`);
    assert.equal(split.head, expectedHead, `Wrong head for "${input}"`);
    assert.equal(split.modifier, expectedModifier, `Wrong modifier for "${input}"`);
  }

  // Short words must not split
  assert.equal(splitGermanCompound("Haus", hasEntry), null);
  assert.equal(splitGermanCompound("Tage", hasEntry), null);
});
