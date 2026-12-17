// Canonical Korean deinflection regression suite covering Chimahon Analyzer cases,
// irregular conjugations, vowel contractions, noun+copula, 아니다 variants,
// archaic/web-novel endings, quotative contractions, and unspaced auxiliaries.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const PACK_DIR = join(REPO_ROOT, "extension", "vendor", "languages", "ko");

const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const JONG = [
  "", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ",
  "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
];
const V_SPLIT = { "ㅘ": "ㅗㅏ", "ㅙ": "ㅗㅐ", "ㅚ": "ㅗㅣ", "ㅝ": "ㅜㅓ", "ㅞ": "ㅜㅔ", "ㅟ": "ㅜㅣ", "ㅢ": "ㅡㅣ" };
const V_JOIN = Object.fromEntries(Object.entries(V_SPLIT).map(([k, v]) => [v, k]));
const J_SPLIT = {
  "ㄳ": "ㄱㅅ", "ㄵ": "ㄴㅈ", "ㄶ": "ㄴㅎ", "ㄺ": "ㄹㄱ", "ㄻ": "ㄹㅁ", "ㄼ": "ㄹㅂ",
  "ㄽ": "ㄹㅅ", "ㄾ": "ㄹㅌ", "ㄿ": "ㄹㅍ", "ㅀ": "ㄹㅎ", "ㅄ": "ㅂㅅ",
};
const J_JOIN = Object.fromEntries(Object.entries(J_SPLIT).map(([k, v]) => [v, k]));

function disassembleFull(s) {
  let out = "";
  for (const ch of s) {
    const c = ch.charCodeAt(0) - 0xAC00;
    if (c >= 0 && c < 11172) {
      const v = JUNG[Math.floor((c % 588) / 28)];
      const j = JONG[c % 28];
      out += CHO[Math.floor(c / 588)] + (V_SPLIT[v] || v) + (J_SPLIT[j] || j);
    } else out += ch;
  }
  return out;
}

function assembleFull(s) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const ci = CHO.indexOf(s[i]);
    if (ci >= 0 && i + 1 < s.length) {
      let vLen = 1;
      let vChar = s[i + 1];
      if (i + 2 < s.length && V_JOIN[s[i + 1] + s[i + 2]]) {
        vChar = V_JOIN[s[i + 1] + s[i + 2]];
        vLen = 2;
      }
      const ji = JUNG.indexOf(vChar);
      if (ji >= 0) {
        let ti = 0;
        let step = 1 + vLen;
        const p = i + step;
        if (p + 1 < s.length && J_JOIN[s[p] + s[p + 1]] && !(p + 2 < s.length && JUNG.indexOf(s[p + 2]) >= 0)) {
          ti = JONG.indexOf(J_JOIN[s[p] + s[p + 1]]);
          step += 2;
        } else if (p < s.length && JONG.indexOf(s[p]) > 0 && !(p + 1 < s.length && JUNG.indexOf(s[p + 1]) >= 0)) {
          ti = JONG.indexOf(s[p]);
          step += 1;
        }
        out += String.fromCharCode(0xAC00 + ci * 588 + ji * 28 + ti);
        i += step;
        continue;
      }
    }
    out += s[i++];
  }
  return out;
}

const CASES = [
  // Irregulars & contractions (compound Jamo critical)
  ["들어서", ["들다", "듣다"]],
  ["도와서", ["돕다"]],
  ["고마워", ["고맙다"]],
  ["고마웠다", ["고맙다"]],
  ["나아서", ["나다", "낫다"]],
  ["달라서", ["다르다"]],
  ["불러", ["부르다"]],
  ["불렀다", ["부르다"]],
  ["써서", ["쓰다"]],
  ["파래서", ["파랗다"]],
  ["압니다", ["알다"]],
  ["아니까", ["알다"]],
  ["갖췄다", ["갖추다"]],
  ["나눴다", ["나누다"]],
  ["나눠", ["나누다"]],
  ["찾아왔다", ["찾아오다"]],
  ["찾아온다", ["찾아오다"]],
  ["찾아봐", ["찾아보다"]],
  ["찾아왔다고", ["찾아오다"]],
  ["됐다", ["되다"]],
  ["돼", ["되다"]],
  ["갔다", ["가다"]],
  ["섰다", ["서다"]],
  ["냈다", ["내다"]],
  ["켰다", ["켜다"]],
  ["했다", ["하다"]],
  ["예뻐지셨습니다", ["예쁘다", "예뻐지다"]],

  // Noun + copula stripping
  ["사과야", ["사과"]],
  ["선생님이야", ["선생님"]],
  ["사과예요", ["사과"]],
  ["사과에요", ["사과"]],
  ["선생님이에요", ["선생님"]],
  ["선생님이예요", ["선생님"]],
  ["사과라도", ["사과"]],
  ["학생이라고", ["학생"]],
  ["입니다만", ["이다"]],

  // 아니다 contractions & variants
  ["아니야", ["아니다"]],
  ["아니에요", ["아니다"]],
  ["아니예요", ["아니다"]],
  ["아녜요", ["아니다"]],
  ["아녀요", ["아니다"]],
  ["아니어서", ["아니다"]],
  ["아니었다", ["아니다"]],
  ["아니였다", ["아니다"]],
  ["아니라도", ["아니다"]],
  ["아니라서", ["아니다"]],

  // Custom web-novel / archaic / quotative / unspaced auxiliary rules
  ["먹는다고", ["먹다"]],
  ["먹겠도다", ["먹다"]],
  ["읽지않다", ["읽다"]],
  ["먹지않았다", ["먹다"]],
  ["읽고있다", ["읽다"]],
  ["먹고싶다", ["먹다"]],
  ["먹어봤다", ["먹다"]],
  ["먹어버렸다", ["먹다"]],
  ["가랬어", ["가다"]],
  ["먹댔어요", ["먹다"]],
];

test("Hachidori WASM Korean parser passes all canonical regression cases", async () => {
  const { default: createHoshidicts } = await import(
    "file:///" + join(REPO_ROOT, "extension", "vendor", "hoshidicts.mjs").replace(/\\/g, "/")
  );
  const M = await createHoshidicts();
  const call = (name, ret, types, args) => M.ccall(name, ret, types, args);
  call("hdw_init_storage", "number", ["number"], [0]);

  const langJson = readFileSync(join(PACK_DIR, "language.json"), "utf8");
  const transformsJson = readFileSync(join(PACK_DIR, "transforms.json"), "utf8");
  const loaded = call("hdw_language_load", "number", ["string", "string"], [langJson, transformsJson]);
  assert.equal(loaded, 1, `Failed to load KO pack: ${call("hdw_last_error", "string", [], [])}`);

  const failures = [];
  for (const [input, expected] of CASES) {
    const raw = JSON.parse(call("hdw_deinflect", "string", ["string", "string"], [disassembleFull(input), "ko"]));
    const candidates = new Set((raw.results || []).map(r => assembleFull(r.text)));
    const missing = expected.filter(e => !candidates.has(e));
    if (missing.length > 0) {
      failures.push(`"${input}" missing [${missing.join(", ")}], got [${[...candidates].slice(0, 8).join(", ")}]`);
    }
  }

  assert.equal(failures.length, 0, `Korean deinflection failures (${failures.length}):\n${failures.join("\n")}`);
});
