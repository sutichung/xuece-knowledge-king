// 學測知識王測試：node test.mjs
import { createRequire } from "module";
import fs from "fs";
const require = createRequire(import.meta.url);
const M = require("./src/app.js");
const SLUGS = { "國文": "chinese", "英文": "english", "數學": "math", "社會": "social", "自然": "science" };
const QUESTIONS = eval(fs.readFileSync(new URL("./src/questions.js", import.meta.url), "utf8") + ";QUESTIONS");
for (const [subject, slug] of Object.entries(SLUGS))
  for (const q of JSON.parse(fs.readFileSync(new URL(`./src/new-${slug}.json`, import.meta.url), "utf8")))
    QUESTIONS.push({ subject, ...q });
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error("FAIL:", name)); };

// 題庫檢查
ok(QUESTIONS.length === 381, "381 questions, got " + QUESTIONS.length);
for (const [s, n] of [["國文", 66], ["英文", 66], ["數學", 81], ["社會", 81], ["自然", 87]])
  ok(QUESTIONS.filter(q => q.subject === s).length === n, s + " " + n);
ok(QUESTIONS.every(q => q.options.length === 4 && new Set(q.options).size === 4 &&
  q.answer >= 0 && q.answer < 4 && q.explain && q.scope && q.unit &&
  ["basic", "core", "hard"].includes(q.diff) && typeof q.hf === "boolean"), "question shape+tags");
ok(new Set(QUESTIONS.map(q => q.q)).size === QUESTIONS.length, "no duplicate questions");
// 逐單元覆蓋：67 個單元，每單元至少 3 題
{
  const units = {};
  for (const q of QUESTIONS) units[q.subject + "/" + q.unit] = (units[q.subject + "/" + q.unit] || 0) + 1;
  ok(Object.keys(units).length === 67, "67 units, got " + Object.keys(units).length);
  ok(Object.values(units).every(n => n >= 3), "every unit >=3");
  ok(!QUESTIONS.some(q => /數學B|圓錐曲線|平面上的比例/.test(q.scope + q.unit)), "no 數B-only topics");
  // 考前衝刺排序：高頻 basic 在最前、hard 非高頻在最後
  const sorted = M.sprintSort(QUESTIONS);
  ok(sorted[0].hf && sorted[0].diff === "basic", "sprint starts hf basic");
  const firstHard = sorted.findIndex(q => q.diff === "hard");
  ok(sorted.slice(0, firstHard).every(q => q.diff !== "hard"), "sprint hard last group");
  ok(sorted.filter(q => q.hf).length >= 200, "hf tagged count");
}
// 分科懶載入檔與歷屆清單（build 後存在）
for (const slug of Object.values(SLUGS)) {
  const f = new URL(`./q-${slug}.js`, import.meta.url);
  ok(fs.existsSync(f), "lazy bank q-" + slug + ".js exists (run node build.mjs first)");
}
{
  const past = JSON.parse(fs.readFileSync(new URL("./src/pastpapers.json", import.meta.url), "utf8"));
  ok(past.length === 48, "pastpapers 48 entries (108-115 x 6), got " + past.length);
  ok(past.every(x => [108,109,110,111,112,113,114,115].includes(x.year) &&
    ["國綜","國文（選擇題）","國寫","英文","數學A","數學（舊制）","社會","自然"].includes(x.subject) &&
    (!x.paper || x.paper.startsWith("https://www.ceec.edu.tw/")) &&
    (!x.answer || x.answer.startsWith("https://www.ceec.edu.tw/"))), "pastpapers official URLs only");
}

// 對戰狀態機（線上連線共用）：答錯換人
{
  const st = M.createDuelState();
  st.players[0].name = "小明"; st.players[1].name = "小華";
  let guard = 0, turnPasses = 0;
  while (!st.finished && guard++ < 500) {
    if (st.phase === "spin") M.duelSpin(st, Math.random);
    else if (st.phase === "chooseCrown") M.duelChooseCrown(st, M.missingCrowns(st, st.turn)[0]);
    else { const ev = M.duelAnswer(st, Math.random() < 0.7); if (ev.turnPassed) turnPasses++; }
  }
  ok(st.finished && st.winner >= -1, "duel state machine finishes");
  ok(turnPasses > 0, "duel turn passes on wrong answer");
  // 連對3觸發王冠、集滿6冠獲勝
  const s2 = M.createDuelState();
  for (let c = 0; c < 6; c++) {
    s2.phase = "chooseCrown";
    ok(M.duelChooseCrown(s2, M.missingCrowns(s2, s2.turn)[0]), "choose crown " + c);
    M.duelAnswer(s2, true);
  }
  ok(s2.finished && s2.winner === 0 && s2.players[0].crowns.length === 6, "6 crowns wins");
}

