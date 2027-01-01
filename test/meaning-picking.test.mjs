// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const HDPopup = require("../extension/render/popup.js");
const { renderAnkiTemplate } = await import("../extension/anki-templates.js");
const { buildAnkiFields } = await import("../extension/anki-values.js");

const {
  analyzeGlossarySenses,
  pruneGlossaryBySenses,
  projectPickedResult,
  extractHanjaVariantsFromText,
  extractRowHanjaInfo,
  matchHanjaGlossaries,
} = HDPopup;

function krdictRow(word, homonym, hanja, pos, level, pronunciation, senses) {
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
          ? { tag: "li", content: [{ tag: "div", content: senses[0] }] }
          : senses.map(sense => ({ tag: "li", content: [{ tag: "div", content: sense }] })),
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
});
