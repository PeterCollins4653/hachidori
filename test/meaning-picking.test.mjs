// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const HDPopup = require("../extension/render/popup.js");
import "../extension/reader-options.js";
const { renderAnkiTemplate } = await import("../extension/anki-templates.js");
const { buildAnkiFields } = await import("../extension/anki-values.js");
const { createAnkiMiningService } = await import("../extension/anki-mining.js");

const {
  analyzeGlossarySenses,
  pruneGlossaryBySenses,
  projectPickedResult,
  extractHanjaVariantsFromText,
  extractRowHanjaInfo,
  matchHanjaGlossaries,
  analyzeCompanionGlossaries,
  resolveDefinitionAreaPick,
} = HDPopup;

function krdictRow(word, homonym, hanja, pos, level, pronunciation, senses, { withExamples = false } = {}) {
  const makeSense = (sense, idx) => ({
    tag: "li",
    content: [
      { tag: "div", content: sense },
      ...(withExamples ? [{
        tag: "details",
        content: [
          { tag: "summary", content: "용례" },
          { tag: "ul", content: [{ tag: "li", content: `예문 ${idx + 1}: ${sense}` }] },
        ],
      }] : []),
    ],
  });
  return JSON.stringify([{
    type: "structured-content",
    content: [
      {
        tag: "div",
        content: [
          { tag: "span", content: [word, { tag: "span", content: homonym }], style: { fontWeight: "bold" } },
          ...(hanja ? [{ tag: "span", title: "word origin", content: `(${hanja})`, style: { color: "#808080" } }] : []),
          " ",
          { tag: "span", content: pos },
          " ",
          { tag: "span", content: level },
        ],
      },
      {
        tag: "div",
        content: [{ tag: "span", content: "발음" }, " ", { tag: "span", content: pronunciation }],
      },
      {
        tag: "ol",
        content: senses.length === 1
          ? makeSense(senses[0], 0)
          : senses.map(makeSense),
      },
    ],
  }]);
}

function naverRow(hanja, senses, withCompounds = false) {
  const content = [];
  if (hanja) content.push({ tag: "div", data: { content: "h" }, content: `(${hanja})` });
  content.push({
    tag: "ol",
    data: { content: senses.length > 1 ? "g" : "l" },
    content: senses.map(sense => ({ tag: "li", content: [{ tag: "div", content: sense }] })),
  });
  if (withCompounds) {
    content.push({ tag: "details", content: [{ tag: "summary", content: "Compounds (2)" }] });
  }
  return JSON.stringify([{ type: "structured-content", content }]);
}

function wtyRow(hanja, senses) {
  return JSON.stringify([{
    type: "structured-content",
    content: [
      {
        tag: "div",
        content: [{
          tag: "div",
          data: { content: "preamble" },
          content: [{
            tag: "details",
            data: { content: "details-entry-Grammar" },
            content: [
              { tag: "summary", content: "Grammar" },
              { tag: "div", data: { content: "Grammar-content" }, content: `호수 • (hosu) (hanja ${hanja})` },
            ],
          }],
        }],
      },
      {
        tag: "ol",
        data: { content: "glosses" },
        lang: "en",
        content: senses.map(sense => ({ tag: "li", content: [{ tag: "div", content: [sense] }] })),
      },
      { tag: "div", data: { content: "backlink" }, content: "Wiktionary" },
    ],
  }]);
}

function hanjaRow(hanja, chars) {
  return JSON.stringify([{
    type: "structured-content",
    content: [
      { tag: "div", data: { content: "h" }, content: `【${hanja}】` },
      ...chars.map(line => ({ tag: "div", data: { content: "r" }, content: line })),
    ],
  }]);
}

test("krdict-en multi-sense pruning keeps headword, Hanja, badges, and pronunciation header", () => {
  const raw = krdictRow("보다", "¹", "", "동사", "초급", "[보다] │ 활용 보아 (봐) · 보니", [
    "see; look at; notice",
    "watch; read",
    "take care of; look after",
  ]);
  const analysis = analyzeGlossarySenses(raw);
  assert.deepEqual(analysis, {
    kind: "ol",
    itemIndex: 0,
    wrapped: false,
    listIndex: 2,
    elementOffset: 2,
    count: 3,
  });

  const pruned = JSON.parse(pruneGlossaryBySenses(raw, new Set([1])));
  const children = pruned[0].content;
  assert.equal(children.length, 3);
  assert.equal(children[1].content[2].content, "[보다] │ 활용 보아 (봐) · 보니");
  assert.equal(children[2].tag, "ol");
  assert.equal(children[2].content.length, 1);
  assert.equal(children[2].content[0].content[0].content, "watch; read");
});

test("naver_ko_en single-<ol> keeps Hanja header and Compounds; multi-<ol> EN-KO rows bail out to row-level", () => {
  const koRow = naverRow("沙果", ["an apple", "fruit"], true);
  const koAnalysis = analyzeGlossarySenses(koRow);
  assert.equal(koAnalysis.kind, "ol");
  assert.equal(koAnalysis.count, 2);

  const pruned = JSON.parse(pruneGlossaryBySenses(koRow, new Set([0])));
  assert.equal(pruned[0].content[0].content, "(沙果)");
  assert.equal(pruned[0].content[1].content.length, 1);
  assert.equal(pruned[0].content[1].content[0].content[0].content, "an apple");
  assert.equal(pruned[0].content[2].tag, "details");

  // Multi-<ol> EN-KO entry stays safely at row-level picking.
  const multiOl = JSON.stringify([{
    type: "structured-content",
    content: [
      { tag: "div", data: { content: "h" }, content: "vt." },
      { tag: "ol", data: { content: "g" }, content: [{ tag: "li", content: "a" }, { tag: "li", content: "b" }] },
      { tag: "div", data: { content: "h" }, content: "vi." },
      { tag: "ol", data: { content: "g" }, content: [{ tag: "li", content: "c" }, { tag: "li", content: "d" }] },
    ],
  }]);
  assert.equal(analyzeGlossarySenses(multiOl), null);
});