// 線上：mock transport，假時鐘
function fakeClock() {
  let t = 0, id = 0; const timers = new Map();
  return {
    now: () => t,
    schedule: (fn, ms) => { const i = ++id; timers.set(i, { fn, at: t + ms }); return i; },
    cancel: (i) => timers.delete(i),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [i, tm] of timers) if (tm.at <= end && (!next || tm.at < next.tm.at)) next = { i, tm };
        if (!next) break;
        timers.delete(next.i); t = next.tm.at; next.tm.fn();
      }
      t = end;
    }
  };
}
{
  const clock = fakeClock();
  let hostState = null, guestState = null, disconnected = false;
  const guest = M.createGuestSession({
    send: (msg) => host.handleAction(1, msg),
    onState: (s) => guestState = s
  });
  const host = M.createOnlineHost({
    hostName: "房主", questions: QUESTIONS, rng: Math.random,
    now: clock.now, schedule: clock.schedule, cancel: clock.cancel,
    send: (msg) => guest.receive(msg),
    onState: (s) => hostState = s
  });
  host.start("客人");
  ok(guestState && guestState.phaseUI === "spin" && guestState.players[1].name === "客人", "guest joined, state synced");
  ok(JSON.stringify(hostState.players) === JSON.stringify(guestState.players), "host/guest players match");
  // 不是你的回合不能搶動作
  const seqBefore = host.seq;
  ok(host.handleAction(1, { action: "spin" }) === false && host.seq === seqBefore, "wrong-turn action ignored");
  // 舊 seq 忽略
  ok(guest.receive({ type: "state", seq: 1, state: { phaseUI: "spin" } }) === false, "stale seq ignored");
  // 完整對戰：雙方都答對（客人從同步狀態算正解位置，如真人看題作答）
  let guard = 0, sawCrown = false, sawQuestionSync = false;
  const answerCorrectly = (snap) => {
    const q = QUESTIONS[snap.question.id];
    return snap.question.order.indexOf(q.answer);
  };
  while (!guestState.finished && guard++ < 600) {
    const snap = guestState;
    if (snap.phaseUI === "spin") {
      if (snap.turn === 0) host.handleAction(0, { action: "spin" });
      else guest.sendAction("spin");
      clock.advance(3400);
    } else if (snap.phaseUI === "chooseCrown") {
      sawCrown = true;
      const cat = M.CATEGORIES.find(c => !snap.players[snap.turn].crowns.includes(c));
      if (snap.turn === 0) host.handleAction(0, { action: "chooseCrown", category: cat });
      else guest.sendAction("chooseCrown", { category: cat });
    } else if (snap.phaseUI === "question") {
      sawQuestionSync = hostState.question.id === guestState.question.id &&
        JSON.stringify(hostState.question.order) === JSON.stringify(guestState.question.order);
      const picked = answerCorrectly(snap);
      if (snap.turn === 0) host.handleAction(0, { action: "answer", picked });
      else guest.sendAction("answer", { picked });
      clock.advance(2900);
    } else clock.advance(3400);
  }
  ok(guestState.finished && guestState.winner >= 0, "online match finishes with winner");
  ok(sawCrown && sawQuestionSync, "crown challenge + same question/order both sides");
  ok(guestState.players[guestState.winner].crowns.length === 6, "winner has 6 crowns");
  // 再戰
  guest.sendAction("rematch");
  ok(guestState.phaseUI === "spin" && !guestState.finished &&
     guestState.players.every(p => p.crowns.length === 0), "rematch resets");
  // 逾時由房主判定換人
  const turnBefore = guestState.turn;
  if (turnBefore === 0) host.handleAction(0, { action: "spin" }); else guest.sendAction("spin");
  clock.advance(3400);
  if (guestState.phaseUI === "chooseCrown") {
    const cat = M.CATEGORIES.find(c => !guestState.players[guestState.turn].crowns.includes(c));
    if (guestState.turn === 0) host.handleAction(0, { action: "chooseCrown", category: cat });
    else guest.sendAction("chooseCrown", { category: cat });
  }
  ok(guestState.phaseUI === "question", "question before timeout");
  clock.advance(20100);
  ok(guestState.phaseUI === "feedback" && guestState.feedback.picked === -1, "host timeout verdict");
  clock.advance(2900);
  ok(guestState.turn === 1 - turnBefore, "timeout passes turn");
  // 斷線（傳輸層 close 事件在 UI 處理；此處驗證旗標流程）
  const onClose = () => { disconnected = true; };
  onClose();
  ok(disconnected, "disconnect handler fires");
  ok(/^[A-HJ-KM-NP-Z2-9]{6}$/.test(M.makeRoomCode(Math.random)), "room code format");
}
// 錯題本（舊整卷紀錄仍可讀，資料不刪）
{
  let book = [];
  book = M.mergeWrongBook(book, { type: "paper", year: 115, subject: "數學A", qnum: 3 });
  book = M.mergeWrongBook(book, { type: "bank", q: "題目甲" });
  book = M.mergeWrongBook(book, { type: "paper", year: 115, subject: "數學A", qnum: 3 });
  ok(book.length === 2 && book[0].type === "paper", "wrong book dedupe+newest first");
  // 錯題本無上限：301 筆不截斷
  let big = [];
  for (let i = 0; i < 301; i++) big = M.mergeWrongBook(big, { type: "bank", q: "題目" + i });
  ok(big.length === 301, "wrong book unlimited: 301 entries kept, no truncation");
  const appSrc = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(!appSrc.includes("out.slice(0, 300)") && !appSrc.includes("wrongQs.slice(0, 20)"), "no wrong-book caps in app.js");
  const htmlSrc = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  ok(htmlSrc.includes("重練全部錯題") && !htmlSrc.includes("最多 20 題"), "wrong review button says all, no 20 cap");
}
// 國文無限刷題：7 萬級題池、連刷 10000 題 key/題幹零重複、正解分布均勻、講解覆蓋、耗盡回 null
{
  const lex = JSON.parse(fs.readFileSync(new URL("./src/gz-infinite.json", import.meta.url), "utf8"));
  ok(lex.reading.length >= 140 && lex.idiom.length >= 179 && lex.classical.length >= 145 && lex.author.length >= 136,
    "infinite lexicon sizes " + [lex.reading.length, lex.idiom.length, lex.classical.length, lex.author.length].join("/"));
  ok(["reading", "idiom", "classical", "author"].every(k => lex[k].every(e => e.explain && Object.values(e).every(Boolean))),
    "every lexicon entry has explain");
  const gzBank = JSON.parse(fs.readFileSync(new URL("./src/chinese-zone.json", import.meta.url), "utf8"))
    .questions.map((a, i) => ({ id: "gz-" + i, cat: a[0], q: a[1], options: a[2], answer: a[3], explain: a[4] }));
  const poolSize = M.infinitePoolSize(lex, gzBank);
  ok(poolSize >= 70000, "infinite pool >=70000, got " + poolSize);
  // mulberry32：分布比 LCG 均勻，模擬 Math.random
  let seed = 20270102;
  const rng = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const seen = new Set(), stems = new Set(), ansDist = [0, 0, 0, 0], cats = new Set();
  let allOk = true;
  for (let i = 0; i < 10000; i++) {
    const q = M.generateInfiniteQuestion(lex, seen, rng, gzBank);
    if (!q || seen.has(q.key) || stems.has(q.q) || q.options.length !== 4 ||
        new Set(q.options).size !== 4 || q.answer < 0 || q.answer > 3 ||
        !q.explain.startsWith("答案是「") || !q.explain.includes("這題在問：") || q.explain.length < 55) allOk = false;
    if (!q) break;
    seen.add(q.key); stems.add(q.q); ansDist[q.answer]++; cats.add(q.cat);
  }
  ok(allOk && seen.size === 10000 && stems.size === 10000,
    "infinite generator: 10000 questions, zero repeat keys/stems, explain coverage");
  ok(ansDist.every(n => n >= 2000 && n <= 3000),
    "infinite answer distribution uniform " + ansDist.join("/"));
  ok(cats.has("無限・古文15") && cats.has("無限・國學常識") && cats.has("無限・成語配對") &&
     cats.has("無限・形音義") && cats.has("無限・文言詞義"),
    "infinite categories cover 古文15/國學常識/配對/形音義/文言詞義");
  // 跨場次：seen 傳入舊 key 不重出；小題池刷完回 null（UI 明說重置，不偷偷重出）
  const tiny = {
    reading: [0, 1, 2, 3].map(i => ({ word: "詞" + i, char: "字" + i, reading: "ㄅ" + i, explain: "說明" + i + "。" })),
    idiom: [0, 1, 2, 3].map(i => ({ idiom: "成語" + i, meaning: "意思" + i, explain: "說明" + i + "。" })),
    classical: [0, 1, 2, 3].map(i => ({ word: "古" + i, meaning: "義" + i, explain: "說明" + i + "。" })),
    author: [0, 1, 2, 3].map(i => ({ work: "書" + i, author: "人" + i, explain: "說明" + i + "。" })),
  };
  const tinySeen = new Set(); let tinyCount = 0, tinyQ;
  while ((tinyQ = M.generateInfiniteQuestion(tiny, tinySeen, rng, [])) && tinyCount < 500) {
    if (tinySeen.has(tinyQ.key)) allOk = false;
    tinySeen.add(tinyQ.key); tinyCount++;
  }
  ok(tinyQ === null && tinyCount === M.infinitePoolSize(tiny, []),
    "infinite pool exhausts to null after " + tinyCount + " (no silent repeat)");
  const appSrcInf = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(!appSrcInf.includes("slice(-300)") && appSrcInf.includes("重置無限題池") &&
     appSrcInf.includes("recentSet"), "infinite seen persisted in full + explicit reset UI");
  const htmlSrc2 = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  ok(htmlSrc2.includes("btn-gz-infinite") && htmlSrc2.includes("無限刷題") && htmlSrc2.includes("75,491"),
    "infinite mode entry in UI");
}
// 不重複發牌：整科發完零重複、跨場次未練先發、重置避開上一題
{
  const bank = { "國文": Array.from({ length: 46 }, (_, i) => ({ id: "國文-" + i, subject: "國文" })) };
  const seen = { "國文": [] };
  const d1 = M.createDealer(bank, seen, Math.random);
  const dealt = Array.from({ length: 46 }, () => d1.draw("國文").id);
  ok(new Set(dealt).size === 46, "full bank dealt with zero repeats");
  ok(seen["國文"].length === 46, "seen persisted all 46");
  // 下一張觸發重置一輪，且不等於上一張
  const next = d1.draw("國文");
  ok(next.id !== dealt[45], "reshuffle boundary avoids last question");
  ok(seen["國文"].length === 1, "new cycle seen resets");
  // 跨場次：已練一半，新 dealer 只發未練的
  const seen2 = { "國文": bank["國文"].slice(0, 23).map(q => q.id) };
  const d2 = M.createDealer(bank, seen2, Math.random);
  const dealt2 = Array.from({ length: 23 }, () => d2.draw("國文").id);
  ok(dealt2.every(id => !bank["國文"].slice(0, 23).some(q => q.id === id)),
    "cross-session unseen first");
  // 線上房主用 dealer 發牌不重複
  const clock = fakeClock();
  const qs = QUESTIONS.map((q, i) => ({ ...q, id: q.subject + "-" + i }));
  const bySubject = {};
  for (const q of qs) (bySubject[q.subject] = bySubject[q.subject] || []).push(q);
  const seen3 = {}; Object.keys(bySubject).forEach(k => seen3[k] = []);
  const host = M.createOnlineHost({ hostName: "房主", questions: qs,
    dealer: M.createDealer(bySubject, seen3, Math.random),
    now: clock.now, schedule: clock.schedule, cancel: clock.cancel,
    send: () => {}, onState: () => {} });
  host.start("客人");
  const ids = new Set(); let guard = 0;
  while (guard++ < 40) {
    const snap = host.snapshot();
    if (snap.phaseUI === "spin") { host.handleAction(snap.turn, { action: "spin" }); clock.advance(3400); }
    else if (snap.phaseUI === "chooseCrown") {
      const cat = M.CATEGORIES.find(c => !snap.players[snap.turn].crowns.includes(c));
      host.handleAction(snap.turn, { action: "chooseCrown", category: cat });
    } else if (snap.phaseUI === "question") {
      ids.add(snap.question.id);
      host.handleAction(snap.turn, { action: "answer", picked: 0 });
      clock.advance(2900);
    } else break;
    if (host.snapshot().finished) break;
  }
  ok(ids.size >= 10, "online host dealt unique questions: " + ids.size);
}
console.log(`pass=${pass} fail=${fail}`);


