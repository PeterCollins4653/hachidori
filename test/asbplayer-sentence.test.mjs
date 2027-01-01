// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { resolve } from "node:path";
import vm from "node:vm";
import { buildAnkiFields } from "../extension/anki-values.js";

const require = createRequire(import.meta.url);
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
  // Fall back to the minimal DOM harness below when jsdom is not installed locally.
}

const SENTENCE_SOURCE = readFileSync(new URL("../extension/sentence.js", import.meta.url), "utf8");
const SCAN_SOURCE = readFileSync(new URL("../extension/content-scan.js", import.meta.url), "utf8");

// Minimal DOM harness used only when jsdom is absent, implementing the exact
// subset of DOM APIs exercised by content-scan.js.
function createMiniDom() {
  const Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
  const NodeFilter = {
    SHOW_ELEMENT: 1,
    SHOW_TEXT: 4,
    FILTER_ACCEPT: 1,
    FILTER_REJECT: 2,
    FILTER_SKIP: 3,
  };
  const BLOCK_TAGS = new Set(["body", "div", "p", "li", "td", "th"]);

  function matchesSimple(el, selector) {
    return selector.split(",").some(part => {
      const tokens = part.trim().split(/\s+/u);
      const matchAtom = (node, atom) => {
        if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
        let rest = atom;
        const tagMatch = /^[a-z][a-z0-9-]*/u.exec(rest);
        if (tagMatch) {
          if (node.localName !== tagMatch[0]) return false;
          rest = rest.slice(tagMatch[0].length);
        }
        while (rest.length > 0) {
          if (rest.startsWith(".")) {
            const m = /^\.([a-zA-Z0-9_-]+)/u.exec(rest);
            if (!m || !node.classes.has(m[1])) return false;
            rest = rest.slice(m[0].length);
          } else if (rest.startsWith("[")) {
            const m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/u.exec(rest);
            if (!m || !node.attrs.has(m[1])) return false;
            if (m[2] !== undefined && node.attrs.get(m[1]) !== m[2]) return false;
            rest = rest.slice(m[0].length);
          } else {
            return false;
          }
        }
        return true;
      };
      if (!matchAtom(el, tokens[tokens.length - 1])) return false;
      let cursor = el.parentElement;
      for (let i = tokens.length - 2; i >= 0; i -= 1) {
        while (cursor && !matchAtom(cursor, tokens[i])) cursor = cursor.parentElement;
        if (!cursor) return false;
        cursor = cursor.parentElement;
      }
      return true;
    });
  }

  class MiniNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentElement = null;
      this.childNodes = [];
    }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
    getRootNode() { return document; }
    contains(other) {
      for (let cur = other; cur; cur = cur.parentElement) if (cur === this) return true;
      return false;
    }
  }

  class MiniText extends MiniNode {
    constructor(value) {
      super(Node.TEXT_NODE);
      this.nodeValue = value;
    }
    get textContent() { return this.nodeValue; }
  }

  class MiniElement extends MiniNode {
    constructor(tag, attrs = {}, style = {}) {
      super(Node.ELEMENT_NODE);
      this.localName = tag.toLowerCase();
      this.attrs = new Map(Object.entries(attrs));
      this.classes = new Set((attrs.class || "").split(/\s+/u).filter(Boolean));
      this.style = {
        display: BLOCK_TAGS.has(this.localName) ? "block" : "inline",
        visibility: "visible",
        whiteSpace: "normal",
        whiteSpaceCollapse: "",
        writingMode: "horizontal-tb",
        ...style,
      };
    }
    get textContent() { return this.childNodes.map(c => c.textContent).join(""); }
    append(...children) {
      for (const child of children) {
        const node = typeof child === "string" ? new MiniText(child) : child;
        node.parentElement = this;
        this.childNodes.push(node);
      }
      return this;
    }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (matchesSimple(cur, selector)) return cur;
      }
      return null;
    }
  }

  function orderOf(root) {
    const list = [];
    const visit = node => {
      list.push(node);
      for (const child of node.childNodes) visit(child);
    };
    visit(root);
    return list;
  }

  function createTreeWalker(root, whatToShow, filter) {
    const accept = typeof filter === "function" ? filter : filter?.acceptNode;
    const accepted = [];
    const walk = node => {
      for (const child of node.childNodes) {
        const mask = child.nodeType === Node.ELEMENT_NODE ? NodeFilter.SHOW_ELEMENT : NodeFilter.SHOW_TEXT;
        if ((whatToShow & mask) === 0) {
          walk(child);
          continue;
        }
        const decision = accept ? accept(child) : NodeFilter.FILTER_ACCEPT;
        if (decision === NodeFilter.FILTER_REJECT) continue;
        if (decision === NodeFilter.FILTER_ACCEPT) accepted.push(child);
        walk(child);
      }
    };
    walk(root);
    const all = orderOf(root);
    const indexOf = node => all.indexOf(node);
    const walker = {
      currentNode: root,
      nextNode() {
        const cur = indexOf(walker.currentNode);
        const next = accepted.find(n => indexOf(n) > cur) ?? null;
        if (next) walker.currentNode = next;
        return next;
      },
      previousNode() {
        const cur = indexOf(walker.currentNode);
        for (let i = accepted.length - 1; i >= 0; i -= 1) {
          if (indexOf(accepted[i]) < cur) {
            walker.currentNode = accepted[i];
            return accepted[i];
          }
        }
        return null;
      },
    };
    return walker;
  }

  function createRange() {
    const range = {
      startContainer: null,
      startOffset: 0,
      endContainer: null,
      endOffset: 0,
      get commonAncestorContainer() {
        for (let cur = range.startContainer; cur; cur = cur.parentElement) {
          if (cur.contains(range.endContainer)) return cur;
        }
        return document.body;
      },
      setStart(node, offset) { range.startContainer = node; range.startOffset = offset; },
      setEnd(node, offset) { range.endContainer = node; range.endOffset = offset; },
      selectNodeContents(node) {
        range.startContainer = node;
        range.startOffset = 0;
        range.endContainer = node;
        range.endOffset = node.nodeType === Node.TEXT_NODE ? node.nodeValue.length : node.childNodes.length;
      },
      intersectsNode(node) {
        const all = orderOf(document.body);
        const a = all.indexOf(range.startContainer);
        const b = all.indexOf(range.endContainer);
        const i = all.indexOf(node);
        return i >= a && i <= b;
      },
      comparePoint(node) {
        const all = orderOf(document.body);
        const i = all.indexOf(node);
        const b = all.indexOf(range.endContainer);
        if (i > b) return 1;
        return 0;
      },
      toString() {
        if (range.startContainer === range.endContainer && range.startContainer.nodeType === Node.TEXT_NODE) {
          return range.startContainer.nodeValue.slice(range.startOffset, range.endOffset);
        }
        return "";
      },
    };
    return range;
  }

  const body = new MiniElement("body");
  const document = { body, createTreeWalker, createRange };
  const window = {
    document,
    Node,
    NodeFilter,
    getComputedStyle(el) {
      let whiteSpace = el.style.whiteSpace;
      if (whiteSpace === "normal") {
        for (let cur = el.parentElement; cur; cur = cur.parentElement) {
          if (cur.style.whiteSpace !== "normal") { whiteSpace = cur.style.whiteSpace; break; }
        }
      }
      return { ...el.style, whiteSpace };
    },
  };
  const context = vm.createContext({ window, document, Node, NodeFilter });
  context.globalThis = context;
  vm.runInContext(SENTENCE_SOURCE, context);
  vm.runInContext(SCAN_SOURCE, context);
  const el = (tag, attrs = {}, children = [], style = {}) => {
    const node = new MiniElement(tag, attrs, style);
    node.append(...children);
    return node;
  };
  return {
    document,
    el,
    scanner: context.HDContent.createPageScanner({ isOurNode: () => false }),
  };
}