test("wty-ko-en multi-sense pruning keeps Grammar/Etymology preamble and backlink", () => {
  const raw = wtyRow("湖水", ["to see", "to look after", "to experience"]);
  const analysis = analyzeGlossarySenses(raw);
  assert.equal(analysis.kind, "ol");
  assert.equal(analysis.elementOffset, 1);
  assert.equal(analysis.count, 3);

  const pruned = JSON.parse(pruneGlossaryBySenses(raw, new Set([1, 2])));
  assert.equal(pruned[0].content[0].content[0].data.content, "preamble");
  assert.equal(pruned[0].content[1].content.length, 2);
  assert.equal(pruned[0].content[1].content[0].content[0].content[0], "to look after");
  assert.equal(pruned[0].content[2].data.content, "backlink");
});

test("korean_grammar numbered div[h] sections prune cleanly while non-numbered Usage headings do not split", () => {
  const rang = JSON.stringify([{
    type: "structured-content",
    content: [
      { tag: "div", data: { content: "h" }, content: "【-랑/이랑】" },
      { tag: "div", data: { content: "h" }, content: "1. Enumeration (and)" },
      { tag: "div", content: "Connects two nouns." },
      { tag: "div", data: { content: "x" }, content: "사과랑 배" },
      { tag: "div", data: { content: "h" }, content: "2. Companionship (together, with)" },
      { tag: "div", content: "Doing together." },
      { tag: "div", data: { content: "x" }, content: "친구랑" },
      { tag: "details", content: [{ tag: "summary", content: "Notes" }] },
      { tag: "div", data: { content: "h" }, content: "Usage" },
      { tag: "div", data: { content: "n" }, content: "Attaches to nouns." },
      { tag: "div", data: { content: "r" }, content: "→ 와/과" },
    ],
  }]);
  const analysis = analyzeGlossarySenses(rang);
  assert.equal(analysis.kind, "sections");
  assert.equal(analysis.count, 2);
  assert.deepEqual(analysis.sections.map(({ start, end }) => [start, end]), [[1, 4], [4, 7]]);

  const pruned = JSON.parse(pruneGlossaryBySenses(rang, new Set([1])));
  const texts = pruned[0].content.map(node => node.content);
  assert.equal(texts[0], "【-랑/이랑】");
  assert.equal(texts[1], "2. Companionship (together, with)");
  assert.equal(texts[2], "Doing together.");
  assert.equal(texts[3], "친구랑");
  assert.equal(pruned[0].content[4].tag, "details");
  assert.equal(texts[5], "Usage");
  assert.equal(texts[7], "→ 와/과");
  assert.ok(!texts.includes("1. Enumeration (and)"));

  // Non-numbered headings (`되다`: title + meaning + Usage) must NOT be split.
  const doeda = JSON.stringify([{
    type: "structured-content",
    content: [
      { tag: "div", data: { content: "h" }, content: "【-되다】" },
      { tag: "div", data: { content: "h" }, content: "To become" },
      { tag: "div", content: "Explanation" },
      { tag: "div", data: { content: "h" }, content: "Usage" },
      { tag: "div", data: { content: "n" }, content: "Notes" },
    ],
  }]);
  assert.equal(analyzeGlossarySenses(doeda), null);
});

test("hanja.zip rows never split individual characters into sub-senses", () => {
  const raw = hanjaRow("湖水", [
    "湖 호수 호 — a lake (12)",
    "水 물 수 — water (4)",
  ]);
  assert.equal(analyzeGlossarySenses(raw), null);
});

test("Case 3 plain string arrays prune accurately and drop form-of tuples", () => {
  const raw = JSON.stringify([["먹다", ["past"]], "to eat", "to live on", "to take"]);
  const analysis = analyzeGlossarySenses(raw);
  assert.deepEqual(analysis, { kind: "items", indices: [1, 2, 3], count: 3 });

  const pruned = JSON.parse(pruneGlossaryBySenses(raw, new Set([1])));
  assert.deepEqual(pruned, ["to live on"]);
});

test("projectPickedResult filters per dictionary, leaves untouched dictionaries intact, and reports pickedDictionaries", () => {
  const kr0 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "¹", "戶數", "명사", "고급", "[호ː쑤]", ["number of houses"]), definitionTags: "", termTags: "" };
  const kr1 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "²", "湖水", "명사", "초급", "[호수]", ["lake"]), definitionTags: "", termTags: "" };
  const nv0 = { dictionary: "Naver KO-EN ｜ EN-KO", glossary: naverRow("好手", ["a good move"]), definitionTags: "", termTags: "" };
  const hj0 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("號數", ["號 number", "數 count"]), definitionTags: "", termTags: "" };
  const hj1 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("湖水", ["湖 lake", "水 water"]), definitionTags: "", termTags: "" };
  const result = {
    matched: "호수",
    term: { expression: "호수", reading: "", rules: "", frequencies: [], pitches: [], glossaries: [kr0, kr1, nv0, hj0, hj1] },
  };

  // Empty picks: returns exact original result reference.
  const empty = projectPickedResult(result, new Map());
  assert.equal(empty.result, result);
  assert.deepEqual(empty.pickedDictionaries, []);

  // Pick kr1 ONLY: krdict filtered to [kr1], Naver and Hanja untouched.
  const krOnly = projectPickedResult(result, new Map([[kr1, "all"]]));
  assert.deepEqual(krOnly.pickedDictionaries, ["한국어기초사전 영어"]);
  assert.deepEqual(krOnly.result.term.glossaries, [kr1, nv0, hj0, hj1]);

  // Pick kr1 AND hj1: both krdict and Hanja filtered independently!
  const both = projectPickedResult(result, new Map([[kr1, "all"], [hj1, "all"]]));
  assert.deepEqual(both.pickedDictionaries, ["한국어기초사전 영어", "Hanja Dictionary"]);
  assert.deepEqual(both.result.term.glossaries, [kr1, nv0, hj1]);
});

