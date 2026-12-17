// Dictionary-backed German compound noun (Komposita) splitter.
// Pure JS, zero dependencies; mirrors Chimahon KO's GermanCompoundSplitter.kt.

const GERMAN_WORD_RE = /^[A-Za-zÄÖÜäöüßẞ-]+/;
const FUGEN = ["", "s", "es", "n", "en", "er", "e"];

function toTitleCase(s) {
  if (!s) return s;
  const lower = s.toLowerCase();
  return lower[0].toUpperCase() + lower.slice(1);
}

function reverseLastUmlaut(word) {
  const out = [];
  const pairs = [
    ["äu", "au"],
    ["ä", "a"],
    ["ö", "o"],
    ["ü", "u"],
    ["Äu", "Au"],
    ["Ä", "A"],
    ["Ö", "O"],
    ["Ü", "U"],
  ];
  for (const [from, to] of pairs) {
    const idx = word.lastIndexOf(from);
    if (idx >= 0) {
      out.push(word.slice(0, idx) + to + word.slice(idx + from.length));
    }
  }
  return out;
}

/**
 * Generates singular/base noun candidates for a compound's head (rightmost part),
 * handling inflected compound plurals/genitives like Krankenhäuser -> Haus,
 * Wörterbücher -> Buch, Handschuhe -> Schuh, Geburtstagsgeschenke -> Geschenk.
 */
function headCandidates(rawHead) {
  const title = toTitleCase(rawHead);
  const cands = [title];
  const lower = rawHead.toLowerCase();
  const suffixRules = [
    ["ern", ""],
    ["er", ""],
    ["en", ""],
    ["en", "e"],
    ["es", ""],
    ["e", ""],
    ["n", ""],
    ["s", ""],
  ];
  for (const [suf, rep] of suffixRules) {
    if (lower.endsWith(suf) && lower.length - suf.length >= 3) {
      const base = toTitleCase(lower.slice(0, -suf.length) + rep);
      cands.push(base);
      if (suf === "er" || suf === "ern" || suf === "e") {
        for (const rev of reverseLastUmlaut(base)) cands.push(rev);
      }
    }
  }
  return [...new Set(cands)];
}

/**
 * Generates dictionary candidates for a compound's modifier (left part),
 * stripping German Fugenelemente ("", "s", "es", "n", "en", "er", "e").
 */
function modifierCandidates(rawMod) {
  const lower = rawMod.toLowerCase();
  const cands = [];
  for (const fuge of FUGEN) {
    if (fuge.length > 0 && !lower.endsWith(fuge)) continue;
    const stem = fuge.length > 0 ? lower.slice(0, -fuge.length) : lower;
    if (stem.length < 3) continue;
    const title = toTitleCase(stem);
    cands.push(title);
    cands.push(stem);
    cands.push(toTitleCase(stem + "e"));
    cands.push(stem + "en");
    if (fuge === "er" || fuge === "e" || fuge === "") {
      for (const rev of reverseLastUmlaut(title)) cands.push(rev);
    }
  }
  return [...new Set(cands)];
}

export function leadingGermanWord(text) {
  if (typeof text !== "string") return "";
  const trimmed = text.trimStart();
  const match = GERMAN_WORD_RE.exec(trimmed);
  return match ? match[0] : "";
}

/**
 * Splits a German compound word into `{ head, modifier }` using `hasEntry(term)`
 * to validate both components against the loaded dictionary.
 *
 * Returns `null` if the word is too short (< 7 chars) or no valid split exists.
 */
export function splitGermanCompound(word, hasEntry) {
  if (typeof word !== "string" || typeof hasEntry !== "function") return null;
  const clean = word.normalize("NFKC").replace(/\u00AD/g, "").trim();
  if (clean.length < 7) return null;

  // 1. Hyphenated compounds (E-Mail-Adresse, U-Bahn-Station, Deutsch-Kurs)
  const lastHyphen = clean.lastIndexOf("-");
  if (lastHyphen > 0 && lastHyphen < clean.length - 2) {
    const rawMod = clean.slice(0, lastHyphen);
    const rawHead = clean.slice(lastHyphen + 1);
    const matchedHead = headCandidates(rawHead).find((c) => hasEntry(c));
    if (matchedHead) {
      const modTries = [rawMod, toTitleCase(rawMod), rawMod.toLowerCase(), ...modifierCandidates(rawMod)];
      const matchedMod = [...new Set(modTries)].find((c) => c.length >= 2 && hasEntry(c));
      if (matchedMod) {
        return { head: matchedHead, modifier: matchedMod };
      }
    }
  }

  // 2. Solid compounds: try split points preferring longest valid head (smallest split index)
  for (let i = 3; i <= clean.length - 3; i++) {
    const rawMod = clean.slice(0, i);
    const rawHead = clean.slice(i);
    if (rawHead.includes("-")) continue;

    const matchedHead = headCandidates(rawHead).find((c) => hasEntry(c));
    if (!matchedHead) continue;

    const matchedMod = modifierCandidates(rawMod).find((c) => hasEntry(c));
    if (matchedMod) {
      return { head: matchedHead, modifier: matchedMod };
    }
  }

  return null;
}