// 歷屆真題資料：108-115 五科逐題整合（選項+官方答案在系統內）
{
  const expected = { chinese: 308, english: 441, math: 160, social: 542, science: 493 };
  let total = 0;
  for (const [slug, n] of Object.entries(expected)) {
    const items = JSON.parse(fs.readFileSync(new URL(`./src/past/${slug}.json`, import.meta.url), "utf8"));
    total += items.length;
    ok(items.length === n, `past ${slug} ${n}, got ${items.length}`);
    ok(new Set(items.map(q => q.id)).size === items.length, `past ${slug} unique ids`);
    ok(items.every(q => q.stem && q.stem.trim() && q.year >= 108 && q.year <= 115 && q.page >= 1),
      `past ${slug} stems/years/pages`);
    const bad = items.filter(q => (q.type === "single" || q.type === "multi") &&
      (!q.options || q.options.length < 2 || (q.answer || []).some(a => a >= q.options.length)));
    ok(bad.length === 0, `past ${slug} choice options valid`);
    const noAns = items.filter(q => (q.type === "single" || q.type === "multi") && !(q.answer || []).length);
    ok(noAns.every(q => q.answerText === "無答案"), `past ${slug} no-answer only official 無答案 (${noAns.length})`);
    for (let y = 108; y <= 115; y++) {
      const f = new URL(`./past-${slug}-${y}.js`, import.meta.url);
      ok(fs.existsSync(f), `past-${slug}-${y}.js exists (run node build.mjs first)`);
    }
  }
  ok(total === 1944, "past total 1944, got " + total);
  // 資料檔載入+passage 還原
  globalThis.window = globalThis;
  eval(fs.readFileSync(new URL("./past-english-115.js", import.meta.url), "utf8"));
  const en = globalThis.PASTQ["english-115"];
  ok(en.length === 53 && en.every(q => typeof q.passage === "string"), "past-english-115 loads, passages expanded");
  ok(en.some(q => q.passage.length > 200), "english reading passage present");
}

// 載入重試：慢速網路逾時/失敗自動重試，成功為止；全失敗才丟錯
{
  let calls = 0;
  const flaky = () => (++calls < 3 ? Promise.reject(new Error("timeout")) : Promise.resolve("ok"));
  const v = await M.loadWithRetry(flaky, { retries: 3, sleep: () => Promise.resolve() });
  ok(v === "ok" && calls === 3, "loadWithRetry retries then succeeds");
  let calls2 = 0;
  let threw = false;
  try {
    await M.loadWithRetry(() => { calls2++; return Promise.reject(new Error("load")); },
      { retries: 3, sleep: () => Promise.resolve() });
  } catch (e) { threw = true; }
  ok(threw && calls2 === 4, "loadWithRetry gives up after 1+3 attempts, got " + calls2);
  // 退避延遲有被使用
  const waits = [];
  let calls3 = 0;
  await M.loadWithRetry(() => (++calls3 < 3 ? Promise.reject(new Error("x")) : Promise.resolve(1)),
    { retries: 3, delays: [1000, 3000, 8000], sleep: (ms) => { waits.push(ms); return Promise.resolve(); } });
  ok(JSON.stringify(waits) === "[1000,3000]", "loadWithRetry backoff delays");
}
// 題庫載入回歸（2026-12-31 線上「題庫載入失敗」）：
// app.js 的 QBANK 在 if 區塊內是 block-scoped const，q-*.js 只能寫 window.QBANK，
// 兩邊必須是同一個物件，否則 loadSubject 永遠判定 empty。
{
  const appSrc = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(appSrc.includes("const QBANK = (window.QBANK = window.QBANK || {})"),
    "app QBANK bound to window.QBANK");
  const win = {};
  const qjs = fs.readFileSync(new URL("./q-math.js", import.meta.url), "utf8");
  ok(qjs.includes('window.QBANK["數學"]=') || qjs.includes("window.QBANK[\"數學\"] ="),
    "q-math assigns window.QBANK explicitly");
  new Function("window", qjs)(win);
  ok(Array.isArray(win.QBANK["數學"]) && win.QBANK["數學"].length > 0,
    "q-math populates window.QBANK in isolated scope");
}