test("| fallback pipelines prioritize explicitly picked dictionaries without affecting separate fields", async () => {
  const kr0 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "¹", "戶數", "명사", "고급", "[호ː쑤]", ["number of houses"]), definitionTags: "", termTags: "" };
  const nv0 = { dictionary: "Naver KO-EN ｜ EN-KO", glossary: naverRow("好手", ["a good move"]), definitionTags: "", termTags: "" };
  const hj0 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("好手", ["好 good", "手 hand"]), definitionTags: "", termTags: "" };
  const request = {
    term: { expression: "호수", reading: "", rules: "", frequencies: [], pitches: [], glossaries: [kr0, nv0, hj0] },
    trace: [],
    sentence: "호수",
    matchOffset: 0,
    matched: "호수",
    popupSelectionText: "",
    searchQuery: "호수",
    documentTitle: "",
    dictionaryAliases: {},
    dictionaryIds: {},
    frequencyDictionaries: [],
    pickedDictionaries: ["Naver KO-EN ｜ EN-KO"],
  };
  const templates = {
    Definition: { value: "{single-glossary-한국어기초사전-영어|single-glossary-naver-ko-en-en-ko}" },
    Hanja: { value: "{single-glossary-hanja-dictionary}" },
    Selected: { value: "{glossary-selection}" },
    Bilingual: { value: "{bilingual-definition}" },
  };
  const fields = await buildAnkiFields(
    { ...request, definitionGroups: { bilingual: ["한국어기초사전 영어", "Naver KO-EN ｜ EN-KO"] } },
    templates,
    { definition: async ({ dictionary }) => `[${dictionary}]` },
  );
  // Naver was explicitly picked, so it wins the Definition | pipeline, {glossary-selection},
  // and {bilingual-definition} over untouched krdict!
  assert.equal(fields.Definition, "[Naver KO-EN ｜ EN-KO]");
  assert.equal(fields.Selected, "[Naver KO-EN ｜ EN-KO]");
  assert.equal(fields.Bilingual, "[Naver KO-EN ｜ EN-KO]");
  // Separate Hanja field stays intact!
  assert.equal(fields.Hanja, "[Hanja Dictionary]");

  // Without preferredMarkers, renderAnkiTemplate preserves normal left-to-right fallback order.
  assert.equal(
    renderAnkiTemplate("{single-glossary-a|single-glossary-b}", { "single-glossary-a": "A", "single-glossary-b": "B" }),
    "A"
  );
  assert.equal(
    renderAnkiTemplate("{single-glossary-a|single-glossary-b}", { "single-glossary-a": "A", "single-glossary-b": "B" }, new Set(["single-glossary-b"])),
    "B"
  );
});

test("Hanja extraction and automatic Hanja matching work across krdict-en, naver_ko_en, wty-ko-en, and hanja.zip", () => {
  assert.deepEqual(extractHanjaVariantsFromText("(湖水)"), ["湖水"]);
  assert.deepEqual(extractHanjaVariantsFromText("(沙果/砂果)"), ["沙果", "砂果"]);
  assert.deepEqual(extractHanjaVariantsFromText("(可歎―·可嘆―)"), ["可歎", "可嘆"]);
  assert.deepEqual(extractHanjaVariantsFromText("【尖銳하다】"), ["尖銳"]);
  assert.deepEqual(extractHanjaVariantsFromText("【屬望/囑望하다】"), ["屬望", "囑望"]);

  const kr0 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "¹", "戶數", "명사", "고급", "[호ː쑤]", ["number of houses"]), definitionTags: "", termTags: "" };
  const kr1 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "²", "湖水", "명사", "초급", "[호수]", ["lake"]), definitionTags: "", termTags: "" };
  const krNative = { dictionary: "한국어기초사전 영어", glossary: krdictRow("배", "¹", "", "명사", "초급", "[배]", ["pear"]), definitionTags: "", termTags: "" };
  const nvHosu = { dictionary: "Naver KO-EN ｜ EN-KO", glossary: naverRow("湖水", ["a lake"]), definitionTags: "", termTags: "" };
  const wtyHosu = { dictionary: "wty-ko-en", glossary: wtyRow("湖水", ["lake"]), definitionTags: "", termTags: "" };
  const hj0 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("號數", ["號 number", "數 count"]), definitionTags: "", termTags: "" };
  const hj1 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("湖水", ["湖 lake", "水 water"]), definitionTags: "", termTags: "" };
  const hj2 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("戶數", ["戶 house", "數 count"]), definitionTags: "", termTags: "" };

  assert.deepEqual(extractRowHanjaInfo(kr1.glossary), { isHanjaDict: false, variants: ["湖水"] });
  assert.equal(extractRowHanjaInfo(krNative.glossary), null);
  assert.deepEqual(extractRowHanjaInfo(nvHosu.glossary), { isHanjaDict: false, variants: ["湖水"] });
  assert.deepEqual(extractRowHanjaInfo(wtyHosu.glossary), { isHanjaDict: false, variants: ["湖水"] });
  assert.deepEqual(extractRowHanjaInfo(hj1.glossary), { isHanjaDict: true, variants: ["湖水"] });

  const all = [kr0, kr1, nvHosu, wtyHosu, hj0, hj1, hj2];
  assert.deepEqual(matchHanjaGlossaries(all, [kr1]), [hj1]);
  assert.deepEqual(matchHanjaGlossaries(all, [nvHosu]), [hj1]);
  assert.deepEqual(matchHanjaGlossaries(all, [wtyHosu]), [hj1]);
  assert.deepEqual(matchHanjaGlossaries(all, [kr0, kr1]), [hj2, hj1]);
  assert.deepEqual(matchHanjaGlossaries([krNative, hj0, hj1], [krNative]), []);

  // Variant-set exact preference: `사과 (沙果/砂果)` prefers `【沙果/砂果】` over `【沙果】`,
  // while single-variant `(沙果)` prefers `【沙果】`, and falls back to overlap if exact is absent.
  const krSagwa = { dictionary: "한국어기초사전 영어", glossary: krdictRow("사과", "¹", "沙果/砂果", "명사", "초급", "[사과]", ["apple"]), definitionTags: "", termTags: "" };
  const nvSagwa = { dictionary: "Naver KO-EN ｜ EN-KO", glossary: naverRow("沙果·砂果", ["an apple"]), definitionTags: "", termTags: "" };
  const hjSagwaOne = { dictionary: "Hanja Dictionary", glossary: hanjaRow("沙果", ["沙 sand", "果 fruit"]), definitionTags: "", termTags: "" };
  const hjSagwaBoth = { dictionary: "Hanja Dictionary", glossary: hanjaRow("沙果/砂果", ["沙 sand", "果 fruit", "砂 sand"]), definitionTags: "", termTags: "" };
  const hjApology = { dictionary: "Hanja Dictionary", glossary: hanjaRow("謝過", ["謝 thank", "過 pass"]), definitionTags: "", termTags: "" };
  assert.deepEqual(matchHanjaGlossaries([krSagwa, hjSagwaOne, hjApology, hjSagwaBoth], [krSagwa]), [hjSagwaBoth]);
  assert.deepEqual(matchHanjaGlossaries([nvSagwa, hjSagwaOne, hjApology, hjSagwaBoth], [nvSagwa]), [hjSagwaBoth]);
  assert.deepEqual(matchHanjaGlossaries([krSagwa, hjSagwaOne, hjApology], [krSagwa]), [hjSagwaOne]);
});

