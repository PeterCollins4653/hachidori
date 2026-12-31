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
  ["나아서", ["낫다"]],
  ["나서", ["나다"]],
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

  // Noun + copula stripping (including 1-syllable vowel nouns & conjugated copulas)
  ["배예요", ["배"]],
  ["차야", ["차"]],
  ["집이에요", ["집"]],
  ["사과야", ["사과"]],
  ["선생님이야", ["선생님"]],
  ["사과예요", ["사과"]],
  ["사과에요", ["사과"]],
  ["선생님이에요", ["선생님"]],
  ["선생님이예요", ["선생님"]],
  ["사과라도", ["사과"]],
  ["학생이라고", ["학생"]],
  ["입니다만", ["이다"]],
  ["때임", ["때"]],
  ["학생이었어", ["학생"]],
  ["선생님이셨어요", ["선생님"]],
  ["친군데", ["친구"]],
  ["친구잖아요", ["친구"]],
  ["친구거든요", ["친구"]],
  ["학생이라니", ["학생"]],
  ["친굴까", ["친구"]],
  ["학생이었을텐데", ["학생"]],
  ["친구일지도", ["친구"]],
  ["친구래요", ["친구"]],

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
  ["먹지않았지만", ["먹다"]],
  ["먹지못했지만", ["먹다"]],
  ["먹지마세요", ["먹다"]],
  ["읽고있다", ["읽다"]],
  ["읽고있으면", ["읽다"]],
  ["먹고싶다", ["먹다"]],
  ["먹고싶은데", ["먹다"]],
  ["먹어봤다", ["먹다"]],
  ["먹어봤자", ["먹다"]],
  ["가봤다", ["가다"]],
  ["먹어버렸다", ["먹다"]],
  ["먹어버리면", ["먹다"]],
  ["써놓았다", ["쓰다"]],
  ["살거야", ["살다"]],
  ["도울거야", ["돕다"]],
  ["걸을거야", ["걷다"]],
  ["하실거예요", ["하다"]],
  ["할꺼야", ["하다"]],
  ["만들꺼예요", ["만들다"]],
  ["먹을께요", ["먹다"]],
  ["가랬어", ["가다"]],
  ["먹댔어요", ["먹다"]],
  ["먹대서", ["먹다"]],
  ["먹댔는데", ["먹다"]],
  ["했더래", ["하다"]],
  ["먹으랬는데", ["먹다"]],
  ["가쟀어", ["가다"]],
  ["먹자더라", ["먹다"]],

  // Generalized unspaced auxiliaries, compound endings & irregular stacking
  ["도와줘", ["돕다"]],
  ["만들어드렸어", ["만들다"]],
  ["적어뒀다", ["적다"]],
  ["울어댔다", ["울다"]],
  ["이겨낼", ["이기다"]],
  ["열려있어", ["열리다"]],
  ["누워있었다", ["눕다"]],
  ["구워먹었다", ["굽다"]],
  ["걸어갔다", ["걷다"]],
  ["물어봤어요", ["묻다"]],
  ["실어놨어", ["싣다"]],
  ["지어놨다", ["짓다"]],
  ["불러줬어", ["부르다"]],
  ["흘러내렸다", ["흐르다"]],
  ["퍼줬어", ["푸다"]],
  ["아파보여", ["아프다"]],
  ["좋아보인다", ["좋다"]],
  ["여쭤봤어요", ["여쭈다"]],
  ["알려주셨습니다", ["알리다"]],
  ["읽고계세요", ["읽다"]],
  ["알게됐다", ["알다"]],
  ["가곤했다", ["가다"]],
  ["갈텐데", ["가다"]],
  ["추웠을텐데", ["춥다"]],
  ["할테니까", ["하다"]],
  ["잊어버렸을텐데", ["잊다"]],
  ["먹어야돼", ["먹다"]],
  ["가야해요", ["가다"]],
  ["할수있다", ["하다"]],
  ["할수밖에", ["하다"]],
  ["할줄알아", ["하다"]],
  ["갈줄몰랐어", ["가다"]],
  ["먹을줄이야", ["먹다"]],
  ["갈것같다", ["가다"]],
  ["죽을뻔했다", ["죽다"]],
  ["모르는척했다", ["모르다"]],
  ["갈지도", ["가다"]],
  ["할듯", ["하다"]],

  // Intentional connectives (chained through -(으)려고 / -(으)ㄹ려고)
  ["먹으려다가", ["먹다"]],
  ["살려다가", ["살다"]],
  ["도우려다가", ["돕다"]],
  ["걸으려다가", ["걷다"]],
  ["만들려는", ["만들다"]],
  ["드시려던", ["들다"]],
  ["될려나", ["되다"]],
  ["먹을려나", ["먹다"]],

  // Verb delimiters, derivational suffixes & colloquial web-novel spellings
  ["먹질", ["먹다"]],
  ["잊어만", ["잊다"]],
  ["먹기만", ["먹다"]],
  ["먹고만", ["먹다"]],
  ["공주다워요", ["공주"]],
  ["사랑스러워요", ["사랑"]],
  ["평화로워요", ["평화"]],
  ["됬는데", ["되다"]],
  ["안되요", ["안되다"]],
  ["순", ["수"]],
  ["땐", ["때"]],

  // PR #210 gap fixes: consonant -되, 하-contractions (§40), spoken/quotative extras, written connectives
  ["먹되", ["먹다"]],
  ["듣되", ["듣다"]],
  ["생각지", ["생각하다"]],
  ["생각지도", ["생각하다"]],
  ["생각건대", ["생각하다"]],
  ["간편치", ["간편하다"]],
  ["흔치", ["흔하다"]],
  ["간편케", ["간편하다"]],
  ["먹느냬", ["먹다"]],
  ["좁으냬", ["좁다"]],
  ["먹었잖니", ["먹다"]],
  ["먹데", ["먹다"]],
  ["먹어선", ["먹다"]],
  ["하는거야", ["하다"]],
  ["가려구", ["가다"]],
  ["맛있더라구요", ["맛있다"]],
  ["먹었다구", ["먹다"]],
  ["있읍니다", ["있다"]],
  ["주쇼", ["주다"]],
  ["먹건마는", ["먹다"]],
  ["간들", ["가다"]],
  ["가나마", ["가다"]],
  ["가니만큼", ["가다"]],
  ["갈뿐더러", ["가다"]],
  ["가련만", ["가다"]],
  ["가려니와", ["가다"]],
  ["가렷다", ["가다"]],
  ["갑디다", ["가다"]],

  // Modern Korean grammar additions (from korean_grammar audit)
  ["간대도", ["가다"]],
  ["먹는다거나", ["먹다"]],
  ["간다든지", ["가다"]],
  ["갔다던데", ["가다"]],
  ["먹는답시고", ["먹다"]],
  ["가려거든", ["가다"]],
  ["먹으려는데", ["먹다"]],
  ["가렴", ["가다"]],
  ["먹는데도", ["먹다"]],
  ["가면서도", ["가다"]],
  ["먹고서야", ["먹다"]],
  ["먹기는요", ["먹다"]],
  ["먹습니다만", ["먹다"]],
  ["먹는지라", ["먹다"]],
  ["학생인지라", ["학생"]],
  ["먹어서인지", ["먹다"]],
  ["좋구만요", ["좋다"]],
  ["친구라는", ["친구"]],
  ["사랑이란", ["사랑"]],
  ["친구랄까", ["친구"]],
  ["학생이랍니다", ["학생"]],
  ["아냐", ["아니다"]],
  ["누굴", ["누구"]],
  ["사랑스런", ["사랑"]],
  ["알게해줘", ["알다"]],
  ["보고파", ["보다"]],
  ["좋긴해", ["좋다"]],

  // Restored contractions & spaced -고/구 싶다
  ["먹고 싶어요", ["먹다"]],
  ["먹구 싶어", ["먹다"]],
  ["가구 싶다", ["가다"]],
  ["누군", ["누구"]],
  ["어딜", ["어디"]],
  ["어딘", ["어디"]],
  ["아버진", ["아버지"]],
  ["엄만", ["엄마"]],
  ["아빤", ["아빠"]],
  ["이야긴", ["이야기"]],
  ["전시횐", ["전시회"]],
  ["전시횔", ["전시회"]],
];