function buildFixture(t, setup) {
  if (JSDOM) {
    const dom = new JSDOM("<!doctype html><html><body></body></html>", { runScripts: "outside-only" });
    t.after(() => dom.window.close());
    const { window } = dom;
    window.eval(SENTENCE_SOURCE);
    window.eval(SCAN_SOURCE);
    const el = (tag, attrs = {}, children = [], style = {}) => {
      const node = window.document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      for (const [k, v] of Object.entries(style)) node.style[k] = v;
      for (const child of children) {
        node.append(typeof child === "string" ? window.document.createTextNode(child) : child);
      }
      return node;
    };
    const refs = setup(el, window.document.body);
    return {
      document: window.document,
      scanner: window.HDContent.createPageScanner({ isOurNode: () => false }),
      ...refs,
    };
  }
  const mini = createMiniDom();
  const refs = setup(mini.el, mini.document.body);
  return { document: mini.document, scanner: mini.scanner, ...refs };
}

function scanCandidate(scanner, document, node, offset, matched, lineJoiner = " ") {
  const styleCache = new Map();
  const sourceElements = scanner.collectSentenceSources(node, document.body, styleCache);
  const matchStart = scanner.sourceOffset(sourceElements, node, offset);
  const cueSentence = scanner.subtitleCueSentence(node, offset, styleCache, lineJoiner);
  const candidate = scanner.withSentence({
    anchor: node.parentElement,
    sourceElements,
    ...(cueSentence ?? {}),
  }, matchStart, 1, styleCache);
  // Mirror renderTermReply refining the sentence to the full matched word.
  scanner.refineSentence(candidate, matched.length);
  return candidate;
}