test("analyzeCompanionGlossaries links full and [NE] companion dictionaries and prefers no-examples for Anki", () => {
  const krFull1 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "¹", "戶數", "명사", "고급", "[호ː쑤]", ["number of houses"], { withExamples: true }), definitionTags: "", termTags: "" };
  const krFull2 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "²", "湖水", "명사", "초급", "[호수]", ["lake"], { withExamples: true }), definitionTags: "", termTags: "" };
  const krNe1 = { dictionary: "한국어기초사전 영어 [NE]", glossary: krdictRow("호수", "¹", "戶數", "명사", "고급", "[호ː쑤]", ["number of houses"]), definitionTags: "", termTags: "" };
  const krNe2 = { dictionary: "한국어기초사전 영어 [NE]", glossary: krdictRow("호수", "²", "湖水", "명사", "초급", "[호수]", ["lake"]), definitionTags: "", termTags: "" };
  const nv = { dictionary: "Naver KO-EN ｜ EN-KO", glossary: naverRow("湖水", ["a lake"]), definitionTags: "", termTags: "" };
  const hj = { dictionary: "Hanja Dictionary", glossary: hanjaRow("湖水", ["湖 lake", "水 water"]), definitionTags: "", termTags: "" };

  const info = analyzeCompanionGlossaries([krFull1, krFull2, nv, hj, krNe1, krNe2]);
  assert.deepEqual(info.twins.get(krFull1), [krNe1]);
  assert.deepEqual(info.twins.get(krNe1), [krFull1]);
  assert.deepEqual(info.twins.get(krFull2), [krNe2]);
  assert.deepEqual(info.twins.get(krNe2), [krFull2]);
  assert.equal(info.twins.get(nv), undefined);
  assert.equal(info.twins.get(hj), undefined);
  assert.deepEqual([...(info.preferredCompanions.get("한국어기초사전 영어") ?? [])], ["한국어기초사전 영어 [NE]"]);
  assert.equal(info.preferredCompanions.get("한국어기초사전 영어 [NE]"), undefined);

  // Even for rows with zero <details> in the full dictionary, [NE] title still wins.
  const noExFull = { dictionary: "한국어기초사전 영어", glossary: krdictRow("특수", "¹", "", "명사", "중급", "[특쑤]", ["special"]), definitionTags: "", termTags: "" };
  const noExNe = { dictionary: "한국어기초사전 영어 [NE]", glossary: krdictRow("특수", "¹", "", "명사", "중급", "[특쑤]", ["special"]), definitionTags: "", termTags: "" };
  const noExInfo = analyzeCompanionGlossaries([noExFull, noExNe]);
  assert.deepEqual(noExInfo.twins.get(noExFull), [noExNe]);
  assert.deepEqual([...(noExInfo.preferredCompanions.get("한국어기초사전 영어") ?? [])], ["한국어기초사전 영어 [NE]"]);

  // Renamed dictionaries without [NE] still detect preference via <details> count.
  const renamedFull = { ...krFull2, dictionary: "KRDict Reading" };
  const renamedCompact = { ...krNe2, dictionary: "KRDict Mining" };
  const renamedInfo = analyzeCompanionGlossaries([renamedFull, renamedCompact]);
  assert.deepEqual(renamedInfo.twins.get(renamedFull), [renamedCompact]);
  assert.deepEqual([...(renamedInfo.preferredCompanions.get("KRDict Reading") ?? [])], ["KRDict Mining"]);

  // Plain-text rows from unrelated dictionaries must NOT falsely pair.
  const plainA = { dictionary: "Dict Alpha", glossary: JSON.stringify(["cat"]), definitionTags: "", termTags: "" };
  const plainB = { dictionary: "Dict Beta", glossary: JSON.stringify(["cat"]), definitionTags: "", termTags: "" };
  assert.equal(analyzeCompanionGlossaries([plainA, plainB]).twins.size, 0);
});