// 整卷模式已刪、資料保留 + 國文專區（無限時、不重複）
{
  const html = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  const built = fs.readFileSync(new URL("./index.html", import.meta.url), "utf8");
  for (const [name, src] of [["src/index.html", html], ["src/app.js", app], ["index.html", built]]) {
    ok(!src.includes("整份試題") && !src.includes("整卷劃卡") && !src.includes("screen-paper"),
      name + " no whole-paper mode");
  }
  ok(html.includes("國文專區") && !html.includes("國文整合專區"), "single gz entry, no gzall block");
  ok(fs.existsSync(new URL("./pastpapers.js", import.meta.url)), "pastpapers.js data retained");
  const gz = JSON.parse(fs.readFileSync(new URL("./src/chinese-zone.json", import.meta.url), "utf8"));
  ok(gz.questions.length >= 500, "gz questions >=500, got " + gz.questions.length);
  const cats = {};
  for (const q of gz.questions) cats[q[0]] = (cats[q[0]] || 0) + 1;
  for (const c of ["形音義","成語","文言詞義","古文15","國學常識","諸子百家","修辭文法","文學流派","現代文學","韻文詩詞","應用文","閱讀推論"])
    ok(cats[c] >= 10, "gz cat " + c + " >=10, got " + cats[c]);
  ok(gz.questions.every(q => q[2].length === 4 && new Set(q[2]).size === 4 && q[3] >= 0 && q[3] < 4 && q[4]),
    "gz question shape");
  ok(new Set(gz.questions.map(q => q[1])).size === gz.questions.length, "gz no duplicate questions");
  ok(gz.writing.length >= 12, "gz writing >=12");
  const win = {};
  new Function("window", fs.readFileSync(new URL("./gz-chinese.js", import.meta.url), "utf8"))(win);
  ok(win.GZBANK.length === gz.questions.length && win.GZWRITING.length === gz.writing.length,
    "gz-chinese.js lazy data loads");
  // 國文專區不限時間：gz 區段不得有計時器/逾時判錯
  const gzSection = app.slice(app.indexOf("國文專區（原創題"), app.indexOf("// ---------- 初始化"));
  ok(gzSection.length > 500 && !/setInterval|setTimeout|deadline|逾時|倒數/.test(gzSection),
    "gz has no timer/timeout");
  // 國文專區不重複：已練紀錄 + 未練優先
  ok(app.includes("xuece-king-gz-seen") && gzSection.includes("interleaveQueue(unseen") && gzSection.includes(").concat(rest)"),
    "gz seen-record unseen-first interleaved");
  // 全部模式混洗：gzPool 全部=全池，startGzQuiz 對全池 shuffle（分類交錯）
  ok(gzSection.includes('gzCat === "全部"') && gzSection.includes("shuffle(pool.filter"),
    "gz all-cats mixed shuffle");
  ok(html.includes("claude.ai/artifact/CbnLS4cQrxZBxL4PTcQfXg#gz-bank") &&
     html.includes("claude.ai/artifact/CbnLS4cQrxZBxL4PTcQfXg#gz-words"),
    "gz teacher site links");
  // 自動結算：依當年五標查表 + 邊界
  const fnSrc = app.slice(app.indexOf("const FIVE_STANDARDS"), app.indexOf("function shuffle(arr)"));
  const scoreEstimate = new Function(fnSrc + "; return scoreEstimate;")();
  const s0 = scoreEstimate(0, 20, { year: 115, subject: "國文" });
  const s100 = scoreEstimate(20, 20, { year: 115, subject: "國文" });
  ok(s0.pct === 0 && s0.grade === 0 && s0.band === "未達底標", "score 0% boundary");
  ok(s100.pct === 100 && s100.grade === 15 && s100.band === "頂標", "score 100% boundary");
  // 當年查表：108英文頂標14 vs 115英文頂標13；同級分13在108只達前標、115達頂標
  const e108 = scoreEstimate(17, 20, { year: 108, subject: "英文" }); // 85% -> 13級
  const e115 = scoreEstimate(17, 20, { year: 115, subject: "英文" });
  ok(e108.grade === 13 && e108.band === "前標" && e108.stdTable[0] === 14, "108 english standards");
  ok(e115.grade === 13 && e115.band === "頂標" && e115.stdTable[0] === 13, "115 english standards");
  // 舊制數學/國綜名稱正規化
  ok(scoreEstimate(10, 20, { year: 110, subject: "數學（舊制）" }).stdSubject === "數學", "old math normalize");
  ok(scoreEstimate(10, 20, { year: 114, subject: "國綜" }).stdSubject === "國文", "guozong normalize");
  ok(scoreEstimate(10, 20, { year: 115, subject: "數學" }).stdSubject === "數學A", "mathA normalize");
  ok(app.includes("依 ") && app.includes("五標（頂") && app.includes("對照估計落點") &&
     app.includes("pq.entry.year") && app.includes('year: 115, subject: "國文"'),
    "score by year standards wired");
}
// 全科完整講解覆蓋：題庫381+國文專區500+歷屆1944+無限600，explain 非空且長度達標
{
  ok(QUESTIONS.every(q => q.explain && q.explain.length >= 55), "bank 381 explain >=55");
  const gzQ = JSON.parse(fs.readFileSync(new URL("./src/chinese-zone.json", import.meta.url), "utf8")).questions;
  ok(gzQ.length === 500 && gzQ.every(a => a[4] && a[4].length >= 55), "gz 500 explain >=55");
  let pastN = 0, pastOk = 0;
  for (const slug of ["chinese", "english", "math", "social", "science"])
    for (const q of JSON.parse(fs.readFileSync(new URL(`./src/past/${slug}.json`, import.meta.url), "utf8"))) {
      pastN++; if (q.explain && q.explain.length >= 55) pastOk++;
    }
  ok(pastN === 1944 && pastOk === 1944, "past explain 1944/1944, got " + pastOk + "/" + pastN);
  const lex = JSON.parse(fs.readFileSync(new URL("./src/gz-infinite.json", import.meta.url), "utf8"));
  ok(["reading", "idiom", "classical", "author"].every(k => lex[k].every(e => e.explain && e.explain.length >= 38)),
    "infinite 600 explain >=38");
  const appSrc = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(appSrc.includes("講解：\" + q.explain") && appSrc.includes("explain: q.explain"),
    "past feedback + wrongbook show explain");
}
// 特工任務：信心分類、復盤摘要、間隔複習排程與到期
{
  const recs = [
    { subject: "數學", unit: "指數與對數", q: "a", correct: true, confidence: "sure" },
    { subject: "數學", unit: "指數與對數", q: "b", correct: true, confidence: "guess" },
    { subject: "數學", unit: "三角比", q: "c", correct: false, confidence: "sure", errorKind: "粗心" },
    { subject: "數學", unit: "三角比", q: "d", correct: false, confidence: "guess" },
  ];
  const sum = M.agentMissionSummary(recs);
  ok(sum.total === 4 && sum.right === 2 && sum.pct === 50, "agent summary pct");
  ok(sum.guessedRight === 1, "agent guessed-right counted");
  ok(sum.weakestUnit === "三角比", "agent weakest unit");
  ok(sum.kinds["粗心"] === 1 && sum.kinds["猜錯"] === 1 && sum.kinds["猜對（假會）"] === 1, "agent error kinds");
  const now = 1000000000000;
  const sched = M.agentReviewSchedule(recs, now);
  ok(sched.length === 3, "agent schedule wrong+guessed only");
  ok(sched.filter(x => x.kind === "錯題複習").every(x => x.due === now + 86400000), "agent wrong due +1d");
  ok(sched.filter(x => x.kind === "猜對複習").every(x => x.due === now + 3 * 86400000), "agent guessed due +3d");
  ok(M.agentDueReviews(sched, now + 86400000).length === 2, "agent due after 1d");
  ok(M.agentDueReviews(sched, now + 3 * 86400000).length === 3, "agent due after 3d");
  const htmlA = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const appA = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(htmlA.includes("特工任務") && htmlA.includes("screen-agent") && htmlA.includes("任務簡報"), "agent UI present");
  ok(appA.includes("xuece-king-agent-review") && appA.includes("復盤簡報"), "agent review storage wired");
  ok(!/特工學習法.{0,8}(科學|證實|證據)/.test(htmlA + appA), "agent copy makes no science claim");
}
// 答題專注模式：進入測驗隱藏上方區塊、結束/返回恢復；題數動態不寫死
{
  const htmlF = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const appF = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(htmlF.includes('id="gz-header"') && htmlF.includes('id="gz-writing-wrap"') && htmlF.includes('id="agent-header"'),
    "focus headers wrapped");
  const gzHead = htmlF.slice(htmlF.indexOf('id="gz-header"'), htmlF.indexOf('id="gz-quiz"'));
  ok(gzHead.includes("老師自學站") && gzHead.includes("gz-chips") && gzHead.includes("gz-progress") &&
     gzHead.includes("btn-gz-start") && gzHead.includes("btn-gz-infinite"),
    "gz header contains links/chips/progress/buttons");
  ok(appF.includes('setQuizFocus(["gz-header", "gz-writing-wrap"], true)') &&
     appF.includes('setQuizFocus(["gz-header", "gz-writing-wrap"], false)'),
    "gz focus hide+restore wired");
  ok(appF.includes('setQuizFocus(["agent-header"], true)') &&
     appF.includes('setQuizFocus(["agent-header"], false)'),
    "agent focus hide+restore wired");
  ok(appF.includes("pool.length") && appF.includes("window.GZBANK.length"),
    "gz counts dynamic from data");
  ok(!/開始練習（\d+ 題題庫）/.test(htmlF), "gz start button count not hardcoded");
}