test("asbplayer multi-line Korean cue (pre-wrap newline) captures full sentence and exact Anki cloze", async t => {
  const { document, scanner, span } = buildFixture(t, (el, body) => {
    const span = el("span", {
      "data-track": "0",
      "data-asb-subtitle-index": "11",
      "data-asb-subtitle-key": "0%3A84940424-68a4-4691-8b4c-dd0cf8f9f7b4%3A11",
      "data-asb-subtitle-copy-cue": "",
    }, ["답안지는 시험지 사이에 끼우시고\n뒷줄에서 걷어 주세요"]);
    body.append(el("div", { class: "asbplayer-subtitles-container-bottom asb-playback-paused" }, [
      el("div", { class: "asbplayer-subtitles" }, [span], { whiteSpace: "pre-wrap" }),
    ]));
    return { span };
  });

  const textNode = span.firstChild;
  const word = "걷어";
  const offset = textNode.nodeValue.indexOf(word);

  const candidate = scanCandidate(scanner, document, textNode, offset, word, " ");
  assert.equal(candidate.sentence, "답안지는 시험지 사이에 끼우시고 뒷줄에서 걷어 주세요");
  assert.equal(candidate.sentence.slice(candidate.matchOffset, candidate.matchOffset + word.length), word);

  const fields = await buildAnkiFields({
    term: { expression: "걷다", reading: "", rules: "v", glossaries: [], frequencies: [], pitches: [] },
    trace: [],
    sentence: candidate.sentence,
    matchOffset: candidate.matchOffset,
    matched: word,
    popupSelectionText: "",
    searchQuery: word,
    documentTitle: "",
    dictionaryAliases: {},
    dictionaryIds: {},
    frequencyDictionaries: [],
  }, {
    Sentence: { value: "{sentence}", overwriteMode: "overwrite" },
    ClozePrefix: { value: "{cloze-prefix}", overwriteMode: "overwrite" },
    ClozeBody: { value: "{cloze-body}", overwriteMode: "overwrite" },
    ClozeSuffix: { value: "{cloze-suffix}", overwriteMode: "overwrite" },
  }, {
    definition: () => "",
  });

  assert.equal(fields.Sentence, "답안지는 시험지 사이에 끼우시고 뒷줄에서 <b>걷어</b> 주세요");
  assert.equal(fields.ClozePrefix, "답안지는 시험지 사이에 끼우시고 뒷줄에서 ");
  assert.equal(fields.ClozeBody, "걷어");
  assert.equal(fields.ClozeSuffix, " 주세요");
});