test("projectPickedResult and Anki markers prioritize [NE] companion over with-examples dictionary while keeping popup order", async () => {
  const krFull1 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "¹", "戶數", "명사", "고급", "[호ː쑤]", ["number of houses"], { withExamples: true }), definitionTags: "", termTags: "" };
  const krFull2 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("호수", "²", "湖水", "명사", "초급", "[호수]", ["lake"], { withExamples: true }), definitionTags: "", termTags: "" };
  const nv = { dictionary: "Naver KO-EN ｜ EN-KO", glossary: naverRow("好手", ["a good move"]), definitionTags: "", termTags: "" };
  const hj1 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("戶數", ["戶 house", "數 count"]), definitionTags: "", termTags: "" };
  const hj2 = { dictionary: "Hanja Dictionary", glossary: hanjaRow("湖水", ["湖 lake", "水 water"]), definitionTags: "", termTags: "" };
  const krNe1 = { dictionary: "한국어기초사전 영어 [NE]", glossary: krdictRow("호수", "¹", "戶數", "명사", "고급", "[호ː쑤]", ["number of houses"]), definitionTags: "", termTags: "" };
  const krNe2 = { dictionary: "한국어기초사전 영어 [NE]", glossary: krdictRow("호수", "²", "湖水", "명사", "초급", "[호수]", ["lake"]), definitionTags: "", termTags: "" };

  const result = {
    matched: "호수",
    term: {
      expression: "호수",
      reading: "",
      rules: "",
      frequencies: [],
      pitches: [],
      // Full krdict is FIRST in popup order; [NE] is last.
      glossaries: [krFull1, krFull2, nv, hj1, hj2, krNe1, krNe2],
    },
  };

  // Picking krFull2 mirrors to krNe2 and auto-picks hj2.
  const picks = new Map([[krFull2, "all"], [krNe2, "all"], [hj2, "all"]]);
  const projected = projectPickedResult(result, picks);
  assert.deepEqual(projected.pickedDictionaries, [
    "한국어기초사전 영어 [NE]",
    "한국어기초사전 영어",
    "Hanja Dictionary",
  ]);
  assert.deepEqual(projected.result.term.glossaries, [krFull2, nv, hj2, krNe2]);

  // Verify every Anki marker kind picks [NE] (with only 호수², no examples) over full krdict.
  const request = {
    ...projected.result,
    pickedDictionaries: projected.pickedDictionaries,
    trace: [],
    sentence: "호수",
    matchOffset: 0,
    matched: "호수",
    popupSelectionText: "",
    searchQuery: "호수",
    documentTitle: "",
    dictionaryAliases: {},
    dictionaryIds: {},
    frequencyDictionaries: [],
    definitionGroups: {
      bilingual: ["한국어기초사전 영어", "한국어기초사전 영어 [NE]", "Naver KO-EN ｜ EN-KO"],
    },
  };
  const renderDef = async ({ dictionary, firstOnly = false }) => {
    const groups = new Map();
    for (const row of request.term.glossaries) {
      if (!groups.has(row.dictionary)) groups.set(row.dictionary, []);
      groups.get(row.dictionary).push(row);
    }
    let selected = [...groups].filter(([name]) => dictionary === undefined || name === dictionary);
    if (firstOnly) {
      const match = request.pickedDictionaries.map(d => selected.find(([name]) => name === d)).find(Boolean);
      selected = match ? [match] : selected.slice(0, 1);
    }
    return selected.map(([name, rows]) => `${name}:${rows.map(r => r.glossary).join("|")}`).join(";");
  };
  const fields = await buildAnkiFields(request, {
    NeFallback: { value: "{single-glossary-한국어기초사전-영어-ne|single-glossary-naver-ko-en-en-ko}" },
    FullFirstFallback: { value: "{single-glossary-한국어기초사전-영어|single-glossary-한국어기초사전-영어-ne}" },
    FirstDef: { value: "{glossary-first}" },
    SelectionDef: { value: "{glossary-selection}" },
    BilingualDef: { value: "{bilingual-definition}" },
    Hanja: { value: "{single-glossary-hanja-dictionary}" },
  }, { definition: renderDef });

  for (const field of ["NeFallback", "FullFirstFallback", "FirstDef", "SelectionDef", "BilingualDef"]) {
    assert.ok(fields[field].startsWith("한국어기초사전 영어 [NE]:"), `${field} should use [NE] dictionary`);
    assert.ok(fields[field].includes("lake"), `${field} should contain picked definition`);
    assert.ok(!fields[field].includes("number of houses"), `${field} must exclude unpicked homograph`);
    assert.ok(!fields[field].includes("용례"), `${field} must exclude examples`);
  }
  assert.ok(fields.Hanja.includes("【湖水】"));
  assert.ok(!fields.Hanja.includes("【戶數】"));

  // Map priority in renderAnkiTemplate beats left-to-right order.
  assert.equal(
    renderAnkiTemplate(
      "{single-glossary-full|single-glossary-ne}",
      { "single-glossary-full": "FULL", "single-glossary-ne": "NE" },
      new Map([["single-glossary-ne", 0], ["single-glossary-full", 1]])
    ),
    "NE"
  );
});