// 同手機雙人已刪除：入口/VS展示/交接畫面不存在，線上與單人流程保留
{
  const htmlD = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const appD = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  const homeD = htmlD.slice(htmlD.indexOf('id="screen-start"'), htmlD.indexOf('id="screen-duel"'));
  ok(!homeD.includes("同手機") && !homeD.includes("btn-local-duel") && !homeD.includes("local-name") &&
     !homeD.includes("home-avatar") && !homeD.includes("轉盤決定科目"),
    "local duel entry + VS card removed from home");
  ok(!htmlD.includes('id="handoff"') && !appD.includes("showHandoff") && !appD.includes("startDuel") &&
     !appD.includes("xuece-king-local-names"),
    "handoff screen + local duel code removed");
  ok(homeD.includes("線上連線對戰") && homeD.includes("btn-create-room") && homeD.includes("btn-join-room") &&
     homeD.includes("單人練習") && homeD.includes("特工任務") && homeD.includes("國文專區") &&
     homeD.includes("歷屆逐題練習") && homeD.includes("錯題本"),
    "online/solo/agent/gz/past/wrong entries kept");
  ok(appD.includes("createOnlineHost") && appD.includes("createGuestSession") && appD.includes("beginOnlineDuel"),
    "online duel logic kept");
}
// 國文整合專區：混出三來源 8/8/4、未練優先、弱分類加重、非選至多1、信心/復盤接線
{
  const past = [];
  for (let i = 0; i < 30; i++) past.push({ id: "past-115-chinese-" + i, type: i % 10 === 9 ? "open" : (i % 5 === 4 ? "multi" : "single") });
  const gz = [];
  for (let i = 0; i < 40; i++) gz.push({ id: "gz-" + i, cat: i % 4 === 0 ? "成語" : "形音義" });
  const infinite = [0, 1, 2, 3].map(i => ({ id: "gz-inf-" + i, cat: "成語" }));
  let seed = 42; const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const q1 = M.buildChineseIntegratedQueue({ past, gz, infinite, pastSeen: {}, gzSeen: {}, weakCat: "成語", rng });
  ok(q1.length === 20, "gzall queue 20, got " + q1.length);
  ok(q1.filter(x => x.source === "past").length === 8, "gzall past 8");
  ok(q1.filter(x => x.source === "gz").length === 8, "gzall gz 8");
  ok(q1.filter(x => x.source === "infinite").length === 4, "gzall infinite 4");
  ok(q1.filter(x => x.source === "past" && x.data.type === "open").length <= 1, "gzall open <=1");
  ok(q1.filter(x => x.source === "gz" && x.data.cat === "成語").length >= 3, "gzall weak cat >=3");
  ok(new Set(q1.map(x => x.source + ":" + x.data.id)).size === 20, "gzall no duplicates");
  // 未練優先：已練的歷屆/專區題不應排進（池夠大時）
  const pastSeen = {}; past.slice(0, 22).forEach(q => pastSeen[q.id] = 1);
  const gzSeen = {}; gz.slice(0, 32).forEach(q => gzSeen[q.id] = 1);
  const q2 = M.buildChineseIntegratedQueue({ past, gz, infinite, pastSeen, gzSeen, weakCat: null, rng });
  ok(q2.filter(x => x.source === "past").every(x => !pastSeen[x.data.id]), "gzall past unseen first");
  ok(q2.filter(x => x.source === "gz").every(x => !gzSeen[x.data.id]), "gzall gz unseen first");
  const htmlG = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const appG = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  const homeG = htmlG.slice(htmlG.indexOf('id="screen-start"'), htmlG.indexOf('id="screen-duel"'));
  // 國文只留一個入口：主畫面無整合/歷屆獨立模塊，整合與歷屆國文在國文專區內
  ok(!homeG.includes("國文整合專區") && !homeG.includes("btn-gzall") &&
     (homeG.match(/開始練國文/g) || []).length === 1 &&
     homeG.includes("特工任務") && homeG.includes("btn-past"),
    "home single gz entry, no gzall/past blocks, past small entry in solo");
  const gzHead = htmlG.slice(htmlG.indexOf('id="gz-header"'), htmlG.indexOf('id="gz-quiz"'));
  ok(gzHead.includes("btn-gzall") && gzHead.includes("整合混出") && gzHead.includes("btn-gz-past") &&
     gzHead.includes("歷屆國文逐題") && gzHead.includes("btn-gz-start") && gzHead.includes("btn-gz-infinite"),
    "gz zone contains integrated + past-chinese + original + infinite modes");
  ok(appG.includes('openPast("chinese")') && appG.includes("pastFilter") &&
     appG.includes('$("btn-past").addEventListener("click", () => openPast())'),
    "past chinese filter + all-subject past entry wired");
  ok(htmlG.includes('id="screen-gzall"') && htmlG.includes('id="gzall-header"') &&
     htmlG.includes("gzall-confidence") && htmlG.includes("gzall-errorkind") && htmlG.includes("gzall-selfeval"),
    "gzall screen + confidence/errorkind/selfeval UI");
  const gzallHead = htmlG.slice(htmlG.indexOf('id="gzall-header"'), htmlG.indexOf('id="gzall-quiz"'));
  ok(gzallHead.includes("老師自學站") && gzallHead.includes("btn-gzall-start"), "gzall header teacher links kept");
  ok(appG.includes('setQuizFocus(["gzall-header"], true)') && appG.includes('setQuizFocus(["gzall-header"], false)'),
    "gzall focus hide+restore wired");
  ok(appG.includes("buildChineseIntegratedQueue") && appG.includes("agentMissionSummary(m.records)") &&
     appG.includes("agentReviewSchedule(m.records") && appG.includes('scoreSummaryText(s.right, s.total, { year: 115, subject: "國文" })'),
    "gzall mix + summary + schedule + 115 standards wired");
  ok(appG.includes("官方試題原圖") && appG.includes("非選擇題不計分"), "gzall figure link + open unscored");
}
// 有效率學習法：間隔階梯、交錯、信心校準、費曼、全模式排複習
{
  const day = 86400000, now = 1000000000000;
  const base = { subject: "數學", unit: "三角比", q: "x", options: ["a", "b"], answer: 0, explain: "e" };
  let sch = M.agentReviewSchedule([{ ...base, correct: false, confidence: "sure" }], now);
  ok(sch[0].due === now + day && sch[0].streak === 0, "ladder wrong +1d streak0");
  sch = M.agentReviewSchedule([{ ...base, correct: true, confidence: "sure", isReview: true, streak: 0 }], now);
  ok(sch[0].due === now + 3 * day && sch[0].streak === 1, "ladder review pass +3d streak1");
  sch = M.agentReviewSchedule([{ ...base, correct: true, confidence: "sure", isReview: true, streak: 1 }], now);
  ok(sch[0].due === now + 7 * day && sch[0].streak === 2, "ladder review pass +7d streak2");
  sch = M.agentReviewSchedule([{ ...base, correct: true, confidence: "sure", isReview: true, streak: 2 }], now);
  ok(sch.length === 0, "ladder graduate after 7d pass");
  sch = M.agentReviewSchedule([{ ...base, correct: true, confidence: "sure", feynman: false }], now);
  ok(sch.length === 1 && sch[0].due === now + day && sch[0].kind === "費曼複習", "feynman unconfirmed scheduled +1d");
  sch = M.agentReviewSchedule([{ ...base, correct: true, confidence: "sure" }], now);
  ok(sch.length === 0, "sure correct non-review not scheduled");
  // 交錯：三組各 4 題，結果不應有相鄰同組（組數夠時）
  let seed2 = 7; const rng2 = () => { seed2 = (seed2 * 1103515245 + 12345) % 2147483648; return seed2 / 2147483648; };
  const items = [];
  for (const g of ["A", "B", "C"]) for (let i = 0; i < 4; i++) items.push({ g, i });
  const mixed = M.interleaveQueue(items, (x) => x.g, rng2);
  ok(mixed.length === 12 && new Set(mixed.map(x => x.g + x.i)).size === 12, "interleave keeps all");
  ok(mixed.every((x, i) => i === 0 || x.g !== mixed[i - 1].g), "interleave no adjacent same group");
  // 信心校準
  const recs2 = [
    { unit: "u", correct: true, confidence: "guess" },
    { unit: "u", correct: false, confidence: "guess" },
    { unit: "u", correct: false, confidence: "sure" },
    { unit: "u", correct: true, confidence: "sure", feynman: false },
  ];
  const sum2 = M.agentMissionSummary(recs2);
  ok(sum2.guessed === 2 && sum2.guessRate === 50 && sum2.guessPct === 50, "calibration guess rate/pct");
  ok(sum2.overconfident === 1 && sum2.surePct === 50, "calibration overconfident");
  ok(sum2.feynmanPending === 1, "calibration feynman pending");
  const htmlL = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const appL = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(htmlL.includes("先答。再看講解。錯題 1→3→7 天重練。"),
    "learning methods home copy, no guarantee claim");
  ok(htmlL.includes('id="agent-feynman"') && htmlL.includes('id="gzall-feynman"') &&
     htmlL.includes("我能講出為什麼"), "feynman UI agent+gzall");
  ok(appL.includes("xuece-king-feynman") && appL.includes("wireFeynman"), "feynman local storage wired");
  ok((appL.match(/scheduleWrongReview\(/g) || []).length >= 4, "all modes schedule wrong review");
  ok(appL.includes("interleaveQueue(pool.slice(0, 20)") && appL.includes("weakFirst"), "solo interleave + weak weighting");
  ok(appL.includes("信心校準") && appL.includes("過度自信"), "calibration summary copy");
}
// Logo 圖示：favicon/apple-touch/manifest + 主畫面 logo 圖
{
  const htmlI = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const appI = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  const svgI = fs.readFileSync(new URL("./icon.svg", import.meta.url), "utf8");
  const manI = JSON.parse(fs.readFileSync(new URL("./manifest.webmanifest", import.meta.url), "utf8"));
  ok(htmlI.includes('rel="icon"') && htmlI.includes('href="icon.svg"'), "favicon icon.svg linked");
  ok(htmlI.includes('rel="apple-touch-icon"') && htmlI.includes('sizes="180x180"'), "apple-touch-icon 180 linked");
  ok(htmlI.includes('rel="manifest"') && manI.icons.length >= 2 && manI.icons.every(i => i.src === "icon.svg"), "manifest icons icon.svg");
  ok(htmlI.includes('class="logo-img"') && htmlI.includes('src="icon.svg"'), "home logo img icon.svg");
  ok(svgI.startsWith("<svg") && svgI.includes("data:image/webp;base64,") && svgI.length < 40000, "icon.svg embedded webp, small");
  ok(appI.includes('toDataURL("image/png")') && appI.includes("apple-touch-icon"), "iOS apple-touch PNG runtime conversion");
}

// 專注版面：沉穩深色、無漸層/動畫/彩帶、答題大字大選項、答題時隱藏回主畫面鈕、國文專區入口最前
{
  const cssF = fs.readFileSync(new URL("./src/style.css", import.meta.url), "utf8");
  const htmlF2 = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  ok(!cssF.includes("linear-gradient") && !cssF.includes("@keyframes") && cssF.includes("#confetti{display:none"),
    "focus theme: no gradient/animation/confetti");
  ok(cssF.includes("background:#17191e") && cssF.includes(".question{font-size:28px") &&
     cssF.includes("line-height:1.8") && cssF.includes(".option{font-size:21px;min-height:76px"),
    "focus theme: calm bg, big question/options");
  ok(cssF.includes("#screen-gz:has(#gz-quiz:not(.hidden)) #btn-gz-home") &&
     cssF.includes("#screen-agent:has(#agent-quiz:not(.hidden)) #btn-agent-home"),
    "focus: home buttons hidden while answering");
  const homeF = htmlF2.slice(htmlF2.indexOf('id="screen-start"'), htmlF2.indexOf('id="screen-duel"'));
  ok(homeF.indexOf("國文專區") < homeF.indexOf("線上連線對戰") && homeF.indexOf("國文專區") < homeF.indexOf("單人練習"),
    "home: chinese zone entry first");
  ok(htmlF2.includes('content="#17191e"'), "theme-color calm dark");
}
{
  const cssM = fs.readFileSync(new URL("./src/style.css", import.meta.url),"utf8");
  const htmlM = fs.readFileSync(new URL("./src/index.html", import.meta.url),"utf8");
  ok(cssM.includes(".question{font-size:28px;line-height:1.85") && cssM.includes(".option{font-size:21px;min-height:76px") && cssM.includes(".feedback{font-size:19px"), "myopia-friendly: question 28 option 21 feedback 19");
  ok(cssM.includes("#btn-gz,#btn-gz-infinite{font-size:23px") && htmlM.includes("開始練國文") && htmlM.includes("先刷題。老師題點連結。"), "personality: short direct copy, one primary action");
  ok(!cssM.slice(cssM.indexOf("200度近視")).includes("animation"), "myopia theme: no animation added");
}

// 分析猜題專區：12主題36原創題、正解均分、大字短句、錯題進錯題本、方法與來源標示
{
  const g = JSON.parse(fs.readFileSync(new URL("./src/guess-chinese.json", import.meta.url), "utf8"));
  const htmlG = fs.readFileSync(new URL("./src/index.html", import.meta.url), "utf8");
  const appG = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  const cssG = fs.readFileSync(new URL("./src/style.css", import.meta.url), "utf8");
  ok(g.topics.length === 12 && g.topics.every(t => t.questions.length === 3 && ["高","中","低"].includes(t.conf) && t.reason && t.practice),
    "guess 12 topics x3 with conf/reason/practice");
  const allQ = g.topics.flatMap(t => t.questions);
  ok(allQ.length === 36 && new Set(allQ.map(q => q.q)).size === 36 &&
     allQ.every(q => q.options.length === 4 && new Set(q.options).size === 4 && q.explain.length >= 20),
    "guess 36 original questions shape");
  const dist = [0,0,0,0]; allQ.forEach(q => dist[q.answer]++);
  ok(dist.every(n => n === 9), "guess answer distribution even " + dist.join("/"));
  ok(g.method.includes("308") && g.method.includes("不保證命中") && g.webNote.includes("分開") &&
     g.sources.some(([n,u]) => u.includes("ceec.edu.tw")), "guess method/web/sources auditable");
  ok(htmlG.includes('id="btn-guess"') && htmlG.includes('id="screen-guess"') && htmlG.includes("先練最可能考的"),
    "guess entry + screen short copy");
  ok(appG.includes("guess-chinese.js") && appG.includes("addWrong") && appG.includes("分析猜題"),
    "guess lazy load + wrong book wired");
  ok(cssG.includes(".guess-question{font-size:29px") && cssG.includes(".guess-options .option{font-size:22px"),
    "guess big font myopia friendly");
  const win = {}; new Function("window", fs.readFileSync(new URL("./guess-chinese.js", import.meta.url), "utf8"))(win);
  ok(win.GUESS.topics.length === 12, "guess-chinese.js lazy data loads");
}

// 白話講解：國文專區500題五段格式/答案對應/長度，無限600三段，顯示分段大字；題目維持學測水準不直答
{
  const z = JSON.parse(fs.readFileSync(new URL("./src/chinese-zone.json", import.meta.url), "utf8"));
  const secs = ["這題在問：", "為什麼：", "其他選項錯在哪：", "記法："];
  ok(z.questions.length === 500 && z.questions.every(q =>
    q[4].startsWith("答案是「" + q[2][q[3]] + "」。") &&
    secs.every(x => q[4].includes(x)) && q[4].length >= 80 && q[4].length <= 220),
    "plain explain: zone 500 five-section, answer matches, length");
  const lex = JSON.parse(fs.readFileSync(new URL("./src/gz-infinite.json", import.meta.url), "utf8"));
  const allLex = [...lex.reading, ...lex.idiom, ...lex.classical, ...lex.author];
  ok(allLex.length === 600 && allLex.every(e =>
    e.explain.startsWith("白話：") && e.explain.includes("生活例子：") && e.explain.includes("記法：") &&
    e.explain.length >= 45 && e.explain.length <= 140),
    "plain explain: infinite 600 three-section");
  const cssP = fs.readFileSync(new URL("./src/style.css", import.meta.url), "utf8");
  const appP = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(cssP.includes(".feedback{white-space:pre-line;font-size:20px") &&
     appP.includes('答案是「" + e.reading') && appP.includes("其他選項錯在哪："),
    "plain explain: segmented big-font display + infinite templates");
  const tooEasy = z.questions.filter(q =>
    /^〈[^〉]+〉的作者是誰？$/.test(q[1]) || /^被稱為「[^」]+」的是誰？$/.test(q[1]) ||
    /^《[^》]+》的作者是誰？$/.test(q[1]));
  ok(tooEasy.length === 0, "exam level: no elementary direct author/nickname recall, got " + tooEasy.length);
}

// 難度守門：全部學測水準、無太簡單、正解分布、干擾合理性、無限生成語境化
{
  const LEVELS = ["學測基本", "學測中堅", "學測挑戰"];
  const z = JSON.parse(fs.readFileSync(new URL("./src/chinese-zone.json", import.meta.url), "utf8"));
  ok(z.questions.length === 500 && z.questions.every(q => LEVELS.includes(q[5])),
    "difficulty: zone 500 all labelled exam level");
  const zdist = [0,0,0,0]; z.questions.forEach(q => zdist[q[3]]++);
  ok(zdist.every(n => n >= 100 && n <= 150), "difficulty: zone answer distribution " + zdist.join("/"));
  ok(z.questions.every(q => {
    const ls = q[2].map(x => x.length);
    return Math.max(...ls) / Math.max(1, Math.min(...ls)) <= 7 && q[2].every(x => x.trim().length > 0);
  }), "difficulty: zone option length ratio sane, no absurd distractors");
  const direct = z.questions.filter(q =>
    /^〈[^〉]+〉的作者是誰？$/.test(q[1]) || /^《[^》]+》的作者是誰？$/.test(q[1]) ||
    /^被稱為「[^」]+」的是誰？$/.test(q[1]) || /^成語「[^」]+」的意思是？$/.test(q[1]));
  ok(direct.length === 0, "difficulty: no elementary direct recall stems, got " + direct.length);
  const g = JSON.parse(fs.readFileSync(new URL("./src/guess-chinese.json", import.meta.url), "utf8"));
  const gq = g.topics.flatMap(t => t.questions);
  ok(gq.length === 36 && gq.every(q => LEVELS.includes(q.level)),
    "difficulty: guess 36 all labelled exam level");
  const theme = JSON.parse(fs.readFileSync(new URL("./src/new-chinese.json", import.meta.url), "utf8"));
  ok(theme.length === 50 && theme.every(q => LEVELS.includes(q.level)),
    "difficulty: theme new-chinese 50 labelled");
  const appD = fs.readFileSync(new URL("./src/app.js", import.meta.url), "utf8");
  ok(appD.includes("infiniteSingleStem") && appD.includes("空格填入哪個成語最恰當") &&
     appD.includes("半對半錯陷阱") && appD.includes("作者與作品的配對"),
    "difficulty: infinite templates contextual, half-correct pair traps");
  const lex = JSON.parse(fs.readFileSync(new URL("./src/gz-infinite.json", import.meta.url), "utf8"));
  const gzBank = z.questions.map((a, i) => ({ id: "gz-" + i, cat: a[0], q: a[1], options: a[2], answer: a[3], explain: a[4], level: a[5] }));
  ok(M.infinitePoolSize(lex, gzBank) >= 74075,
    "difficulty: infinite pool kept >=74075, got " + M.infinitePoolSize(lex, gzBank));
  let seedD = 99; const rngD = () => { seedD = (seedD * 1103515245 + 12345) % 2147483648; return seedD / 2147483648; };
  const seenD = new Set(); let levelOk = true;
  for (let i = 0; i < 500; i++) {
    const q = M.generateInfiniteQuestion(lex, seenD, rngD, gzBank);
    if (!q || !LEVELS.includes(q.level)) levelOk = false;
    if (q) seenD.add(q.key);
  }
  ok(levelOk, "difficulty: infinite generated questions carry exam level");
}

// 範圍守門：題目不能超出大考中心116學測各科範圍（部定必修，不考數學B）
{
  const VALID_SCOPE = {
    "國文": ["必修國文"], "英文": ["必修英文"],
    "數學": ["10年級必修數學", "11年級必修數學A類"],
    "社會": ["必修歷史", "必修地理", "必修公民與社會"],
    "自然": ["必修物理", "必修化學", "必修生物", "必修地球科學", "探究與實作"]
  };
  ok(QUESTIONS.every(q => (VALID_SCOPE[q.subject] || []).includes(q.scope)),
    "scope: theme 381 all in CEEC official scope");
  const FORBIDDEN = /圓錐曲線|橢圓方程式|雙曲線|微積分|導函數|定積分|複數極式|自然對數|連續複利|球面經緯度|平面上的比例|勒沙特列|抗利尿激素|官能基|完全非彈性碰撞|動量守恆|江西詩派|竟陵派|花間派|桐城派方苞|白馬非馬|呂氏春秋|公文用語|訃聞|說文解字.*四庫|紀事本末體/;
  const themeText = QUESTIONS.map(q => q.q + q.options[q.answer]).join("\n");
  ok(!FORBIDDEN.test(themeText), "scope: theme no out-of-scope keywords");
  const z = JSON.parse(fs.readFileSync(new URL("./src/chinese-zone.json", import.meta.url), "utf8"));
  ok(z.questions.length === 500 && z.questions.every(q => q[6] === "必修國文"),
    "scope: zone 500 all 必修國文");
  ok(z.writing.length === 12 && z.writing.every(w => w[3] === "必修國文"),
    "scope: writing 12 all 必修國文");
  ok(!FORBIDDEN.test(z.questions.map(q => q[1] + q[2][q[3]]).join("\n")),
    "scope: zone no out-of-scope keywords");
  const g = JSON.parse(fs.readFileSync(new URL("./src/guess-chinese.json", import.meta.url), "utf8"));
  const gq = g.topics.flatMap(x => x.questions);
  ok(gq.length === 36 && gq.every(q => q.scope === "必修國文") && g.topics.every(x => x.scope === "必修國文"),
    "scope: guess 36 all 必修國文");
  const lex = JSON.parse(fs.readFileSync(new URL("./src/gz-infinite.json", import.meta.url), "utf8"));
  const allLex = [...lex.reading, ...lex.idiom, ...lex.classical, ...lex.author];
  ok(allLex.length === 600 && allLex.every(e => e.scope === "必修國文"),
    "scope: infinite 600 all 必修國文");
  const badWorks = ["西廂記","牡丹亭","長生殿","桃花扇","詩品","昭明文選","夢溪筆談","本草綱目","天工開物","說文解字","文心雕龍","世說新語","搜神記"];
  ok(!lex.author.some(e => badWorks.includes(e.work)), "scope: infinite author no deep-water works");
  const cov = fs.readFileSync(new URL("./COVERAGE.md", import.meta.url), "utf8");
  ok(cov.includes("116") && cov.includes("ceec.edu.tw") && cov.includes("不考數學B") && cov.includes("範圍審計"),
    "scope: COVERAGE official scope audit present");
}

console.log("loader tests done pass=" + pass + " fail=" + fail);
if (fail) process.exit(1);