test("asbplayer multi-line Korean cue keeps full cue verbatim from either line and across punctuation or quotes", t => {
  const { document, scanner, cue1, cue2, cue3 } = buildFixture(t, (el, body) => {
    const cue1 = el("span", { "data-track": "0", "data-asb-subtitle-key": "k1" }, ["진심으로 궁금해서\n여쭤보는 건데"]);
    const cue2 = el("span", { "data-track": "0", "data-asb-subtitle-key": "k2" }, ["입시에 '충분히'란 말이 성립한다 생각하세요?"]);
    const cue3 = el("span", { "data-track": "0", "data-asb-subtitle-key": "k3" }, ["잠깐만요.\n뒷줄에서 걷어 주세요"]);
    body.append(el("div", { class: "asbplayer-subtitles" }, [cue1, cue2, cue3], { whiteSpace: "pre-wrap" }));
    return { cue1, cue2, cue3 };
  });

  const cue1Node = cue1.firstChild;
  const line1 = scanCandidate(scanner, document, cue1Node, cue1Node.nodeValue.indexOf("진심으로"), "진심으로", " ");
  assert.equal(line1.sentence, "진심으로 궁금해서 여쭤보는 건데");
  assert.equal(line1.matchOffset, 0);

  const line2 = scanCandidate(scanner, document, cue1Node, cue1Node.nodeValue.indexOf("여쭤보는"), "여쭤보는", " ");
  assert.equal(line2.sentence, "진심으로 궁금해서 여쭤보는 건데");
  assert.equal(line2.matchOffset, 10);

  const cue2Node = cue2.firstChild;
  const quoted = scanCandidate(scanner, document, cue2Node, cue2Node.nodeValue.indexOf("충분히"), "충분히", " ");
  assert.equal(quoted.sentence, "입시에 '충분히'란 말이 성립한다 생각하세요?");
  assert.equal(quoted.sentence.slice(quoted.matchOffset, quoted.matchOffset + 3), "충분히");

  const cue3Node = cue3.firstChild;
  const twoSentence = scanCandidate(scanner, document, cue3Node, cue3Node.nodeValue.indexOf("걷어"), "걷어", " ");
  assert.equal(twoSentence.sentence, "잠깐만요. 뒷줄에서 걷어 주세요");
  assert.equal(twoSentence.sentence.slice(twoSentence.matchOffset, twoSentence.matchOffset + 2), "걷어");
});

test("asbplayer cue handles <br>, nested line blocks, Japanese lineJoiner, and skips <rt> furigana", t => {
  const { document, scanner, brSecond, blockSecond, rainRuby } = buildFixture(t, (el, body) => {
    const brSecond = el("span", {}, ["뒷줄에서 걷어 주세요"]);
    const brCue = el("span", { "data-asb-subtitle-key": "br" }, [
      el("span", {}, ["답안지는 시험지 사이에 끼우시고"]),
      el("br"),
      brSecond,
    ]);
    const blockSecond = el("div", {}, ["뒷줄에서 걷어 주세요"]);
    const blockCue = el("div", { class: "asbplayer-subtitles" }, [
      el("div", {}, ["답안지는 시험지 사이에 끼우시고"]),
      blockSecond,
    ]);
    const rainRuby = el("ruby", {}, ["雨", el("rt", {}, ["あめ"])]);
    const jaCue = el("span", { "data-asb-subtitle-key": "ja" }, [
      el("ruby", {}, ["明日", el("rt", {}, ["あした"])]),
      "は\n",
      rainRuby,
      "が降る",
    ]);
    body.append(
      el("div", { class: "asbplayer-subtitles" }, [brCue]),
      blockCue,
      el("div", { class: "asbplayer-subtitles" }, [jaCue], { whiteSpace: "pre-wrap" }),
    );
    return { brSecond, blockSecond, rainRuby };
  });

  const brNode = brSecond.firstChild;
  const brResult = scanCandidate(scanner, document, brNode, brNode.nodeValue.indexOf("걷어"), "걷어", " ");
  assert.equal(brResult.sentence, "답안지는 시험지 사이에 끼우시고 뒷줄에서 걷어 주세요");
  assert.equal(brResult.sentence.slice(brResult.matchOffset, brResult.matchOffset + 2), "걷어");

  const blockNode = blockSecond.firstChild;
  const blockResult = scanCandidate(scanner, document, blockNode, blockNode.nodeValue.indexOf("걷어"), "걷어", " ");
  assert.equal(blockResult.sentence, "답안지는 시험지 사이에 끼우시고 뒷줄에서 걷어 주세요");
  assert.equal(blockResult.sentence.slice(blockResult.matchOffset, blockResult.matchOffset + 2), "걷어");

  const jaResult = scanCandidate(scanner, document, rainRuby.firstChild, 0, "雨", "");
  assert.equal(jaResult.sentence, "明日は雨が降る");
  assert.equal(jaResult.matchOffset, 3);
});