test("companion selective mining works on fresh notes and duplicate notes (Add duplicate and Overwrite)", async () => {
  const krFull1 = { dictionary: "한국어기초사전 영어", glossary: krdictRow("보다", "¹", "", "동사", "초급", "[보다]", ["see", "watch; read", "look after"], { withExamples: true }), definitionTags: "", termTags: "" };
  const krNe1 = { dictionary: "한국어기초사전 영어 [NE]", glossary: krdictRow("보다", "¹", "", "동사", "초급", "[보다]", ["see", "watch; read", "look after"]), definitionTags: "", termTags: "" };
  const rawResult = {
    matched: "보다",
    term: { expression: "보다", reading: "", rules: "", frequencies: [], pitches: [], glossaries: [krFull1, krNe1] },
  };
  // User picks sense #2 ("watch; read") in full krdict → mirrored to [NE].
  const projected = projectPickedResult(rawResult, new Map([[krFull1, new Set([1])], [krNe1, new Set([1])]]));

  let config = {
    ...globalThis.HDReaderOptions.normaliseOptions({}).anki,
    model: "Korean",
    deck: "Korean",
    duplicateScope: "all",
    duplicateBehavior: "new",
    fieldTemplates: {
      Word: { value: "{expression}", overwriteMode: "coalesce" },
      Definition: { value: "{single-glossary-한국어기초사전-영어-ne}", overwriteMode: "overwrite" },
    },
  };
  let nextId = 100;
  const storedNotes = new Map();
  const addedNotes = [];
  const updatedNotes = [];
  const gateway = {
    async discover() {
      return { connected: true, model: "Korean", models: ["Korean"], decks: ["Korean"], fields: ["Word", "Definition"], errors: [] };
    },
    async invoke(action, params) {
      if (action === "canAddNotesWithErrorDetail") return params.notes.map(() => ({ canAdd: true, error: null }));
      if (action === "modelNamesAndIds") return { Korean: 1 };
      if (action === "addNote") {
        const id = ++nextId;
        storedNotes.set(id, { ...params.note.fields });
        addedNotes.push(params.note);
        return id;
      }
      if (action === "notesInfo") {
        return params.notes.map(noteId => ({
          noteId,
          modelName: "Korean",
          cards: [],
          fields: Object.fromEntries(Object.entries(storedNotes.get(noteId)).map(([field, value]) => [field, { value }])),
        }));
      }
      if (action === "updateNoteFields") {
        storedNotes.set(params.note.id, { ...storedNotes.get(params.note.id), ...params.note.fields });
        updatedNotes.push(params.note);
        return null;
      }
      throw new Error(`Unexpected action: ${action}`);
    },
  };
  const duplicateIndex = {
    source: async () => ({ key: "test", model: "Korean", fields: ["word"] }),
    peek: async (_cfg, expr) => ({ wordKey: expr, mature: false, noteIds: [...storedNotes.keys()], cached: storedNotes.size > 0 }),
    lookup: async (_cfg, expr) => ({ wordKey: expr, mature: false, noteIds: [...storedNotes.keys()], cached: false }),
    repair: async (_cfg, expr) => ({ wordKey: expr, mature: false, noteIds: [...storedNotes.keys()], cached: false }),
    async recordWrite() {},
    async has() { return storedNotes.size > 0; },
  };
  const service = createAnkiMiningService({
    gateway,
    readConfig: async () => config,
    duplicateIndex,
    buildFields: async (request, current) => ({
      fields: await buildAnkiFields(request, current.resolved.templates, {
        definition: async ({ dictionary }) => request.term.glossaries
          .filter(row => row.dictionary === dictionary)
          .map(row => row.glossary)
          .join(""),
      }),
    }),
    beforeWrite: async () => {},
    enrich: async () => [],
  });

  const makeRequest = (configKey) => ({
    ...projected.result,
    pickedDictionaries: projected.pickedDictionaries,
    configKey,
    trace: [],
    sentence: "보다",
    matchOffset: 0,
    matched: "보다",
    popupSelectionText: "",
    searchQuery: "보다",
    documentTitle: "",
    dictionaryAliases: {},
    dictionaryIds: {},
    frequencyDictionaries: [],
  });

  // 1. Fresh card (headword does NOT exist in Anki yet)
  const freshStatus = await service.status();
  const freshPreflight = await service.preflight(makeRequest(freshStatus.configKey));
  assert.equal(freshPreflight.state, "addable");
  const freshSubmit = await service.submit(makeRequest(freshStatus.configKey));
  assert.equal(freshSubmit.state, "added");
  assert.equal(addedNotes.length, 1);
  assert.ok(addedNotes[0].fields.Definition.includes("watch; read"));
  assert.ok(!addedNotes[0].fields.Definition.includes("see"));
  assert.ok(!addedNotes[0].fields.Definition.includes("look after"));
  assert.ok(!addedNotes[0].fields.Definition.includes("용례"));

  // 2. Duplicate card with duplicateBehavior: "new" ("Add duplicate")
  const dupPreflight = await service.preflight(makeRequest(freshStatus.configKey));
  assert.equal(dupPreflight.state, "duplicate");
  assert.equal(dupPreflight.canAdd, true);
  const dupSubmit = await service.submit(makeRequest(freshStatus.configKey));
  assert.equal(dupSubmit.state, "added");
  assert.equal(addedNotes.length, 2);
  assert.equal(addedNotes[1].options.allowDuplicate, true);
  assert.ok(addedNotes[1].fields.Definition.includes("watch; read"));
  assert.ok(!addedNotes[1].fields.Definition.includes("see"));
  assert.ok(!addedNotes[1].fields.Definition.includes("용례"));

  // 3. Duplicate card with duplicateBehavior: "overwrite" (pick sense #3 instead)
  config = { ...config, duplicateBehavior: "overwrite" };
  const owStatus = await service.status();
  const projected3 = projectPickedResult(rawResult, new Map([[krFull1, new Set([2])], [krNe1, new Set([2])]]));
  const owRequest = {
    ...makeRequest(owStatus.configKey),
    ...projected3.result,
    pickedDictionaries: projected3.pickedDictionaries,
  };
  const owPreflight = await service.preflight(owRequest);
  assert.equal(owPreflight.state, "duplicate");
  assert.equal(owPreflight.action, "overwrite");
  assert.equal(owPreflight.canAdd, true);
  const owSubmit = await service.submit(owRequest);
  assert.equal(owSubmit.state, "updated");
  assert.equal(updatedNotes.length, 1);
  assert.ok(updatedNotes[0].fields.Definition.includes("look after"));
  assert.ok(!updatedNotes[0].fields.Definition.includes("watch; read"));
  assert.ok(!updatedNotes[0].fields.Definition.includes("용례"));
});