const NEGATIVE_CASES = [
  // Upstream hoshidicts cases.tsv negatives (irregulars, stem constraints, noun+particle traps)
  ["나아서", "나다"],
  ["나아요", "나다"],
  ["나아도", "나다"],
  ["나았다", "나다"],
  ["몰라요", "몰다"],
  ["불러요", "불다"],
  ["달라요", "달다"],
  ["들은", "들다"],
  ["들으면", "들다"],
  ["가습니다", "가다"],
  ["넓니다", "널다"],
  ["감기로", "감다"],
  ["사고는", "사다"],
  ["물건만", "물다"],
  ["걸려", "걸다"],
  ["네", "다"],
  ["아서", "다"],
  ["어서", "다"],
  ["에요", "다"],
  ["말야", "말다"],
  // Guarded false-positive traps from PR #210 triage
  ["정치", "정하다"],
  ["가구", "가다"],
  ["안되", "안다"],
  ["오락", "오다"],
  ["파란", "파다"],
];

test("Hachidori WASM Korean parser passes all canonical and negative regression cases", async () => {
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

  for (const [input, forbidden] of NEGATIVE_CASES) {
    const raw = JSON.parse(call("hdw_deinflect", "string", ["string", "string"], [disassembleFull(input), "ko"]));
    const candidates = new Set((raw.results || []).map(r => assembleFull(r.text)));
    if (candidates.has(forbidden)) {
      failures.push(`"${input}" unexpectedly produced forbidden "${forbidden}"`);
    }
  }

  // Verify bare copula forms -> 이다 carry v (krdict-en/naver_ko_en), ida (korean_grammar/kty), and particle
  for (const copulaSurface of ["입니다만", "입니다", "이에요", "예요", "이라서", "이야", "이라면"]) {
    const parsed = JSON.parse(call("hdw_deinflect", "string", ["string", "string"], [disassembleFull(copulaSurface), "ko"]));
    const idaMatches = (parsed.results || []).filter(r => assembleFull(r.text) === "이다");
    assert.ok(idaMatches.length > 0, `${copulaSurface} should deinflect to 이다`);
    const allConds = new Set(idaMatches.flatMap(r => r.conditions || []));
    for (const expectedCond of ["v", "ida", "particle"]) {
      assert.ok(
        allConds.has(expectedCond),
        `${copulaSurface} -> 이다 should include condition "${expectedCond}", got [${[...allConds].join(", ")}]`,
      );
    }
  }

  assert.equal(failures.length, 0, `Korean deinflection failures (${failures.length}):\n${failures.join("\n")}`);
});