test("asbplayer dual subtitle tracks stay isolated from one another", t => {
  const { document, scanner, track0 } = buildFixture(t, (el, body) => {
    const track0 = el("span", { "data-track": "0", "data-asb-subtitle-index": "11", "data-asb-subtitle-key": "t0" }, [
      "진심으로 궁금해서\n여쭤보는 건데",
    ]);
    const track1 = el("span", { "data-track": "1", "data-asb-subtitle-index": "11", "data-asb-subtitle-key": "t1" }, [
      "I'm asking because\nI'm genuinely curious",
    ]);
    body.append(el("div", { class: "asbplayer-subtitles-container-bottom" }, [
      el("div", { class: "asbplayer-subtitles" }, [track0, track1], { whiteSpace: "pre-wrap" }),
    ]));
    return { track0 };
  });

  const track0Node = track0.firstChild;
  const result = scanCandidate(scanner, document, track0Node, track0Node.nodeValue.indexOf("여쭤보는"), "여쭤보는", " ");
  assert.equal(result.sentence, "진심으로 궁금해서 여쭤보는 건데");
  assert.equal(result.sentence.includes("curious"), false);
});

test("exact selection inside an asbplayer multi-line cue keeps the full cue sentence", t => {
  const { document, scanner, cue } = buildFixture(t, (el, body) => {
    const cue = el("span", { "data-track": "0", "data-asb-subtitle-key": "sel" }, [
      "답안지는 시험지 사이에 끼우시고\n뒷줄에서 걷어 주세요",
    ]);
    body.append(el("div", { class: "asbplayer-subtitles" }, [cue], { whiteSpace: "pre-wrap" }));
    return { cue };
  });

  const textNode = cue.firstChild;

  // Single-line selection on line 2.
  const singleRange = document.createRange();
  const singleStart = textNode.nodeValue.indexOf("걷어");
  singleRange.setStart(textNode, singleStart);
  singleRange.setEnd(textNode, singleStart + 2);
  const single = scanner.withSentence({
    anchor: cue,
    exactSelection: true,
    rawSelectionText: singleRange.toString(),
    sourceElements: [cue],
    ...scanner.selectionSentence(singleRange, new Map(), " "),
  }, singleStart, 2, new Map());
  assert.equal(single.sentence, "답안지는 시험지 사이에 끼우시고 뒷줄에서 걷어 주세요");
  assert.equal(scanner.sentenceMatchedText(single, "걷어"), "걷어");

  // Selection spanning across the line break.
  const crossRange = document.createRange();
  const crossStart = textNode.nodeValue.indexOf("끼우시고");
  const crossEnd = textNode.nodeValue.indexOf("뒷줄에서") + 4;
  crossRange.setStart(textNode, crossStart);
  crossRange.setEnd(textNode, crossEnd);
  const cross = scanner.withSentence({
    anchor: cue,
    exactSelection: true,
    rawSelectionText: crossRange.toString(),
    sourceElements: [cue],
    ...scanner.selectionSentence(crossRange, new Map(), " "),
  }, crossStart, crossEnd - crossStart, new Map());
  assert.equal(cross.sentence, "답안지는 시험지 사이에 끼우시고 뒷줄에서 걷어 주세요");
  assert.equal(scanner.sentenceMatchedText(cross, ""), "끼우시고 뒷줄에서");
});

test("non-asbplayer page elements still terminate sentences at line breaks", t => {
  const { document, scanner, plainPre, plainBr } = buildFixture(t, (el, body) => {
    const plainPre = el("p", {}, ["답안지는 시험지 사이에 끼우시고\n뒷줄에서 걷어 주세요"], { whiteSpace: "pre-wrap" });
    const plainBr = el("p", {}, ["답안지는 시험지 사이에 끼우시고", el("br"), "뒷줄에서 걷어 주세요"]);
    body.append(plainPre, plainBr);
    return { plainPre, plainBr };
  });

  const preNode = plainPre.firstChild;
  const preResult = scanCandidate(scanner, document, preNode, preNode.nodeValue.indexOf("걷어"), "걷어", " ");
  assert.equal(preResult.sentence, "뒷줄에서 걷어 주세요");

  const brNode = plainBr.lastChild;
  const brResult = scanCandidate(scanner, document, brNode, brNode.nodeValue.indexOf("걷어"), "걷어", " ");
  assert.equal(brResult.sentence, "뒷줄에서 걷어 주세요");
});