test("resolveDefinitionAreaPick maps sub-sense vs row clicks and guards drags, selections, and controls", () => {
  function makeNode({ tag = "div", classes = [], attrs = {}, dataset = {}, parent = null } = {}) {
    const classSet = new Set(classes);
    const node = {
      nodeType: 1,
      localName: tag,
      dataset,
      parentElement: parent,
      contains(other) {
        for (let cur = other; cur; cur = cur.parentElement) if (cur === node) return true;
        return false;
      },
      matches(selector) {
        return selector.split(",").some(part => {
          const s = part.trim();
          if (s === ".definition-item[data-hd-pickable]") {
            return classSet.has("definition-item") && Object.hasOwn(attrs, "data-hd-pickable");
          }
          if (s === ".gsm-hoshidicts-definitions") return classSet.has("gsm-hoshidicts-definitions");
          if (s === "[data-hd-pick-sense]") return Object.hasOwn(dataset, "hdPickSense");
          return s === tag;
        });
      },
      closest(selector) {
        for (let cur = node; cur; cur = cur.parentElement) {
          if (cur.matches(selector)) return cur;
        }
        return null;
      },
    };
    return node;
  }

  const popup = makeNode({ tag: "div", classes: ["popup"] });
  const definitions = makeNode({ tag: "ol", classes: ["gsm-hoshidicts-definitions"], parent: popup });
  const multiDef = makeNode({
    tag: "li",
    classes: ["definition-item"],
    attrs: { "data-hd-pickable": "" },
    parent: definitions,
  });
  const headerDiv = makeNode({ tag: "div", parent: multiDef });
  const senseLi = makeNode({ tag: "li", dataset: { hdPickSense: "1" }, parent: multiDef });
  const senseTextEl = makeNode({ tag: "div", parent: senseLi });
  const summaryEl = makeNode({ tag: "summary", parent: senseLi });
  const linkEl = makeNode({ tag: "a", parent: senseLi });
  const circleBtn = makeNode({ tag: "button", parent: senseLi });
  const imgEl = makeNode({ tag: "img", parent: senseLi });

  const singleDef = makeNode({
    tag: "li",
    classes: ["definition-item"],
    attrs: { "data-hd-pickable": "" },
    parent: definitions,
  });
  const singleTextEl = makeNode({ tag: "div", parent: singleDef });

  const multiRowControl = {
    glossary: { id: "kr" },
    definition: multiDef,
    analysis: { kind: "ol", count: 3 },
    senseGroups: [{}, {}, {}],
  };
  const singleRowControl = {
    glossary: { id: "hj" },
    definition: singleDef,
    analysis: null,
    senseGroups: [],
  };
  const rowControlsByElement = new Map([
    [multiDef, multiRowControl],
    [singleDef, singleRowControl],
  ]);

  const baseClick = target => ({
    target,
    button: 0,
    detail: 1,
    clientX: 100,
    clientY: 100,
    defaultPrevented: false,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  });

  // 1. Clicking inside a sub-sense targets that exact sub-sense.
  const senseHit = resolveDefinitionAreaPick(baseClick(senseTextEl), {
    dragStart: { x: 100, y: 101 },
    popup,
    rowControlsByElement,
  });
  assert.deepEqual(senseHit, { kind: "sense", rowControl: multiRowControl, senseIndex: 1, senseCount: 3 });

  // Text-node event target inside a sub-sense is normalized to its parent element.
  const textNodeHit = resolveDefinitionAreaPick(baseClick({ nodeType: 3, parentElement: senseTextEl }), {
    dragStart: { x: 100, y: 100 },
    popup,
    rowControlsByElement,
  });
  assert.deepEqual(textNodeHit, { kind: "sense", rowControl: multiRowControl, senseIndex: 1, senseCount: 3 });

  // 2. Clicking the row header outside sub-senses or a single-sense row targets the whole row.
  assert.deepEqual(
    resolveDefinitionAreaPick(baseClick(headerDiv), { popup, rowControlsByElement }),
    { kind: "row", rowControl: multiRowControl },
  );
  assert.deepEqual(
    resolveDefinitionAreaPick(baseClick(singleTextEl), { popup, rowControlsByElement }),
    { kind: "row", rowControl: singleRowControl },
  );

  // 3. Compact layout falls back to row pick for inline `items` senses, but keeps `ol` senses.
  const itemsRowControl = {
    glossary: { id: "plain" },
    definition: multiDef,
    analysis: { kind: "items", count: 3 },
    senseGroups: [{}, {}, {}],
  };
  assert.deepEqual(
    resolveDefinitionAreaPick(baseClick(senseTextEl), {
      popup,
      rowControlsByElement: new Map([[multiDef, itemsRowControl]]),
      compactLayout: true,
    }),
    { kind: "row", rowControl: itemsRowControl },
  );
  assert.deepEqual(
    resolveDefinitionAreaPick(baseClick(senseTextEl), { popup, rowControlsByElement, compactLayout: true }),
    { kind: "sense", rowControl: multiRowControl, senseIndex: 1, senseCount: 3 },
  );

  // 4. Interactive descendants are ignored (preventing double-toggles & preserving native actions).
  for (const interactive of [summaryEl, linkEl, circleBtn, imgEl]) {
    assert.equal(resolveDefinitionAreaPick(baseClick(interactive), { popup, rowControlsByElement }), null);
  }

  // 5. Drags, active text selections, double-clicks, modifiers, and blurred states are ignored.
  assert.equal(resolveDefinitionAreaPick(baseClick(senseTextEl), {
    dragStart: { x: 90, y: 100 },
    popup,
    rowControlsByElement,
  }), null);
  assert.equal(resolveDefinitionAreaPick(baseClick(senseTextEl), {
    popup,
    rowControlsByElement,
    selection: { isCollapsed: false, anchorNode: senseTextEl },
  }), null);
  assert.equal(resolveDefinitionAreaPick({ ...baseClick(senseTextEl), detail: 2 }, { popup, rowControlsByElement }), null);
  assert.equal(resolveDefinitionAreaPick({ ...baseClick(senseTextEl), shiftKey: true }, { popup, rowControlsByElement }), null);
  assert.equal(resolveDefinitionAreaPick({ ...baseClick(senseTextEl), defaultPrevented: true }, { popup, rowControlsByElement }), null);

  definitions.dataset.definitionBlurState = "blurred";
  assert.equal(resolveDefinitionAreaPick(baseClick(senseTextEl), { popup, rowControlsByElement }), null);
  definitions.dataset.definitionBlurState = "pending";
  assert.equal(resolveDefinitionAreaPick(baseClick(senseTextEl), { popup, rowControlsByElement }), null);
});

// Optional jsdom DOM & interaction contract test (runs whenever jsdom is available).
let JSDOM = null;
try {
  const jsdomPath = require.resolve("jsdom", {
    paths: [
      process.env.HACHIDORI_JSDOM || resolve(import.meta.dirname, "tooling"),
      resolve(process.env.XDG_CACHE_HOME || resolve(homedir(), ".cache"), "hachidori-e2e"),
    ],
  });
  ({ JSDOM } = require(jsdomPath));
} catch {
  // jsdom is optional when running pure Node contracts without test/tooling installed.
}

test("Default popup click-to-pick DOM, lazy clear pill, and currentEntry tracking", { skip: !JSDOM }, t => {
  const { window } = new JSDOM('<p>보다</p><div id="popup"></div>', {
    pretendToBeVisual: true,
    runScripts: "outside-only",
    url: "https://extension.test/",
  });
  for (const file of ["reader-options.js", "external-links.js", "render/glossary.js", "render/popup.js"]) {
    window.eval(readFileSync(new URL(`../extension/${file}`, import.meta.url), "utf8"));
  }
  const { document, HDGlossary, HDPopup, HDReaderOptions } = window;
  const popup = document.getElementById("popup");
  const view = HDPopup.createPopupView({
    document,
    window,
    popup,
    positionPopup() {},
    appendExpressionRuby: HDGlossary.appendExpressionRuby,
    appendTextOnlyGlossary: HDGlossary.appendTextOnlyGlossary,
    parseTagList: HDGlossary.parseTagList,
    createPronunciationPitchAccent: HDGlossary.createPronunciationPitchAccent,
  });
  t.after(() => { view.destroy(); window.close(); });
  const source = document.querySelector("p");
  const candidate = { anchor: source, query: "보다", sentence: "보다", sourceElements: [source], matchOffset: 0 };

  // 1. Single-meaning entry renders zero pick buttons and no clear pill.
  const singleResult = {
    matched: "하나",
    deinflected: "하나",
    trace: [],
    term: {
      expression: "하나",
      reading: "",
      rules: "",
      frequencies: [],
      pitches: [],
      glossaries: [{ dictionary: "D", glossary: JSON.stringify(["one"]), definitionTags: "", termTags: "" }],
    },
  };
  view.renderResults([singleResult], candidate, HDReaderOptions.normaliseOptions({}));
  assert.equal(popup.querySelectorAll(".gsm-hoshidicts-pick-button").length, 0);
  assert.equal(popup.querySelector(".gsm-hoshidicts-pick-clear"), null);

  // 2. Multi-sense krdict + Hanja entry: picking sense #2 keeps header & leaves Hanja untouched.
  const krRow = {
    dictionary: "한국어기초사전 영어",
    glossary: krdictRow("보다", "¹", "", "동사", "초급", "[보다]", ["see", "watch; read", "look after"]),
    definitionTags: "",
    termTags: "",
  };
  const hjRow = {
    dictionary: "Hanja Dictionary",
    glossary: hanjaRow("湖水", ["湖 lake", "水 water"]),
    definitionTags: "",
    termTags: "",
  };
  const multiResult = {
    matched: "보다",
    deinflected: "보다",
    trace: [],
    term: { expression: "보다", reading: "", rules: "", frequencies: [], pitches: [], glossaries: [krRow, hjRow] },
  };
  view.renderResults([multiResult], candidate, HDReaderOptions.normaliseOptions({}));
  assert.equal(popup.querySelector(".gsm-hoshidicts-pick-clear"), null);

  // Yomitan DOM parity: definition-item className is untouched.
  const defItems = [...popup.querySelectorAll(".definition-item")];
  assert.deepEqual(defItems.map(el => el.className), ["definition-item", "definition-item"]);

  const senseButtons = [...popup.querySelectorAll(".gsm-hoshidicts-pick-sense")];
  assert.equal(senseButtons.length, 3);
  assert.equal(senseButtons[1].lang, "en");
  senseButtons[1].click();

  assert.equal(defItems[0].dataset.hdPick, "partial");
  assert.equal(defItems[0].closest(".gsm-hoshidicts-glossary-card").dataset.hdHasPicks, "true");
  assert.equal(defItems[1].closest(".gsm-hoshidicts-glossary-card").dataset.hdHasPicks, undefined);

  const clearBtn = popup.querySelector(".gsm-hoshidicts-pick-clear");
  assert.ok(clearBtn);
  assert.match(clearBtn.textContent, /1 picked/);

  const projected = view.projectMiningResult(multiResult);
  assert.deepEqual(projected.pickedDictionaries, ["한국어기초사전 영어"]);
  assert.equal(projected.result.term.glossaries.length, 2);
  const prunedKr = JSON.parse(projected.result.term.glossaries[0].glossary);
  assert.equal(prunedKr[0].content[1].content[2].content, "[보다]");
  assert.equal(prunedKr[0].content[2].content.length, 1);
  assert.equal(prunedKr[0].content[2].content[0].content[0].content, "watch; read");
  assert.equal(projected.result.term.glossaries[1], hjRow);

  clearBtn.click();
  assert.equal(popup.querySelector(".gsm-hoshidicts-pick-clear"), null);
  assert.equal(view.projectMiningResult(multiResult).result, multiResult);

  // 3. Whole-area clicking: click sense text directly, then click row preamble outside senses.
  const senseText = defItems[0].querySelector('[data-hd-pick-sense="2"] > div');
  assert.ok(senseText);
  senseText.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
  senseText.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 50, clientY: 50 }));
  assert.equal(defItems[0].dataset.hdPick, "partial");
  assert.equal(senseButtons[2].getAttribute("aria-pressed"), "true");

  // Clicking the Hanja single-sense row body toggles that whole row.
  const hjBody = defItems[1].querySelector(".gsm-hoshidicts-glossary-content");
  hjBody.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 50, clientY: 80 }));
  hjBody.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 50, clientY: 80 }));
  assert.equal(defItems[1].dataset.hdPick, "selected");
});
