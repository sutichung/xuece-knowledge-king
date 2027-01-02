"use strict";
/* 學測知識王：線上連線對戰＋歷屆挑戰＋單人練習。
   玩法致敬經典問答對戰遊戲，所有圖案皆為原創 CSS/SVG 繪製。
   上半部是純邏輯（可在 node 測試），下半部是瀏覽器 UI。 */

// ---------- 純邏輯：對戰狀態機 ----------
const CATEGORIES = ["國文", "英文", "數學", "社會", "自然", "綜合"];
const WHEEL = CATEGORIES.concat(["王冠"]); // 7 格：6 類別 + 王冠
const MAX_DUEL_ANSWERS = 160; // 上限，避免無限對戰；到上限以皇冠數判勝

function createDuelState() {
  return {
    players: [
      { name: "玩家1", crowns: [], correct: 0, wrong: 0 },
      { name: "玩家2", crowns: [], correct: 0, wrong: 0 }
    ],
    turn: 0, streak: 0, phase: "spin", // spin | question | chooseCrown | crownQuestion | finished
    category: null, crownCategory: null,
    totalAnswers: 0, winner: null, finished: false
  };
}
function missingCrowns(state, idx) {
  return CATEGORIES.filter((c) => !state.players[idx].crowns.includes(c));
}
function duelSpin(state, rng) {
  if (state.finished || state.phase !== "spin") return null;
  const seg = WHEEL[Math.floor(rng() * WHEEL.length)];
  if (seg === "王冠") { state.phase = "chooseCrown"; state.category = null; }
  else { state.phase = "question"; state.category = seg; }
  return seg;
}
function duelChooseCrown(state, cat) {
  if (state.finished || state.phase !== "chooseCrown") return false;
  if (!missingCrowns(state, state.turn).includes(cat)) return false;
  state.crownCategory = cat;
  state.category = cat;
  state.phase = "crownQuestion";
  return true;
}
function finishByCap(state) {
  state.finished = true; state.phase = "finished";
  const [a, b] = state.players;
  if (a.crowns.length !== b.crowns.length) state.winner = a.crowns.length > b.crowns.length ? 0 : 1;
  else if (a.correct !== b.correct) state.winner = a.correct > b.correct ? 0 : 1;
  else state.winner = -1; // 平手
}
function duelAnswer(state, correct) {
  if (state.finished || (state.phase !== "question" && state.phase !== "crownQuestion")) return null;
  const me = state.players[state.turn];
  const wasCrown = state.phase === "crownQuestion";
  const ev = { player: state.turn, correct: !!correct, crown: wasCrown, crownWon: null, turnPassed: false };
  state.totalAnswers++;
  if (correct) me.correct++; else me.wrong++;

  if (wasCrown) {
    state.streak = 0;
    if (correct) {
      me.crowns.push(state.crownCategory);
      ev.crownWon = state.crownCategory;
      if (me.crowns.length >= CATEGORIES.length) {
        state.finished = true; state.phase = "finished"; state.winner = state.turn;
      } else state.phase = "spin"; // 集到皇冠，同一人繼續轉
    } else {
      state.turn = 1 - state.turn; ev.turnPassed = true; state.phase = "spin";
    }
    state.crownCategory = null; state.category = null;
  } else if (correct) {
    state.streak++;
    if (state.streak >= 3) state.phase = "chooseCrown"; // 連對 3 題觸發王冠挑戰
    else state.phase = "spin"; // 答對繼續轉
    state.category = null;
  } else {
    state.streak = 0;
    state.turn = 1 - state.turn; ev.turnPassed = true;
    state.phase = "spin"; state.category = null;
  }
  if (!state.finished && state.totalAnswers >= MAX_DUEL_ANSWERS) finishByCap(state);
  ev.finished = state.finished; ev.winner = state.winner;
  return ev;
}
// 考前衝刺排序：高頻優先，basic 先於 core 先於 hard（同級保持原順序）
function sprintSort(questions) {
  const rank = { basic: 0, core: 1, hard: 2 };
  return questions.map((q, i) => ({ q, i })).sort((a, b) => {
    const hf = (b.q.hf ? 1 : 0) - (a.q.hf ? 1 : 0);
    if (hf) return hf;
    const d = (rank[a.q.diff] ?? 1) - (rank[b.q.diff] ?? 1);
    return d || a.i - b.i;
  }).map((x) => x.q);
}
function mergeWrongBook(book, entry) {
  const keyOf = (e) => e.type === "paper"
    ? "paper:" + e.year + ":" + e.subject + ":" + e.qnum
    : e.type === "past" ? "past:" + e.id : "bank:" + e.q;
  const key = keyOf(entry);
  const out = book.filter((e) => keyOf(e) !== key);
  out.unshift(entry);
  return out; // 錯題本無上限，全部保留（容量受手機瀏覽器 localStorage 限制）
}
// 不重複發牌：每科洗牌牌堆，未練過的先發；整科練完才重置一輪，重置時避開上一題
function createDealer(bank, seen, rng, onSeen) {
  rng = rng || Math.random;
  const queues = {}, lastId = {};
  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function buildQueue(subject) {
    const all = bank[subject] || [];
    const seenSet = new Set(seen[subject] || []);
    let unseen = all.filter((q) => !seenSet.has(q.id));
    if (!unseen.length && all.length) { // 整科練完，重置一輪
      seen[subject] = [];
      if (onSeen) onSeen(subject, null, true);
      unseen = all.slice();
    }
    const queue = shuffled(unseen);
    if (queue.length > 1 && queue[0].id === lastId[subject])
      [queue[0], queue[1]] = [queue[1], queue[0]];
    return queue;
  }
  return {
    draw(subject) {
      if (!queues[subject] || !queues[subject].length) queues[subject] = buildQueue(subject);
      // 跳過在其他模式已被標記練過的題（牌堆建立後才標的）
      let q = queues[subject].shift();
      const seenSet = new Set(seen[subject] || []);
      while (q && seenSet.has(q.id) && queues[subject].length) q = queues[subject].shift();
      if (!q) { queues[subject] = buildQueue(subject); q = queues[subject].shift(); }
      if (!q) return null;
      lastId[subject] = q.id;
      seen[subject] = [...new Set([...(seen[subject] || []), q.id])];
      if (onSeen) onSeen(subject, q.id, false);
      return q;
    },
    remaining(subject) { return queues[subject] ? queues[subject].length : null; }
  };
}
// ---------- 純邏輯：線上連線（房主權威，傳輸層可替換以便測試） ----------
function makeRoomCode(rng) {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 去掉易混淆的 I/L/O/0/1
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(rng() * chars.length)];
  return code;
}
function shuffledIndices(n, rng) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// 房主：唯一判定者。send(msg) 傳給客人；onState(snapshot) 供房主自己畫面。
// schedule/cancel/now/rng 可注入，node 測試用假時鐘。
function createOnlineHost(opts) {
  const send = opts.send, onState = opts.onState || (() => {});
  const questions = opts.questions;
  const rng = opts.rng || Math.random;
  const now = opts.now || Date.now;
  const schedule = opts.schedule || ((fn, ms) => setTimeout(fn, ms));
  const cancel = opts.cancel || clearTimeout;
  let state = createDuelState();
  state.players[0].name = opts.hostName || "房主";
  let phaseUI = "waiting"; // waiting|spin|wheel|chooseCrown|question|feedback|finished
  let question = null, feedback = null, wheelSegment = null, spinId = 0, seq = 0, starter = 0;
  let used = new Set(), timers = [];
  function snapshot() {
    return JSON.parse(JSON.stringify({
      players: state.players, turn: state.turn, streak: state.streak,
      phase: state.phase, phaseUI, category: state.category,
      crownCategory: state.crownCategory, totalAnswers: state.totalAnswers,
      winner: state.winner, finished: state.finished,
      question, feedback, wheelSegment, spinId
    }));
  }
  function broadcast() {
    seq++;
    const snap = snapshot();
    send({ type: "state", seq, state: snap });
    onState(snap, seq);
  }
  function later(fn, ms) { const t = schedule(fn, ms); timers.push(t); return t; }
  function clearTimers() { timers.forEach(cancel); timers = []; }
  function drawQuestion(category) {
    if (opts.dealer) {
      const subjects = [...new Set(questions.map((q) => q.subject))];
      const subject = category === "綜合" ? subjects[Math.floor(rng() * subjects.length)] : category;
      const q = opts.dealer.draw(subject);
      return questions.findIndex((x) => x.id === q.id);
    }
    let pool = questions.map((q, id) => ({ q, id }))
      .filter(({ q }) => category === "綜合" || q.subject === category);
    let fresh = pool.filter(({ id }) => !used.has(id));
    if (!fresh.length) { pool.forEach(({ id }) => used.delete(id)); fresh = pool; }
    const pick = fresh[Math.floor(rng() * fresh.length)];
    used.add(pick.id);
    return pick.id;
  }
  function ask(category, isCrown) {
    const id = drawQuestion(category);
    question = { id, order: shuffledIndices(questions[id].options.length, rng),
      category, isCrown, deadline: now() + 20000 };
    feedback = null; phaseUI = "question";
    broadcast();
    later(() => resolve(-1), 20000); // 逾時由房主判定
  }
  function resolve(picked) {
    if (phaseUI !== "question" || !question) return false;
    clearTimers();
    const q = questions[question.id];
    const correctPos = question.order.indexOf(q.answer);
    const correct = picked === correctPos;
    const ev = duelAnswer(state, correct);
    feedback = { picked, correctPos, correct, player: ev.player,
      crownWon: ev.crownWon, turnPassed: ev.turnPassed };
    phaseUI = "feedback";
    broadcast();
    later(() => {
      question = null; feedback = null;
      if (state.finished) phaseUI = "finished";
      else if (state.phase === "chooseCrown") phaseUI = "chooseCrown";
      else phaseUI = "spin";
      broadcast();
    }, 2800);
    return true;
  }
  function start(guestName) {
    clearTimers();
    const names = [state.players[0].name, guestName || "客人"];
    state = createDuelState();
    state.players[0].name = names[0]; state.players[1].name = names[1];
      state.turn = starter;
    used = new Set(); question = null; feedback = null; wheelSegment = null;
    phaseUI = "spin";
    broadcast();
  }
  function handleAction(playerIdx, msg) {
    if (!msg || phaseUI === "waiting") return false;
    if (msg.action === "rematch") {
      if (!state.finished) return false;
      starter = 1 - starter;
      start(state.players[1].name);
      return true;
    }
    if (playerIdx !== state.turn) return false; // 不是你的回合，忽略（防作弊/ desync）
    if (msg.action === "spin" && phaseUI === "spin") {
      wheelSegment = duelSpin(state, rng);
      spinId++; phaseUI = "wheel";
      broadcast();
      later(() => {
        if (wheelSegment === "王冠") { phaseUI = "chooseCrown"; broadcast(); }
        else ask(state.category, false);
      }, 3350);
      return true;
    }
    if (msg.action === "chooseCrown" && phaseUI === "chooseCrown") {
      if (!duelChooseCrown(state, msg.category)) return false;
      ask(msg.category, true);
      return true;
    }
    if (msg.action === "answer" && phaseUI === "question") {
      return resolve(Number.isInteger(msg.picked) ? msg.picked : -1);
    }
    return false;
  }
  return { start, handleAction, snapshot, get seq() { return seq; } };
}
// 客人：只收房主狀態（seq 防舊訊息覆蓋），只送動作。
function createGuestSession(opts) {
  const send = opts.send, onState = opts.onState || (() => {});
  let lastSeq = -1, state = null;
  return {
    receive(msg) {
      if (!msg || msg.type !== "state" || typeof msg.seq !== "number") return false;
      if (msg.seq <= lastSeq) return false; // 過期狀態，忽略
      lastSeq = msg.seq; state = msg.state;
      onState(state, msg.seq);
      return true;
    },
    sendAction(action, data) { send(Object.assign({ type: "action", action }, data || {})); },
    get state() { return state; }, get lastSeq() { return lastSeq; }
  };
}

// 載入重試：慢速網路逾時/失敗自動重試，退避等待（attempt 從 0 開始）
function loadWithRetry(attemptFn, opts) {
  const retries = (opts && opts.retries != null) ? opts.retries : 3;
  const delays = (opts && opts.delays) || [1000, 3000, 8000];
  const sleep = (opts && opts.sleep) || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let attempt = 0;
  const run = () => attemptFn(attempt).catch((err) => {
    if (attempt >= retries) throw err;
    const wait = delays[Math.min(attempt, delays.length - 1)];
    attempt++;
    return sleep(wait).then(run);
  });
  return run();
}
// 國文無限刷題：600 詞庫單題 + 雙配對組合 + 國文專區 500 原創題，
// 組成 8 萬級不重複題池。每題唯一 key，已刷 key 全量持久保存（不截斷），
// 跨場次不重複；題池真的耗盡回傳 null，由 UI 明說並讓使用者重置。
// 單題 key 沿用舊格式，舊版已刷紀錄直接接續、不會重出。
const infinitePoolCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
function infiniteDescriptorKey(lex, bank, d) {
  const t = d[0], i = d[1], j = d[2];
  if (t === "reading") return "reading:" + lex.reading[i].word + lex.reading[i].char;
  if (t === "idiom") return "idiom:" + lex.idiom[i].idiom;
  if (t === "idiomRev") return "idiomRev:" + lex.idiom[i].idiom;
  if (t === "classical") return "classical:" + lex.classical[i].word;
  if (t === "classicalRev") return "classicalRev:" + lex.classical[i].word;
  if (t === "author") return "author:" + lex.author[i].work;
  if (t === "authorRev") return "authorRev:" + lex.author[i].work;
  if (t === "bank") return "bank:" + bank[i].id;
  const code = { idiomPair: "ip", idiomPairRev: "ipr", classicalPair: "cp", classicalPairRev: "cpr",
    authorPair: "ap", authorPairRev: "apr", readingPair: "rp" }[t];
  return "p:" + code + ":" + i + "-" + j;
}

// 學測化生成：語境句 + 相似干擾項（不能直配對送分）
function infiniteContext(explain, needle) {
  const qs = [...String(explain || "").matchAll(/「([^」]+)」/g)].map(m => m[1]).filter(x => x.includes(needle));
  return qs.sort((a, b) => b.length - a.length)[0] || "";
}
function infiniteUsage(explain, idiom) {
  const part = String(explain || "").split("生活例子：").slice(1).join("生活例子：").split("記法：")[0] || String(explain || "");
  const sent = part.split("。").find(x => x.includes(idiom)) || "";
  return sent ? sent.replace(idiom, "＿＿＿＿") : "";
}
function infiniteSingleStem(t, e) {
  if (t === "reading") { const c = infiniteContext(e.explain, e.word);
    return c ? "文句「" + c + "」中，「" + e.word + "」的「" + e.char + "」讀音為何？先依詞義判斷，再選讀音。"
             : "下列「" + e.word + "」的「" + e.char + "」，須依詞義判斷讀音，何者正確？"; }
  if (t === "idiom") { const u = infiniteUsage(e.explain, e.idiom);
    return u ? "文句「" + u + "」空格填入哪個成語最恰當？先看前後語境，再選成語。"
             : "下列哪個成語最能表達「" + e.meaning + "」，且用法不混淆近義成語？"; }
  if (t === "idiomRev") return "想表達「" + e.meaning + "」，下列哪個成語最恰當？注意近義成語的細微差別。";
  if (t === "classical") { const c = infiniteContext(e.explain, e.word);
    return c ? "文句「" + c + "」中，「" + e.word + "」的意思是？先看整句，再判斷詞義。"
             : "古文「" + e.word + "」在句中常見的意思是？注意一詞多義。"; }
  if (t === "classicalRev") return "古文裡表示「" + e.meaning + "」，且須與近義詞分清的是哪個詞？";
  if (t === "author") return "下列作者與作品的配對，何者正確？注意同代或同類作品不要張冠李戴。";
  if (t === "authorRev") return "下列作者與作品的配對，何者正確？注意同一作者的多部作品不要混淆。";
  return "";
}
function buildInfinitePool(lex, bank) {
  const single = [], pair = [], bankPool = [];
  // 意思/作者重複的詞條不進反向題與配對題，避免題幹重複或兩個答案都成立
  const counts = (arr, f) => { const m = {}; arr.forEach((e) => { m[f(e)] = (m[f(e)] || 0) + 1; }); return m; };
  const idiomMeaningN = counts(lex.idiom, (e) => e.meaning);
  const classicalMeaningN = counts(lex.classical, (e) => e.meaning);
  const authorN = counts(lex.author, (e) => e.author);
  const addSingles = (t, arr, keep) => arr.forEach((e, i) => { if (!keep || keep(e)) single.push([t, i, -1]); });
  addSingles("reading", lex.reading); addSingles("idiom", lex.idiom);
  addSingles("idiomRev", lex.idiom, (e) => idiomMeaningN[e.meaning] === 1);
  addSingles("classical", lex.classical);
  addSingles("classicalRev", lex.classical, (e) => classicalMeaningN[e.meaning] === 1);
  addSingles("author", lex.author);
  addSingles("authorRev", lex.author, (e) => authorN[e.author] === 1);
  const addPairs = (t, arr, keep) => {
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++)
      if (!keep || (keep(arr[i]) && keep(arr[j]))) pair.push([t, i, j]);
  };
  addPairs("idiomPair", lex.idiom, (e) => idiomMeaningN[e.meaning] === 1);
  addPairs("idiomPairRev", lex.idiom);
  addPairs("classicalPair", lex.classical, (e) => classicalMeaningN[e.meaning] === 1);
  addPairs("classicalPairRev", lex.classical);
  addPairs("authorPair", lex.author);
  addPairs("authorPairRev", lex.author, (e) => authorN[e.author] === 1);
  addPairs("readingPair", lex.reading);
  // 專區題幹若與詞庫單題題幹相同，只留一邊，避免換個來源又看到同一題
  const singleStems = new Set();
  lex.reading.forEach((e) => singleStems.add(infiniteSingleStem("reading", e)));
  lex.idiom.forEach((e) => { singleStems.add(infiniteSingleStem("idiom", e)); singleStems.add(infiniteSingleStem("idiomRev", e)); });
  lex.classical.forEach((e) => { singleStems.add(infiniteSingleStem("classical", e)); singleStems.add(infiniteSingleStem("classicalRev", e)); });
  lex.author.forEach((e) => { singleStems.add(infiniteSingleStem("author", e)); singleStems.add(infiniteSingleStem("authorRev", e)); });
  lex.reading.forEach((e) => { singleStems.add("「" + e.word + "」的「" + e.char + "」讀音為何？");
    singleStems.add("下列何者是「" + e.word + "」中「" + e.char + "」的讀音？");
    singleStems.add("「" + e.char + "」在「" + e.word + "」一詞中怎麼讀？"); });
  lex.idiom.forEach((e) => { singleStems.add("成語「" + e.idiom + "」的意思是？");
    singleStems.add("「" + e.idiom + "」用來形容什麼？");
    singleStems.add("下列哪個成語的意思是「" + e.meaning + "」？");
    singleStems.add("想表達「" + e.meaning + "」，該用哪個成語？"); });
  lex.classical.forEach((e) => { singleStems.add("文言詞「" + e.word + "」常見的意思是？");
    singleStems.add("古文中「" + e.word + "」多半是什麼意思？");
    singleStems.add("下列哪個文言詞的意思是「" + e.meaning + "」？");
    singleStems.add("古文裡表示「" + e.meaning + "」的詞是哪個？"); });
  lex.author.forEach((e) => { singleStems.add("《" + e.work + "》的作者是誰？");
    singleStems.add("下列何者是《" + e.work + "》的作者？");
    singleStems.add("下列哪部作品是" + e.author + "所作？");
    singleStems.add(e.author + "的作品是哪一部？"); });
  (bank || []).forEach((q, i) => { if (!singleStems.has(q.q)) bankPool.push(["bank", i, -1]); });
  return { single, pair, bank: bankPool, total: single.length + pair.length + bankPool.length };
}
function getInfinitePool(lex, bank) {
  if (!infinitePoolCache) return buildInfinitePool(lex, bank);
  let byBank = infinitePoolCache.get(lex);
  if (!byBank) { byBank = new Map(); infinitePoolCache.set(lex, byBank); }
  const cacheKey = bank || null;
  if (!byBank.has(cacheKey)) byBank.set(cacheKey, buildInfinitePool(lex, bank));
  return byBank.get(cacheKey);
}
function infinitePoolSize(lex, bank) { return getInfinitePool(lex, bank || []).total; }
function generateInfiniteQuestion(lex, seenKeys, rng, bank) {
  rng = rng || Math.random;
  bank = bank || [];
  const seen = seenKeys instanceof Set ? seenKeys : new Set(seenKeys || []);
  const pool = getInfinitePool(lex, bank);
  const pickIdx = (n) => Math.floor(rng() * n);
  const pick = (arr) => arr[pickIdx(arr.length)];
  // 依權重選桶：專區原創（含古文15/國學常識）18%、詞庫單題 42%、配對組合 40%；
  // 該桶刷完自動換其他桶，全部刷完才回 null。
  const roll = rng();
  const primary = roll < 0.18 && pool.bank.length ? "bank" : roll < 0.60 ? "single" : "pair";
  const bucketOrder = [primary, ...["bank", "single", "pair"].filter((b) => b !== primary && pool[b].length)];
  let descriptor = null;
  for (const bucketName of bucketOrder) {
    const bucket = pool[bucketName];
    if (!bucket.length) continue;
    if (bucket.length <= 2500) {
      const start = pickIdx(bucket.length);
      for (let k = 0; k < bucket.length && !descriptor; k++) {
        const d = bucket[(start + k) % bucket.length];
        if (!seen.has(infiniteDescriptorKey(lex, bank, d))) descriptor = d;
      }
    } else {
      for (let attempt = 0; attempt < 160 && !descriptor; attempt++) {
        const d = bucket[pickIdx(bucket.length)];
        if (!seen.has(infiniteDescriptorKey(lex, bank, d))) descriptor = d;
      }
      if (!descriptor) { // 接近耗盡時系統掃描，保證有剩題就找得到
        const start = pickIdx(bucket.length);
        for (let k = 0; k < bucket.length && !descriptor; k++) {
          const d = bucket[(start + k) % bucket.length];
          if (!seen.has(infiniteDescriptorKey(lex, bank, d))) descriptor = d;
        }
      }
    }
    if (descriptor) break;
  }
  if (!descriptor) return null;
  const key = infiniteDescriptorKey(lex, bank, descriptor);
  const make = (cat, q, correct, ds, explain) => {
    const options = [correct, ...ds];
    for (let i = options.length - 1; i > 0; i--) { const j = pickIdx(i + 1); [options[i], options[j]] = [options[j], options[i]]; }
    return { id: "gz-inf-" + key, key, cat, q, options, answer: options.indexOf(correct), explain, level: descriptor[2] >= 0 ? "學測挑戰" : "學測中堅" };
  };
  // 從詞庫挑 3 個干擾項：值不重複、且通過 valid（避免另一個也成立的答案）
  const sharedChars = (a, b) => [...new Set(String(a))].filter(c => String(b).includes(c) && !"的了是或與和之".includes(c)).length;
  const distractors = (arr, valueFn, validFn, scoreFn) => {
    const cand = [], used = new Set();
    for (const e of arr) { const v = valueFn(e);
      if (!v || used.has(v) || !validFn(e, v)) continue;
      used.add(v); cand.push({ entry: e, value: v, score: (scoreFn ? scoreFn(e, v) : 0) + rng() * 0.9 }); }
    cand.sort((a, b) => b.score - a.score);
    return cand.slice(0, 3);
  };
  const simText = (target) => (e, v) => sharedChars(v, target) * 3 - Math.abs(String(v).length - String(target).length);
  const simReading = (target) => (e, v) => (v[0] === target[0] ? 4 : 0) + (v[1] && v[1] === target[1] ? 3 : 0) +
    (v.slice(-1) === target.slice(-1) ? 1 : 0) - Math.abs(v.length - target.length);
  const wrongNote = (ds, noteFn) => "其他選項錯在哪：" + ds.map((d) => "「" + d.value + "」" + noteFn(d.entry)).join("；") + "，都對不上題目。";
  const t = descriptor[0], i = descriptor[1], j = descriptor[2];
  if (t === "bank") {
    const q = bank[i];
    const explain = q.explain;
    const made = make("無限・" + q.cat, q.q, q.options[q.answer],
      q.options.filter((_, x) => x !== q.answer), explain);
    made.level = q.level || made.level; return made;
  }
  if (t === "reading") {
    const e = lex.reading[i];
    const ds = distractors(lex.reading, (x) => x.reading, (x, v) => v !== e.reading, simReading(e.reading));
    return make("無限・形音義", infiniteSingleStem("reading", e),
      e.reading, ds.map((d) => d.value),
      "答案是「" + e.reading + "」。\n這題在問：先看文句裡「" + e.word + "」是什麼意思，再判斷「" + e.char + "」怎麼讀。\n為什麼：" + e.explain + "\n" +
      wrongNote(ds, (x) => "是「" + x.word + "」的「" + x.char + "」讀音，詞義不同不能套用"));
  }
  if (t === "idiom" || t === "idiomRev") {
    const e = lex.idiom[i];
    const ds = distractors(lex.idiom, (x) => x.idiom,
      (x) => x.idiom !== e.idiom && x.meaning !== e.meaning,
      (x) => sharedChars(x.idiom, e.idiom) * 4 + sharedChars(x.meaning, e.meaning) * 2);
    return make("無限・成語", infiniteSingleStem(t, e),
      e.idiom, ds.map((d) => d.value),
      "答案是「" + e.idiom + "」。\n這題在問：" + (t === "idiom" ? "看文句前後在說什麼，空格該填哪個成語。" : "哪個成語是「" + e.meaning + "」的意思，還要分清近義成語。") + "\n為什麼：" + e.explain + "\n" +
      wrongNote(ds, (x) => "意思是「" + x.meaning + "」，和文句要表達的差一點"));
  }
  if (t === "classical" || t === "classicalRev") {
    const e = lex.classical[i];
    if (t === "classical") {
      const ds = distractors(lex.classical, (x) => x.meaning, (x, v) => v !== e.meaning, simText(e.meaning));
      return make("無限・文言詞義", infiniteSingleStem("classical", e),
        e.meaning, ds.map((d) => d.value),
        "答案是「" + e.meaning + "」。\n這題在問：先把整句翻成白話，再看「" + e.word + "」在這句是什麼意思。\n為什麼：" + e.explain + "\n" +
        wrongNote(ds, (x) => "是「" + x.word + "」的意思，套進這句讀不通"));
    }
    const ds = distractors(lex.classical, (x) => x.word,
      (x) => x.word !== e.word && x.meaning !== e.meaning,
      (x) => sharedChars(x.word, e.word) * 4 + sharedChars(x.meaning, e.meaning) * 2);
    return make("無限・文言詞義", infiniteSingleStem("classicalRev", e),
      e.word, ds.map((d) => d.value),
      "答案是「" + e.word + "」。\n這題在問：古文裡哪個詞是「" + e.meaning + "」，近義詞要分清。\n為什麼：" + e.explain + "\n" +
      wrongNote(ds, (x) => "意思是「" + x.meaning + "」，意思接近但不是題目要的"));
  }
  if (t === "author" || t === "authorRev") {
    const e = lex.author[i];
    const correct = e.author + "《" + e.work + "》";
    const ds = distractors(lex.author, (x) => x.author + "《" + e.work + "》",
      (x) => x.author !== e.author,
      (x) => sharedChars(x.author, e.author) * 3 + sharedChars(x.work, e.work) * 2);
    const ds2 = distractors(lex.author, (x) => e.author + "《" + x.work + "》",
      (x) => x.work !== e.work && x.author !== e.author,
      (x) => sharedChars(x.work, e.work) * 3);
    const traps = [ds[0], ds2[0], ds[1] || ds2[1]].filter(Boolean);
    return make("無限・作者作品", infiniteSingleStem(t, e) + (t === "author" ? "（提示：《" + e.work + "》）" : "（提示：" + e.author + "）"),
      correct, traps.map((d) => d.value),
      "答案是「" + correct + "」。\n這題在問：《" + e.work + "》是誰寫的，選項把作者和作品故意配錯，要分清。\n為什麼：" + e.explain + "\n" +
      wrongNote(traps, () => "作者或作品有一邊配錯"));
  }
  // ---- 雙配對組合題：甲、乙兩邊都要對，組合數讓題池擴到數萬 ----
  const pairDistractors = (arr, valueFn, validPair, correctA, correctB) => {
    const out = [], used = new Set();
    const tryAdd = (x, y) => {
      if (!x || !y || x === y) return;
      const v = valueFn(x) + "／" + valueFn(y);
      if (used.has(v) || !validPair(x, y)) return;
      used.add(v); out.push({ x, y, value: v });
    };
    // 半對半錯陷阱：一邊對、一邊錯，最像學測干擾項
    if (correctA && correctB) {
      for (let attempt = 0; attempt < 300 && out.length < 1; attempt++) tryAdd(correctA, pick(arr));
      for (let attempt = 0; attempt < 300 && out.length < 2; attempt++) tryAdd(pick(arr), correctB);
      tryAdd(correctB, correctA); // 甲乙互換
    }
    for (let attempt = 0; attempt < 600 && out.length < 3; attempt++) tryAdd(pick(arr), pick(arr));
    return out.slice(0, 3);
  };
  const pairWrong = (ds, noteFn) => "其他選項錯在哪：" +
    ds.map((d) => "「" + d.value + "」" + noteFn(d.x, d.y)).join("；") + "，至少一邊對不上。";
  if (t === "idiomPair" || t === "idiomPairRev") {
    const a = lex.idiom[i], b = lex.idiom[j];
    if (t === "idiomPair") {
      const ds = pairDistractors(lex.idiom, (x) => x.idiom,
        (x, y) => !(x.meaning === a.meaning && y.meaning === b.meaning) && x.idiom + "／" + y.idiom !== a.idiom + "／" + b.idiom, a, b);
      return make("無限・成語配對",
        "甲的意思是「" + a.meaning + "」；乙的意思是「" + b.meaning + "」。甲、乙依序是哪兩個成語？",
        a.idiom + "／" + b.idiom, ds.map((d) => d.value),
        "答案是「" + a.idiom + "／" + b.idiom + "」。\n這題在問：兩個意思各是哪個成語。甲「" + a.meaning + "」是「" + a.idiom + "」，乙「" + b.meaning + "」是「" + b.idiom + "」。" +
        "\n為什麼（甲）：" + a.explain + "\n為什麼（乙）：" + b.explain + "\n" + pairWrong(ds, (x, y) => "分別是「" + x.meaning + "」和「" + y.meaning + "」"));
    }
    const ds = pairDistractors(lex.idiom, (x) => x.meaning,
      (x, y) => x.meaning + "／" + y.meaning !== a.meaning + "／" + b.meaning, a, b);
    return make("無限・成語配對",
      "成語甲「" + a.idiom + "」、乙「" + b.idiom + "」，甲、乙的意思依序是？",
      a.meaning + "／" + b.meaning, ds.map((d) => d.value),
      "答案是「" + a.meaning + "／" + b.meaning + "」。\n這題在問：兩個成語各是什麼意思。「" + a.idiom + "」是「" + a.meaning + "」，「" + b.idiom + "」是「" + b.meaning + "」。" +
      "\n為什麼（甲）：" + a.explain + "\n為什麼（乙）：" + b.explain + "\n" + pairWrong(ds, (x, y) => "是「" + x.idiom + "」和「" + y.idiom + "」的意思"));
  }
  if (t === "classicalPair" || t === "classicalPairRev") {
    const a = lex.classical[i], b = lex.classical[j];
    if (t === "classicalPair") {
      const ds = pairDistractors(lex.classical, (x) => x.word,
        (x, y) => !(x.meaning === a.meaning && y.meaning === b.meaning) && x.word + "／" + y.word !== a.word + "／" + b.word, a, b);
      return make("無限・文言詞義配對",
        "甲的意思是「" + a.meaning + "」；乙的意思是「" + b.meaning + "」。甲、乙依序是哪兩個文言詞？",
        a.word + "／" + b.word, ds.map((d) => d.value),
        "答案是「" + a.word + "／" + b.word + "」。\n這題在問：兩個意思各是哪個古文詞。甲「" + a.meaning + "」是「" + a.word + "」，乙「" + b.meaning + "」是「" + b.word + "」。" +
        "\n為什麼（甲）：" + a.explain + "\n為什麼（乙）：" + b.explain + "\n" + pairWrong(ds, (x, y) => "分別是「" + x.meaning + "」和「" + y.meaning + "」"));
    }
    const ds = pairDistractors(lex.classical, (x) => x.meaning,
      (x, y) => x.meaning + "／" + y.meaning !== a.meaning + "／" + b.meaning, a, b);
    return make("無限・文言詞義配對",
      "文言詞甲「" + a.word + "」、乙「" + b.word + "」，甲、乙的意思依序是？",
      a.meaning + "／" + b.meaning, ds.map((d) => d.value),
      "答案是「" + a.meaning + "／" + b.meaning + "」。\n這題在問：兩個古文詞各是什麼意思。「" + a.word + "」是「" + a.meaning + "」，「" + b.word + "」是「" + b.meaning + "」。" +
      "\n為什麼（甲）：" + a.explain + "\n為什麼（乙）：" + b.explain + "\n" + pairWrong(ds, (x, y) => "是「" + x.word + "」和「" + y.word + "」的意思"));
  }
  if (t === "authorPair" || t === "authorPairRev") {
    const a = lex.author[i], b = lex.author[j];
    if (t === "authorPair") {
      const ds = pairDistractors(lex.author, (x) => x.author,
        (x, y) => x.author + "／" + y.author !== a.author + "／" + b.author, a, b);
      return make("無限・作者作品配對",
        "甲《" + a.work + "》、乙《" + b.work + "》，甲、乙的作者依序是？",
        a.author + "／" + b.author, ds.map((d) => d.value),
        "答案是「" + a.author + "／" + b.author + "」。\n這題在問：兩部作品各是誰寫的。《" + a.work + "》是" + a.author + "，《" + b.work + "》是" + b.author + "。" +
        "\n為什麼（甲）：" + a.explain + "\n為什麼（乙）：" + b.explain + "\n" + pairWrong(ds, (x, y) => "是《" + x.work + "》和《" + y.work + "》的作者"));
    }
    const ds = pairDistractors(lex.author, (x) => x.work,
      (x, y) => !(x.author === a.author && y.author === b.author) && x.work + "／" + y.work !== a.work + "／" + b.work, a, b);
    return make("無限・作者作品配對",
      "甲是" + a.author + "、乙是" + b.author + "，甲、乙的作品依序是？",
      a.work + "／" + b.work, ds.map((d) => d.value),
      "答案是「" + a.work + "／" + b.work + "」。\n這題在問：兩個人各寫了哪部作品。" + a.author + "作《" + a.work + "》，" + b.author + "作《" + b.work + "》。" +
      "\n為什麼（甲）：" + a.explain + "\n為什麼（乙）：" + b.explain + "\n" + pairWrong(ds, (x, y) => "是" + x.author + "和" + y.author + "所作"));
  }
  // readingPair
  const a = lex.reading[i], b = lex.reading[j];
  const ds = pairDistractors(lex.reading, (x) => x.reading,
    (x, y) => x.reading + "／" + y.reading !== a.reading + "／" + b.reading, a, b);
  return make("無限・形音義配對",
    "甲「" + a.word + "」的「" + a.char + "」；乙「" + b.word + "」的「" + b.char + "」。甲、乙的讀音依序是？",
    a.reading + "／" + b.reading, ds.map((d) => d.value),
    "答案是「" + a.reading + "／" + b.reading + "」。\n這題在問：兩個字各怎麼讀。「" + a.word + "」的「" + a.char + "」讀" + a.reading +
    "，「" + b.word + "」的「" + b.char + "」讀" + b.reading + "。" + "\n為什麼（甲）：" + a.explain + "\n為什麼（乙）：" + b.explain + "\n" +
    pairWrong(ds, (x, y) => "是「" + x.word + "」的「" + x.char + "」和「" + y.word + "」的「" + y.char + "」讀音"));
}

// 特工任務（任務式練法）：先測標信心→看講解歸類錯因→復盤→間隔複習。純函式供測試。
function agentClassifyError(record) {
  if (record.correct) return record.confidence === "guess" ? "猜對（假會）" : "真會";
  if (record.errorKind) return record.errorKind;
  return record.confidence === "guess" ? "猜錯" : "觀念不懂";
}
function agentMissionSummary(records) {
  const total = records.length;
  const right = records.filter((r) => r.correct).length;
  const guessedRight = records.filter((r) => r.correct && r.confidence === "guess");
  const guessed = records.filter((r) => r.confidence === "guess");
  const overconfident = records.filter((r) => !r.correct && r.confidence === "sure");
  const sure = records.filter((r) => r.confidence === "sure");
  const byUnit = {};
  for (const r of records) {
    const u = r.unit || "綜合";
    byUnit[u] = byUnit[u] || { unit: u, total: 0, right: 0, weak: 0 };
    byUnit[u].total++; if (r.correct) byUnit[u].right++;
    if (!r.correct || r.confidence === "guess") byUnit[u].weak++;
  }
  const units = Object.values(byUnit).sort((a, b) => b.weak - a.weak || a.right / a.total - b.right / b.total);
  const weakest = units.length && units[0].weak > 0 ? units[0] : null;
  const kinds = {};
  for (const r of records) { const k = agentClassifyError(r); kinds[k] = (kinds[k] || 0) + 1; }
  return { total, right, pct: total ? Math.round(right / total * 100) : 0,
    guessedRight: guessedRight.length, guessed: guessed.length,
    guessRate: total ? Math.round(guessed.length / total * 100) : 0,
    overconfident: overconfident.length,
    surePct: sure.length ? Math.round(sure.filter((r) => r.correct).length / sure.length * 100) : null,
    guessPct: guessed.length ? Math.round(guessedRight.length / guessed.length * 100) : null,
    feynmanPending: records.filter((r) => r.feynman === false).length,
    weakestUnit: weakest ? weakest.unit : null,
    weakest, kinds,
    nextMission: weakest ? "下一任務：主攻「" + weakest.unit + "」，先看講解再做同單元 10 題。"
      : "下一任務：換一科或提高難度，維持手感。" };
}
// 間隔重複階梯：答錯 1 天後→複習答對（確定）3 天後→再答對 7 天後→畢業不再排。
// 猜對直接進 3 天階；費曼沒確認（講不出為什麼）隔天再測。
function agentReviewSchedule(records, nowMs) {
  const day = 86400000, out = [];
  for (const r of records) {
    if (!r.correct) out.push({ ...r, kind: "錯題複習", streak: 0, due: nowMs + day });
    else if (r.confidence === "guess") out.push({ ...r, kind: "猜對複習", streak: 1, due: nowMs + 3 * day });
    else if (r.feynman === false) out.push({ ...r, kind: "費曼複習", streak: 0, due: nowMs + day });
    else if (r.isReview) {
      const streak = (r.streak || 0) + 1;
      if (streak === 1) out.push({ ...r, kind: "間隔複習", streak, due: nowMs + 3 * day });
      else if (streak === 2) out.push({ ...r, kind: "間隔複習", streak, due: nowMs + 7 * day });
      // streak>=3 畢業：連續複習答對三次，不再排
    }
  }
  return out;
}
// 交錯練習：依 key（科目/單元/分類）輪流出題，避免整段同一類；同組內順序洗牌。
function interleaveQueue(items, keyFn, rng) {
  const rand = rng || Math.random;
  const groups = {};
  for (const it of items) { const k = keyFn(it); (groups[k] = groups[k] || []).push(it); }
  for (const k of Object.keys(groups)) {
    const a = groups[k];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  }
  const out = [];
  let keys = Object.keys(groups);
  while (out.length < items.length) {
    keys = keys.filter((k) => groups[k].length);
    // 先出剩最多的組，但避開上一題同組（還有其他組時）
    keys.sort((a, b) => groups[b].length - groups[a].length);
    let pick = keys[0];
    if (out.length && keyFn(out[out.length - 1]) === pick && keys.length > 1) pick = keys[1];
    out.push(groups[pick].shift());
  }
  return out;
}
function agentDueReviews(list, nowMs) {
  return (list || []).filter((x) => x.due <= nowMs).sort((a, b) => a.due - b.due);
}
// 國文整合專區混出：一輪 20 題＝歷屆國文 8＋專區原創 8＋無限生成 4。
// 未練優先（seen 內的排後面，整池練完才重出）；專區弱分類至少占 3 題（有題才算）；
// 歷屆非選每輪至多 1 題（自評不計分）；三來源交錯洗牌、同一題不重複。純函式供測試。
function buildChineseIntegratedQueue(opts) {
  const rng = (opts && opts.rng) || Math.random;
  const shuf = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const unseenFirst = (items, seen) =>
    shuf(items.filter((q) => !(seen || {})[q.id])).concat(shuf(items.filter((q) => (seen || {})[q.id])));
  const pastPool = unseenFirst(opts.past || [], opts.pastSeen);
  const pastPick = [];
  let openUsed = 0;
  for (const q of pastPool) {
    if (pastPick.length >= 8) break;
    if (q.type === "open") { if (openUsed >= 1) continue; openUsed++; }
    pastPick.push({ source: "past", data: q });
  }
  const gzPoolAll = unseenFirst(opts.gz || [], opts.gzSeen);
  const gzPick = [];
  if (opts.weakCat) {
    for (const q of gzPoolAll) {
      if (gzPick.length >= 3) break;
      if (q.cat === opts.weakCat) gzPick.push({ source: "gz", data: q });
    }
  }
  for (const q of gzPoolAll) {
    if (gzPick.length >= 8) break;
    if (!gzPick.some((x) => x.data.id === q.id)) gzPick.push({ source: "gz", data: q });
  }
  const infPick = (opts.infinite || []).slice(0, 4).map((q) => ({ source: "infinite", data: q }));
  let queue = pastPick.concat(gzPick, infPick);
  // 任一來源不足時用其他來源補滿 20（不重複）
  if (queue.length < 20) {
    const used = new Set(queue.map((x) => x.source + ":" + x.data.id));
    for (const q of gzPoolAll.concat(pastPool)) {
      if (queue.length >= 20) break;
      const src = q.cat ? "gz" : "past";
      if (used.has(src + ":" + q.id)) continue;
      if (src === "past" && q.type === "open" && openUsed >= 1) continue;
      if (src === "past" && q.type === "open") openUsed++;
      used.add(src + ":" + q.id);
      queue.push({ source: src, data: q });
    }
  }
  return interleaveQueue(queue, (x) => x.source + ":" + (x.data.cat || x.data.year || ""), rng);
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = { CATEGORIES, WHEEL, MAX_DUEL_ANSWERS, createDuelState, missingCrowns, duelSpin, duelChooseCrown, duelAnswer, makeRoomCode, shuffledIndices, createOnlineHost, createGuestSession, sprintSort, createDealer, mergeWrongBook, loadWithRetry, generateInfiniteQuestion, infinitePoolSize, agentClassifyError, agentMissionSummary, agentReviewSchedule, agentDueReviews, buildChineseIntegratedQueue, interleaveQueue };
}

// ---------- 瀏覽器 UI ----------
if (typeof document !== "undefined") {
const $ = (id) => document.getElementById(id);
const SUBJECTS = ["國文", "英文", "數學", "社會", "自然"];
const CAT_COLORS = { "國文": "#ef476f", "英文": "#118ab2", "數學": "#f4a261", "社會": "#e76f51", "自然": "#2a9d8f", "綜合": "#9b5de5", "王冠": "#ffb703" };
let selectedSubject = "全部";
let selectedMode = "classic";
let game = null;   // 單人模式
let duel = null;   // 線上對戰狀態
let online = null; // 線上連線狀態
// 題庫分科懶載入：第一次需要哪科才抓哪科（慢速網路首載輕量），之後走快取
const QFILES = { "國文": "q-chinese.js", "英文": "q-english.js", "數學": "q-math.js", "社會": "q-social.js", "自然": "q-science.js" };
// 必須與 q-*.js 寫入的 window.QBANK 是同一個物件（const 在 if 區塊內，外部 script 看不到）
const QBANK = (window.QBANK = window.QBANK || {}); const QLOADING = {};
let ONLINE_QUESTIONS = null;
function loadScriptOnce(src, timeoutMs) {
  return new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    let done = false;
    const timer = setTimeout(() => {
      if (done) return; done = true; sc.remove(); reject(new Error("timeout"));
    }, timeoutMs || 60000);
    sc.onload = () => { if (done) return; done = true; clearTimeout(timer); resolve(); };
    sc.onerror = () => { if (done) return; done = true; clearTimeout(timer); sc.remove(); reject(new Error("load")); };
    sc.src = src;
    document.head.appendChild(sc);
  });
}
function loadSubject(subject) {
  if (QBANK[subject]) return Promise.resolve(QBANK[subject]);
  if (QLOADING[subject]) return QLOADING[subject];
  const base = QFILES[subject] + "?v=" + (window.BANK_VERSION || "1");
  QLOADING[subject] = loadWithRetry((attempt) => {
    if (QBANK[subject]) return Promise.resolve();
    // 重試加 cache-busting，避開壞掉的快取/半截回應
    const src = attempt === 0 ? base : base + "&r=" + attempt + "-" + Date.now();
    return loadScriptOnce(src, 60000).then(() => {
      if (!QBANK[subject]) throw new Error("empty");
    });
  }, { retries: 3 }).then(() => QBANK[subject])
    .then((bank) => { delete QLOADING[subject]; refreshSeenProgress(); return bank; })
    .catch((err) => { delete QLOADING[subject]; throw err; });
  return QLOADING[subject];
}
async function loadAllSubjects() {
  // 慢速網路：一科一科依序抓，不要五科同時塞爆
  for (const s of SUBJECTS) await loadSubject(s);
  ONLINE_QUESTIONS = SUBJECTS.flatMap((s) => QBANK[s]);
  return ONLINE_QUESTIONS;
}
// 背景預載：主畫面出現後閒置時一科一科抓，點模式時題庫多半已在快取
let preloadStarted = false;
function preloadBanks() {
  if (preloadStarted) return;
  preloadStarted = true;
  const step = (i) => {
    if (i >= SUBJECTS.length) return;
    loadSubject(SUBJECTS[i]).catch(() => {}).then(() => setTimeout(() => step(i + 1), 300));
  };
  const kick = () => step(0);
  if (window.requestIdleCallback) requestIdleCallback(kick, { timeout: 4000 });
  else setTimeout(kick, 1500);
}
// 已練紀錄（跨場次不重複）：localStorage 存每科練過的題目 id 與輪次
function loadSeen() {
  try { return JSON.parse(localStorage.getItem("xuece-king-seen") || "{}"); } catch (e) { return {}; }
}
let SEEN = loadSeen(); // {subject:{seen:[ids],cycle:n}} 或舊格式 {subject:[ids]}
SUBJECTS.forEach((s) => {
  if (Array.isArray(SEEN[s])) SEEN[s] = { seen: SEEN[s], cycle: 1 };
  if (!SEEN[s]) SEEN[s] = { seen: [], cycle: 1 };
});
function saveSeen() { localStorage.setItem("xuece-king-seen", JSON.stringify(SEEN)); refreshSeenProgress(); }
let dealer = null;
function getDealer() {
  if (!dealer) {
    const seenIds = {};
    SUBJECTS.forEach((s) => (seenIds[s] = SEEN[s].seen));
    dealer = createDealer(QBANK, seenIds, Math.random, (subject, id, reset) => {
      if (reset) { SEEN[subject].seen = []; SEEN[subject].cycle++; }
      else if (id && !SEEN[subject].seen.includes(id)) SEEN[subject].seen.push(id);
      saveSeen();
    });
    dealer._seenIds = seenIds;
  }
  return dealer;
}
function markSeen(q) {
  if (!q || !q.id) return;
  if (!SEEN[q.subject].seen.includes(q.id)) { SEEN[q.subject].seen.push(q.id); saveSeen(); }
  if (dealer && dealer._seenIds && !dealer._seenIds[q.subject].includes(q.id))
    dealer._seenIds[q.subject].push(q.id);
}
function refreshSeenProgress() {
  const el = $("seen-progress");
  if (!el || !window.BANK_TOTALS) return;
  el.textContent = SUBJECTS.map((s) =>
    s + (QBANK[s] ? "✓" : "…") + "已練 " + SEEN[s].seen.length + "/" + window.BANK_TOTALS[s] +
    (SEEN[s].cycle > 1 ? "（第" + SEEN[s].cycle + "輪）" : "")).join("・") +
    "。練過的題目不會再出現，整科練完才重新洗牌。";
}
function diffLabel(q) {
  return ({ basic: "基礎", core: "核心", hard: "進階" }[q.diff] || "核心") + (q.hf ? "・高頻" : "");
}

// 自動結算：依當年考試五標對照。五標表來源：大考中心各學年度「各科成績標準一覽表」
// （經公視/TVBS/今周刊/Arete 等整理交叉核對，2026-12-31 查證；113數A後標採多數來源5級分）
// 順序：[頂標,前標,均標,後標,底標]（級分）。108-110數學為單一科，111起分數A/數B。
const FIVE_STANDARDS = {
  108:{國文:[13,13,11,9,8],英文:[14,13,10,5,4],數學:[14,12,9,5,4],社會:[13,12,10,9,7],自然:[13,11,8,6,5]},
  109:{國文:[13,13,11,9,8],英文:[14,12,9,6,4],數學:[14,13,9,5,4],社會:[13,12,10,8,7],自然:[13,11,8,6,5]},
  110:{國文:[13,12,11,9,8],英文:[13,12,8,5,4],數學:[11,9,6,4,3],社會:[13,12,10,8,7],自然:[13,12,8,6,5]},
  111:{國文:[13,12,10,9,7],英文:[13,12,8,5,4],數學A:[10,8,6,4,3],數學B:[13,11,8,4,3],社會:[13,12,11,9,7],自然:[14,12,10,7,5]},
  112:{國文:[13,12,11,9,8],英文:[13,11,8,5,4],數學A:[11,9,7,5,4],數學B:[12,10,7,4,3],社會:[12,11,9,8,6],自然:[13,11,9,6,5]},
  113:{國文:[13,12,11,9,8],英文:[13,11,8,5,3],數學A:[12,10,7,5,3],數學B:[12,9,6,4,3],社會:[13,12,10,8,6],自然:[13,12,9,6,5]},
  114:{國文:[13,12,10,9,7],英文:[13,11,8,4,3],數學A:[11,9,6,4,3],數學B:[12,10,6,4,3],社會:[13,12,10,8,7],自然:[13,12,9,7,5]},
  115:{國文:[13,12,10,9,7],英文:[13,11,8,5,3],數學A:[12,10,8,5,4],數學B:[11,9,5,3,2],社會:[13,12,10,8,7],自然:[13,12,9,7,5]}
};
function standardsFor(year, subject) {
  const y = FIVE_STANDARDS[year] ? year : 115;
  let subj = subject || "國文";
  if (subj === "國綜" || subj === "國寫" || subj === "國文（選擇題）" || subj === "全部") subj = "國文";
  if (subj === "數學" || subj === "數學（舊制）") subj = y >= 111 ? "數學A" : "數學";
  const table = FIVE_STANDARDS[y][subj] || FIVE_STANDARDS[y]["國文"];
  return { year: y, subject: subj, table };
}
function bandForGrade(grade, table) {
  const names = ["頂標", "前標", "均標", "後標", "底標"];
  for (let i = 0; i < 5; i++) if (grade >= table[i]) return names[i];
  return "未達底標";
}
function scoreEstimate(right, total, ctx) {
  const pct = total > 0 ? Math.round((right / total) * 100) : 0;
  const cuts = [[92,15],[88,14],[84,13],[79,12],[74,11],[68,10],[62,9],[55,8],[48,7],[41,6],[34,5],[27,4],[20,3],[12,2],[1,1]];
  let grade = 0;
  for (const [min, g] of cuts) if (pct >= min) { grade = g; break; }
  const std = standardsFor(ctx && ctx.year, ctx && ctx.subject);
  return { right, total, pct, score100: pct, grade,
    band: bandForGrade(grade, std.table), stdYear: std.year, stdSubject: std.subject, stdTable: std.table };
}
function scoreSummaryText(right, total, ctx) {
  const s = scoreEstimate(right, total, ctx);
  const t = s.stdTable;
  return "自動結算：答對 " + s.right + " / " + s.total + " 題，正確率 " + s.pct +
    "%，換算 " + s.score100 + " 分（百分制），估計級分 " + s.grade +
    " 級分；依 " + s.stdYear + " 年" + s.stdSubject + "五標（頂" + t[0] + "・前" + t[1] +
    "・均" + t[2] + "・後" + t[3] + "・底" + t[4] + "）對照估計落點：" + s.band +
    "（正確率換算為近似，非選/權重未計，非正式成績）";
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function show(screenId) {
  ["screen-start", "screen-duel", "screen-duel-result", "screen-quiz", "screen-result", "screen-gz", "screen-past", "screen-pastquiz", "screen-wrong", "screen-agent", "screen-gzall", "screen-guess"]
    .forEach((id) => $(id).classList.toggle("hidden", id !== screenId));
  window.scrollTo(0, 0);
}

// 原創 SVG 圖案
function crownSVG(color) {
  return '<svg viewBox="0 0 100 100"><polygon points="10,78 16,34 36,56 50,22 64,56 84,34 90,78" fill="' + (color || "#ffb703") + '" stroke="#b85c00" stroke-width="4" stroke-linejoin="round"/><rect x="12" y="78" width="76" height="11" rx="5" fill="#fb8500"/><circle cx="50" cy="62" r="7" fill="#ef476f"/><circle cx="28" cy="68" r="5" fill="#118ab2"/><circle cx="72" cy="68" r="5" fill="#2a9d8f"/></svg>';
}
function catIconSVG(cat) {
  const c = CAT_COLORS[cat] || "#9b5de5";
  const inner = {
    "國文": '<path d="M50 28 C40 18 24 16 14 20 V76 C24 72 40 74 50 84 C60 74 76 72 86 76 V20 C76 16 60 18 50 28 Z" fill="' + c + '"/><path d="M50 28 V84" stroke="#fff" stroke-width="4"/>',
    "英文": '<text x="50" y="74" font-size="62" font-weight="900" text-anchor="middle" fill="' + c + '" font-family="Georgia,serif">A</text>',
    "數學": '<text x="50" y="72" font-size="58" font-weight="900" text-anchor="middle" fill="' + c + '">÷</text><circle cx="50" cy="50" r="40" fill="none" stroke="' + c + '" stroke-width="6"/>',
    "社會": '<circle cx="50" cy="50" r="38" fill="' + c + '"/><ellipse cx="50" cy="50" rx="17" ry="38" fill="none" stroke="#fff" stroke-width="4"/><path d="M12 50 H88 M20 30 H80 M20 70 H80" stroke="#fff" stroke-width="4" fill="none"/>',
    "自然": '<path d="M42 12 H58 M46 12 V40 L26 78 A8 8 0 0 0 34 90 H66 A8 8 0 0 0 74 78 L54 40 V12" fill="none" stroke="' + c + '" stroke-width="7" stroke-linejoin="round"/><path d="M34 66 H66 L74 78 A8 8 0 0 1 66 90 H34 A8 8 0 0 1 26 78 Z" fill="' + c + '"/><circle cx="46" cy="78" r="4" fill="#fff"/><circle cx="58" cy="72" r="3" fill="#fff"/>',
    "綜合": '<polygon points="50,8 61,38 93,38 67,57 77,89 50,70 23,89 33,57 7,38 39,38" fill="' + c + '" stroke="#6d28a8" stroke-width="3" stroke-linejoin="round"/>',
    "王冠": ""
  }[cat];
  if (cat === "王冠") return crownSVG();
  return '<svg viewBox="0 0 100 100">' + inner + "</svg>";
}
function avatarSVG(alt) {
  // 原創畢業生玩家（兩位玩家用不同帽色區分）
  return '<svg viewBox="0 0 100 100"><circle cx="50" cy="56" r="30" fill="#ffd6a5"/><circle cx="40" cy="54" r="3.5" fill="#333"/><circle cx="60" cy="54" r="3.5" fill="#333"/><path d="M41 66 q9 8 18 0" stroke="#333" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="33" cy="63" r="5" fill="#ffb4a2" opacity=".8"/><circle cx="67" cy="63" r="5" fill="#ffb4a2" opacity=".8"/><polygon points="50,14 92,30 50,46 8,30" fill="'+(alt?"#9d0208":"#2b1055")+'"/><path d="M30 38 V56 C30 66 70 66 70 56 V38 L50 46 Z" fill="#3a1666"/><line x1="92" y1="30" x2="92" y2="52" stroke="#ffb703" stroke-width="5" stroke-linecap="round"/><circle cx="92" cy="56" r="5" fill="#ffb703"/></svg>';
}
function renderCrownSlots(el, owned) {
  el.innerHTML = "";
  CATEGORIES.forEach((cat) => {
    const slot = document.createElement("div");
    const has = owned.includes(cat);
    slot.className = "crown-slot" + (has ? " owned" : "");
    if (has) slot.style.background = CAT_COLORS[cat];
    slot.title = cat;
    slot.innerHTML = crownSVG(has ? "#fff" : "#ffffff");
    el.appendChild(slot);
  });
}
function confetti() {
  const box = $("confetti");
  const colors = ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#9b5de5", "#fb8500"];
  for (let i = 0; i < 50; i++) {
    const p = document.createElement("div");
    p.className = "confetti-piece";
    p.style.left = Math.random() * 100 + "vw";
    p.style.background = colors[i % colors.length];
    p.style.animationDuration = 1.6 + Math.random() * 1.6 + "s";
    p.style.animationDelay = Math.random() * 0.4 + "s";
    box.appendChild(p);
    setTimeout(() => p.remove(), 3800);
  }
}

// ---------- 對戰 ----------
function buildWheel() {
  const seg = 360 / WHEEL.length, R = 150, C = 160;
  let parts = "";
  WHEEL.forEach((cat, i) => {
    const a0 = (i * seg - 90) * Math.PI / 180, a1 = ((i + 1) * seg - 90) * Math.PI / 180;
    const x0 = C + R * Math.cos(a0), y0 = C + R * Math.sin(a0);
    const x1 = C + R * Math.cos(a1), y1 = C + R * Math.sin(a1);
    parts += '<path d="M' + C + "," + C + " L" + x0.toFixed(1) + "," + y0.toFixed(1) +
      " A" + R + "," + R + " 0 0 1 " + x1.toFixed(1) + "," + y1.toFixed(1) + ' Z" fill="' + CAT_COLORS[cat] + '" stroke="#fff" stroke-width="3"/>';
    const mid = i * seg + seg / 2;
    parts += '<g transform="rotate(' + mid + " " + C + " " + C + ')">' +
      '<text x="' + C + '" y="' + (C - R + 34) + '" font-size="21" font-weight="900" fill="#fff" text-anchor="middle" style="text-shadow:0 1px 2px rgba(0,0,0,.4)">' + cat + "</text></g>";
  });
  $("wheel").innerHTML = '<svg viewBox="0 0 320 320">' + parts + "</svg>";
}
function clearDuelTimers() {
  if (!duel) return;
  duel.timeouts.forEach(clearTimeout);
  duel.timeouts = [];
  clearInterval(duel.timer);
}
function playerLabel(i) {
  if (!duel) return i === 0 ? "玩家1" : "玩家2";
  return duel.state.players[i].name;
}
function resetWheel() {
  if (duel) duel.wheelRotation = 0;
  $("wheel").style.transition = "none";
  $("wheel").style.transform = "rotate(0deg)";
}
function renderDuelPlayers() {
  $("duel-name-0").textContent = playerLabel(0);
  $("duel-name-1").textContent = playerLabel(1);
  $("duel-avatar-0").innerHTML = avatarSVG(false);
  $("duel-avatar-1").innerHTML = avatarSVG(true);
  renderCrownSlots($("duel-crowns-0"), duel.state.players[0].crowns);
  renderCrownSlots($("duel-crowns-1"), duel.state.players[1].crowns);
  $("duel-player-0").classList.toggle("active", duel.state.turn === 0 && !duel.state.finished);
  $("duel-player-1").classList.toggle("active", duel.state.turn === 1 && !duel.state.finished);
}
function duelBanner(text) { $("duel-banner").textContent = text; }
function rotateWheelTo(seg) {
  const idx = WHEEL.indexOf(seg);
  const segDeg = 360 / WHEEL.length;
  const center = idx * segDeg + segDeg / 2;
  const targetMod = (360 - center) % 360;
  const currentMod = ((duel.wheelRotation % 360) + 360) % 360;
  const delta = ((targetMod - currentMod) + 360) % 360;
  duel.wheelRotation += 360 * 5 + delta;
  const wheel = $("wheel");
  wheel.style.transition = "transform 3.2s cubic-bezier(.12,.8,.08,1)";
  wheel.style.transform = "rotate(" + duel.wheelRotation + "deg)";
}
function duelResult() {
  const s = duel.state;
  $("result-name-0").textContent = playerLabel(0);
  $("result-name-1").textContent = playerLabel(1);
  $("result-avatar-player").innerHTML = avatarSVG(false);
  $("result-avatar-player2").innerHTML = avatarSVG(true);
  renderCrownSlots($("result-crowns-player"), s.players[0].crowns);
  renderCrownSlots($("result-crowns-ai"), s.players[1].crowns);
  const iWon = online && s.winner === online.myIndex;
  if (s.winner >= 0) {
    $("duel-result-title").textContent = playerLabel(s.winner) + " 獲勝，知識王！";
    $("duel-result-sub").textContent = s.players[s.winner].crowns.length >= 6
      ? "六科皇冠全部集滿，太強了！" : "皇冠數領先，拿下這一場！";
    if (iWon) confetti();
  } else {
    $("duel-result-title").textContent = "平手！";
    $("duel-result-sub").textContent = "勢均力敵，再戰一場分高下。";
  }
  const stats = $("duel-result-stats");
  stats.innerHTML = "";
  [["皇冠", s.players[0].crowns.length + " : " + s.players[1].crowns.length],
   ["答對", s.players[0].correct + " : " + s.players[1].correct],
   ["答錯", s.players[0].wrong + " : " + s.players[1].wrong],
   ["總題數", String(s.totalAnswers)]].forEach(([k, v]) => {
    const div = document.createElement("div");
    div.className = "stat-row";
    div.innerHTML = "<span></span><strong></strong>";
    div.children[0].textContent = k + "（" + playerLabel(0) + " : " + playerLabel(1) + "）";
    div.children[1].textContent = v;
    stats.appendChild(div);
  });
  show("screen-duel-result");
}

// ---------- 錯題本 ----------
function loadWrongBook() {
  try { return JSON.parse(localStorage.getItem("xuece-king-wrongbook") || "[]"); } catch (e) { return []; }
}
function saveWrongBook(book) {
  localStorage.setItem("xuece-king-wrongbook", JSON.stringify(book));
  refreshWrongCount();
refreshSeenProgress();
$("btn-reset-seen").addEventListener("click", () => {
  if (!confirm("重置題庫進度？所有科目已練紀錄會清空，題目會重新洗牌出現。錯題本不會被刪。")) return;
  SUBJECTS.forEach((s) => (SEEN[s] = { seen: [], cycle: 1 }));
  dealer = null; saveSeen();
});
}
function addWrong(entry) { saveWrongBook(mergeWrongBook(loadWrongBook(), entry)); }
function refreshWrongCount() {
  const el = $("wrong-count");
  if (el) el.textContent = "目前錯題 " + loadWrongBook().length + " 筆（單人練習、國文專區、歷屆逐題答錯都會自動收進來）";
}
function openWrongBook() {
  show("screen-wrong");
  const book = loadWrongBook();
  const box = $("wrong-list"); box.innerHTML = "";
  if (!book.length) box.innerHTML = "<p class=\"rules\">還沒有錯題。去單人練習、國文專區或歷屆逐題練習，答錯的會自動收進來。</p>";
  book.forEach((e) => {
    const div = document.createElement("div"); div.className = "review-item";
    if (e.type === "past") {
      const rq = document.createElement("div"); rq.className = "rq";
      rq.textContent = "【" + e.year + "學測・" + e.subject + "・第" + e.no + "題】" + e.q;
      const ra = document.createElement("div"); ra.className = "ra";
      ra.textContent = "官方答案：" + e.answerText;
      const re = document.createElement("div"); re.className = "re";
      re.textContent = (e.explain ? "講解：" + e.explain + " " : "") + "出處：大考中心 " + e.year + " 學測" + e.subject + "。回歷屆練習重做這一題。";
      div.append(rq, ra, re);
    } else if (e.type === "paper") {
      div.innerHTML = "<div class=\"rq\"></div><div class=\"re\">歷屆答錯，回去對官方答案看解析，再重做一次。</div>";
      div.children[0].textContent = e.year + " 學測・" + e.subject + "・第 " + e.qnum + " 題";
    } else {
      const rq = document.createElement("div"); rq.className = "rq";
      rq.textContent = "【" + e.subject + "・" + e.unit + "】" + e.q;
      const ra = document.createElement("div"); ra.className = "ra";
      ra.textContent = "正解：" + e.options[e.answer];
      const re = document.createElement("div"); re.className = "re"; re.textContent = e.explain;
      div.append(rq, ra, re);
    }
    box.appendChild(div);
  });
}

// ---------- 單人練習（沿用原玩法） ----------
function bestKey() { return "xuece-king-best-" + selectedMode + "-" + selectedSubject; }
function refreshBest() {
  const best = localStorage.getItem(bestKey());
  $("best-score").textContent = best ? "這個模式最高分：" + best : "";
}
document.querySelectorAll("#subject-chips .chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#subject-chips .chip").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    selectedSubject = btn.dataset.subject;
    refreshBest();
  });
});
document.querySelectorAll("#mode-list .mode").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#mode-list .mode").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    selectedMode = btn.dataset.mode;
    refreshBest();
  });
});
function buildPool() {
  const pool = selectedSubject === "全部"
    ? SUBJECTS.flatMap((s) => QBANK[s] || [])
    : (QBANK[selectedSubject] || []).slice();
  const weakCounts = weakUnitCounts();
  const weakFirst = (arr) => shuffle(arr).sort((a, b) =>
    (weakCounts[b.subject + "/" + b.unit] || 0) - (weakCounts[a.subject + "/" + a.unit] || 0));
  const unseenFirst = (arr) => {
    const unseen = arr.filter((q) => !SEEN[q.subject].seen.includes(q.id));
    const seen = arr.filter((q) => SEEN[q.subject].seen.includes(q.id));
    return [...weakFirst(unseen), ...weakFirst(seen)];
  };
  if (selectedMode === "sprint") {
    // 考前衝刺：高頻 basic/core 優先，同級內未練過的先出
    const grouped = sprintSort(pool);
    const out = [];
    let i = 0;
    while (i < grouped.length) {
      let j = i;
      while (j < grouped.length && grouped[j].hf === grouped[i].hf && grouped[j].diff === grouped[i].diff) j++;
      out.push(...unseenFirst(grouped.slice(i, j))); i = j;
    }
    return out;
  }
  return unseenFirst(pool);
}
async function startGame() {
  const btn = $("btn-start");
  try {
    if (selectedSubject === "全部") { btn.textContent = "載入題庫中…"; await loadAllSubjects(); }
    else if (!QBANK[selectedSubject]) { btn.textContent = "載入【" + selectedSubject + "】題庫中…"; await loadSubject(selectedSubject); }
  } catch (e) {
    btn.textContent = "題庫載入失敗，點我重新載入";
    return;
  }
  btn.textContent = "開始單人練習";
  let pool = buildPool();
  if (selectedMode === "classic") pool = pool.slice(0, 10);
  if (selectedMode === "sprint") pool = pool.slice(0, 20);
  // 交錯練習：混科目/單元輪流出，不要整段同一類
  pool = interleaveQueue(pool.slice(0, 20), (q) => q.subject + "/" + q.unit).concat(pool.slice(20));
  game = {
    pool, index: 0, score: 0, correct: 0, answered: 0,
    streak: 0, bestStreak: 0, wrong: [], bySubject: {},
    timer: null, deadline: 0, locked: false,
    totalDeadline: selectedMode === "timed" ? Date.now() + 60000 : 0
  };
  SUBJECTS.forEach((s) => (game.bySubject[s] = { right: 0, total: 0 }));
  show("screen-quiz");
  nextQuestion();
}
function questionTimeLimit() {
  if (selectedMode === "timed") return Math.max(0, (game.totalDeadline - Date.now()) / 1000);
  return 20;
}
function nextQuestion() {
  clearInterval(game.timer);
  if (game.index >= game.pool.length) return endGame();
  if (selectedMode === "timed" && Date.now() >= game.totalDeadline) return endGame();
  game.locked = false;
  const q = game.pool[game.index];
  if (!game.isWrongReview) markSeen(q);
  game.currentOrder = shuffle(q.options.map((text, i) => ({ text, correct: i === q.answer })));
  $("quiz-progress").textContent =
    (selectedMode === "classic" || selectedMode === "sprint") ? "第 " + (game.index + 1) + " / " + game.pool.length + " 題"
    : "已答 " + game.answered + " 題";
  $("quiz-streak").textContent = game.streak >= 2 ? "連勝 " + game.streak : "";
  $("quiz-score").textContent = game.score + " 分";
  const tag = $("quiz-subject");
  tag.textContent = q.subject + "・" + q.unit + "・" + diffLabel(q);
  tag.style.background = CAT_COLORS[q.subject];
  $("quiz-question").textContent = q.q;
  $("quiz-feedback").className = "feedback hidden";
  $("btn-next").classList.add("hidden");
  const box = $("quiz-options");
  box.innerHTML = "";
  const letters = ["A", "B", "C", "D"];
  game.currentOrder.forEach((opt, i) => {
    const btn = document.createElement("button");
    btn.className = "option";
    btn.textContent = letters[i] + ". " + opt.text;
    btn.addEventListener("click", () => answer(i));
    box.appendChild(btn);
  });
  const limit = questionTimeLimit();
  game.deadline = Date.now() + limit * 1000;
  const bar = $("timer-bar");
  bar.classList.remove("low");
  game.timer = setInterval(() => {
    const remain = (game.deadline - Date.now()) / 1000;
    bar.style.width = Math.max(0, Math.min(100, remain / limit * 100)) + "%";
    if (remain <= 5) bar.classList.add("low");
    if (remain <= 0) { clearInterval(game.timer); answer(-1); }
  }, 100);
}
function answer(picked) {
  if (game.locked) return;
  game.locked = true;
  clearInterval(game.timer);
  const q = game.pool[game.index];
  const correctIdx = game.currentOrder.findIndex((o) => o.correct);
  document.querySelectorAll("#quiz-options .option").forEach((btn, i) => {
    btn.disabled = true;
    if (i === correctIdx) btn.classList.add("correct");
    else if (i === picked) btn.classList.add("wrong");
  });
  game.answered++;
  game.bySubject[q.subject].total++;
  const isRight = picked === correctIdx;
  const fb = $("quiz-feedback");
  if (isRight) {
    game.correct++;
    game.bySubject[q.subject].right++;
    game.streak++;
    game.bestStreak = Math.max(game.bestStreak, game.streak);
    const remain = Math.max(0, (game.deadline - Date.now()) / 1000);
    const gained = 100 + Math.round(remain) * 5 + (game.streak - 1) * 20;
    game.score += gained;
    fb.className = "feedback good";
    fb.textContent = "答對了！+" + gained + " 分。" + q.explain;
  } else {
    game.streak = 0;
    game.wrong.push({ q, pickedText: picked >= 0 ? game.currentOrder[picked].text : "（逾時未答）" });
    addWrong({ type: "bank", subject: q.subject, unit: q.unit, q: q.q,
      options: q.options, answer: q.answer, explain: q.explain, ts: Date.now() });
    scheduleWrongReview({ subject: q.subject, unit: q.unit, q: q.q, options: q.options, answer: q.answer, explain: q.explain });
    fb.className = "feedback bad";
    fb.textContent = (picked < 0 ? "時間到！" : "答錯了。") +
      "正確答案：" + q.options[q.answer] + "。" + q.explain;
  }
  $("quiz-score").textContent = game.score + " 分";
  $("quiz-streak").textContent = game.streak >= 2 ? "連勝 " + game.streak : "";
  const gameOver =
    (selectedMode === "streak" && !isRight) ||
    (selectedMode === "timed" && Date.now() >= game.totalDeadline) ||
    game.index + 1 >= game.pool.length;
  const nextBtn = $("btn-next");
  nextBtn.textContent = gameOver ? "看結果" : "下一題";
  nextBtn.classList.remove("hidden");
  nextBtn.onclick = () => { game.index++; gameOver ? endGame() : nextQuestion(); };
}
function rankTitle() {
  const rate = game.answered ? game.correct / game.answered : 0;
  if (selectedMode === "streak") {
    if (game.correct >= 15) return "知識王";
    if (game.correct >= 10) return "學測戰士";
    if (game.correct >= 6) return "讀書高手";
    if (game.correct >= 3) return "潛力新星";
    return "繼續加油";
  }
  if (rate >= 0.9) return "知識王";
  if (rate >= 0.7) return "學測戰士";
  if (rate >= 0.5) return "讀書高手";
  if (rate >= 0.3) return "潛力新星";
  return "繼續加油";
}
function endGame() {
  clearInterval(game.timer);
  $("result-emoji").innerHTML = '<div class="logo-crown" style="margin:0 auto">' + crownSVG() + "</div>";
  $("result-title").textContent = rankTitle();
  $("result-score").textContent = game.score + " 分";
  const prevBest = Number(localStorage.getItem(bestKey()) || 0);
  const isRecord = game.score > prevBest;
  if (isRecord) localStorage.setItem(bestKey(), String(game.score));
  const addRow = (box, k, v) => {
    const div = document.createElement("div");
    div.className = "stat-row";
    div.innerHTML = "<span></span><strong></strong>";
    div.children[0].textContent = k;
    div.children[1].textContent = v;
    box.appendChild(div);
  };
  $("result-stats").innerHTML = "";
  addRow($("result-stats"), "答對題數", game.correct + " / " + game.answered);
  addRow($("result-stats"), "自動結算", scoreSummaryText(game.correct, game.answered, { year: 115, subject: selectedSubject }).replace("自動結算：", ""));
  addRow($("result-stats"), "最高連勝", game.bestStreak + " 連勝");
  addRow($("result-stats"), "科目", selectedSubject);
  addRow($("result-stats"), "模式", { classic: "經典 10 題", timed: "限時挑戰", streak: "連勝模式", sprint: "考前衝刺 20 題" }[selectedMode]);
  if (isRecord && game.score > 0) addRow($("result-stats"), "新紀錄", "打破自己的最高分！");
  $("result-subjects").innerHTML = "";
  SUBJECTS.forEach((s) => {
    const d = game.bySubject[s];
    if (d.total) addRow($("result-subjects"), s, d.right + " / " + d.total);
  });
  const review = $("result-review");
  review.innerHTML = "";
  $("result-review-wrap").classList.toggle("hidden", game.wrong.length === 0);
  game.wrong.forEach(({ q, pickedText }) => {
    const div = document.createElement("div");
    div.className = "review-item";
    const rq = document.createElement("div"); rq.className = "rq"; rq.textContent = "【" + q.subject + "】" + q.q;
    const rw = document.createElement("div"); rw.className = "rw"; rw.textContent = "你選：" + pickedText;
    const ra = document.createElement("div"); ra.className = "ra"; ra.textContent = "正解：" + q.options[q.answer];
    const re = document.createElement("div"); re.className = "re"; re.textContent = q.explain;
    div.append(rq, rw, ra, re);
    review.appendChild(div);
  });
  show("screen-result");
  refreshBest();
}

// ---------- 線上連線對戰（PeerJS WebRTC，房主權威） ----------
const PEER_PREFIX = "xuece-king-";
function onlineStatus(text) { $("online-status").textContent = text; }
function myOnlineName() {
  const name = $("online-name").value.trim().slice(0, 8) || "玩家";
  localStorage.setItem("xuece-king-online-name", name);
  return name;
}
function cleanupOnline() {
  if (!online) return;
  try { if (online.conn) online.conn.close(); } catch (e) {}
  try { if (online.peer) online.peer.destroy(); } catch (e) {}
  online = null;
}
function onlineDisconnected(msg) {
  cleanupOnline();
  if (duel) { duel.token++; clearDuelTimers(); }
  $("room-info").classList.add("hidden");
  show("screen-start");
  onlineStatus(msg || "對方已離線，對戰結束。可以重新建立或加入房間。");
}
function onlineAction(action, data) {
  if (!online) return;
  if (online.role === "host") online.host.handleAction(0, Object.assign({ action }, data || {}));
  else if (online.guest) online.guest.sendAction(action, data);
}
function beginOnlineDuel(role, myIndex) {
  if (duel) { duel.token++; clearDuelTimers(); }
  duel = { mode: "online", state: createDuelState(), used: new Set(), wheelRotation: 0,
    busy: false, timer: null, timeouts: [], token: Date.now(),
    currentQ: null, currentOrder: null };
  online.myIndex = myIndex; online.lastSpinId = 0;
  resetWheel();
  show("screen-duel");
  duelBanner(role === "host" ? "等朋友加入…" : "連線中…");
}
function renderOnlineState(snap) {
  if (!online || !duel || duel.mode !== "online") return;
  duel.state = { players: snap.players, turn: snap.turn, streak: snap.streak,
    phase: snap.phase, category: snap.category, crownCategory: snap.crownCategory,
    totalAnswers: snap.totalAnswers, winner: snap.winner, finished: snap.finished };
  const mine = snap.turn === online.myIndex;
  const turnName = snap.players[snap.turn].name;
  if (snap.phaseUI === "finished") { clearInterval(duel.timer); return duelResult(); }
  if (document.querySelector("#screen-duel-result:not(.hidden)")) show("screen-duel");
  renderDuelPlayers();
  $("duel-wheel-wrap").classList.toggle("hidden", !(snap.phaseUI === "spin" || snap.phaseUI === "wheel"));
  $("duel-crown-wrap").classList.toggle("hidden", snap.phaseUI !== "chooseCrown");
  $("duel-question-wrap").classList.toggle("hidden", !(snap.phaseUI === "question" || snap.phaseUI === "feedback"));
  if (snap.phaseUI === "spin") {
    clearInterval(duel.timer);
    duelBanner(mine ? "你的回合" + (snap.streak ? "（連對 " + snap.streak + "）" : "") + "，按轉盤！"
                    : "等 " + turnName + " 轉盤…");
    $("btn-spin").disabled = !mine;
    $("btn-spin").textContent = mine ? "轉盤！" : turnName + " 轉盤中…";
  } else if (snap.phaseUI === "wheel") {
    duelBanner(turnName + " 轉盤中…");
    $("btn-spin").disabled = true;
    $("btn-spin").textContent = "轉盤中…";
    if (snap.spinId !== online.lastSpinId) {
      online.lastSpinId = snap.spinId;
      rotateWheelTo(snap.wheelSegment);
    }
  } else if (snap.phaseUI === "chooseCrown") {
    duelBanner(mine ? "王冠挑戰！選一科來集皇冠" : turnName + " 王冠挑戰，選科目中…");
    const box = $("duel-crown-choices");
    box.innerHTML = "";
    CATEGORIES.filter((c) => !snap.players[snap.turn].crowns.includes(c)).forEach((cat) => {
      const btn = document.createElement("button");
      btn.className = "crown-choice";
      btn.style.background = CAT_COLORS[cat];
      btn.innerHTML = '<span class="cat-icon">' + catIconSVG(cat) + "</span><span>" + cat + "</span>";
      btn.disabled = !mine;
      btn.addEventListener("click", () => onlineAction("chooseCrown", { category: cat }));
      box.appendChild(btn);
    });
  } else if (snap.phaseUI === "question" || snap.phaseUI === "feedback") {
    const q = ONLINE_QUESTIONS[snap.question.id];
    if (online.lastQuestionId !== snap.question.id) {
      online.lastQuestionId = snap.question.id; markSeen(q);
    }
    const isCrown = snap.question.isCrown;
    duelBanner(isCrown ? turnName + " 的王冠挑戰：" + snap.question.category + "！"
                       : turnName + " 抽到【" + snap.question.category + "】" + (mine ? "" : "，等他作答…"));
    const tag = $("duel-subject");
    tag.textContent = (isCrown ? "王冠挑戰・" : "") + q.subject + "・" + q.unit + "・" + diffLabel(q);
    tag.style.background = CAT_COLORS[snap.question.category];
    $("duel-question").textContent = q.q;
    const box = $("duel-options");
    box.innerHTML = "";
    const letters = ["A", "B", "C", "D"];
    snap.question.order.forEach((optIdx, pos) => {
      const btn = document.createElement("button");
      btn.className = "option";
      btn.textContent = letters[pos] + ". " + q.options[optIdx];
      btn.disabled = !mine || snap.phaseUI === "feedback";
      if (snap.feedback) {
        if (pos === snap.feedback.correctPos) btn.classList.add("correct");
        else if (pos === snap.feedback.picked) btn.classList.add("wrong");
      }
      btn.addEventListener("click", () => onlineAction("answer", { picked: pos }));
      box.appendChild(btn);
    });
    const fb = $("duel-feedback");
    if (snap.feedback) {
      const f = snap.feedback;
      const who = snap.players[f.player].name;
      fb.className = "feedback " + (f.correct ? "good" : "bad");
      fb.textContent = (f.picked < 0 ? "時間到！" : f.correct ? who + " 答對了！" : who + " 答錯了。") +
        (f.correct ? "" : "正確答案：" + q.options[q.answer] + "。") + q.explain +
        (f.crownWon ? " 集到【" + f.crownWon + "】皇冠！" : "");
      if (f.crownWon && f.player === online.myIndex) confetti();
      clearInterval(duel.timer);
    } else {
      fb.className = "feedback hidden";
      const bar = $("duel-timer-bar");
      clearInterval(duel.timer);
      const tick = () => {
        const remain = (snap.question.deadline - Date.now()) / 1000;
        bar.style.width = Math.max(0, Math.min(100, remain / 20 * 100)) + "%";
        bar.classList.toggle("low", remain <= 5);
        if (remain <= 0) clearInterval(duel.timer);
      };
      tick();
      duel.timer = setInterval(tick, 100);
    }
  }
}
let peerLoadPromise = null;
function loadPeer() {
  if (typeof Peer !== "undefined") return Promise.resolve();
  if (peerLoadPromise) return peerLoadPromise;
  onlineStatus("載入連線元件中…慢速網路可能要等幾秒，請稍候。");
  peerLoadPromise = new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    const timer = setTimeout(() => { peerLoadPromise = null; sc.remove(); reject(new Error("timeout")); }, 30000);
    sc.src = "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js";
    sc.onload = () => { clearTimeout(timer); resolve(); };
    sc.onerror = () => { clearTimeout(timer); peerLoadPromise = null; reject(new Error("load")); };
    document.head.appendChild(sc);
  });
  return peerLoadPromise;
}
async function createRoom() {
  try { onlineStatus("載入題庫中…"); await loadAllSubjects(); await loadPeer(); } catch (e) {
    onlineStatus("連線元件載入失敗（網路太慢或中斷），請檢查網路後再按一次建立房間。");
    return;
  }
  cleanupOnline();
  const name = myOnlineName();
  let attempts = 0;
  const tryCreate = () => {
    const code = makeRoomCode(Math.random);
    const peer = new Peer(PEER_PREFIX + code.toLowerCase());
    online = { role: "host", peer, conn: null, host: null, guest: null, code, myIndex: 0, lastSpinId: 0 };
    onlineStatus("建立房間中…");
    peer.on("open", () => {
      $("room-code").textContent = code;
      $("room-info").classList.remove("hidden");
      onlineStatus("房間開好了！把房號或邀請連結給朋友，等他加入。");
    });
    peer.on("connection", (conn) => {
      if (online.conn) { conn.close(); return; } // 一房只收一位客人
      online.conn = conn;
      online.host = createOnlineHost({
        hostName: name, questions: ONLINE_QUESTIONS, dealer: getDealer(),
        send: (msg) => { if (conn.open) conn.send(msg); },
        onState: renderOnlineState
      });
      conn.on("open", () => beginOnlineDuel("host", 0));
      conn.on("data", (msg) => {
        if (msg && msg.type === "hello") online.host.start(String(msg.name || "客人").slice(0, 8));
        else if (msg && msg.type === "action") online.host.handleAction(1, msg);
      });
      conn.on("close", () => onlineDisconnected("朋友已離線，對戰結束。可以重新建立或加入房間。"));
      conn.on("error", () => onlineDisconnected("連線中斷，對戰結束。可以重新建立或加入房間。"));
    });
    peer.on("error", (err) => {
      if (err && err.type === "unavailable-id" && attempts < 5) { attempts++; tryCreate(); }
      else onlineStatus("建立房間失敗（" + (err && err.type ? err.type : "網路錯誤") + "），請檢查網路再試一次。");
    });
  };
  tryCreate();
}
async function joinRoom() {
  const code = $("join-code").value.trim().toUpperCase();
  if (code.length !== 6) { onlineStatus("房號是 6 碼，請確認後再加入。"); return; }
  try { onlineStatus("載入題庫中…"); await loadAllSubjects(); await loadPeer(); } catch (e) {
    onlineStatus("題庫或連線元件載入失敗（網路太慢或中斷），請檢查網路後再按一次加入房間。");
    return;
  }
  cleanupOnline();
  const name = myOnlineName();
  const peer = new Peer();
  online = { role: "guest", peer, conn: null, host: null, guest: null, code, myIndex: 1, lastSpinId: 0 };
  onlineStatus("加入房間 " + code + " 中…");
  peer.on("open", () => {
    const conn = peer.connect(PEER_PREFIX + code.toLowerCase(), { reliable: true });
    online.conn = conn;
    online.guest = createGuestSession({
      send: (msg) => { if (conn.open) conn.send(msg); },
      onState: renderOnlineState
    });
    conn.on("open", () => {
      beginOnlineDuel("guest", 1);
      conn.send({ type: "hello", name });
    });
    conn.on("data", (msg) => online.guest.receive(msg));
    conn.on("close", () => onlineDisconnected("房主已離線，對戰結束。可以重新建立或加入房間。"));
    conn.on("error", () => onlineDisconnected("連線中斷，對戰結束。可以重新建立或加入房間。"));
  });
  peer.on("error", (err) => {
    if (err && err.type === "peer-unavailable") onlineStatus("找不到這個房間，請確認房號，或請朋友重新建立房間。");
    else onlineStatus("連線失敗（" + (err && err.type ? err.type : "網路錯誤") + "），請檢查網路再試一次。");
  });
}

// ---------- 歷屆逐題練習（清單懶載入，逐題資料 past-*.js 保留） ----------
let pastLoaded = false;
function loadPastpapers() {
  if (pastLoaded) return Promise.resolve();
  const base = "pastpapers.js?v=" + (window.BANK_VERSION || "1");
  return loadWithRetry((attempt) =>
    loadScriptOnce(attempt === 0 ? base : base + "&r=" + attempt + "-" + Date.now(), 60000),
    { retries: 3 }).then(() => { pastLoaded = true; });
}
let pastFilter = null; // "chinese"=只列歷屆國文（從國文專區進來）；null=五科全列
let pastReturn = "screen-start";
async function openPast(filter) {
  pastFilter = filter === "chinese" ? "chinese" : null;
  pastReturn = pastFilter ? "screen-gz" : "screen-start";
  show("screen-past");
  $("past-title").textContent = pastFilter ? "歷屆國文逐題（108–115）" : "歷屆逐題練習";
  $("btn-past-home").textContent = pastFilter ? "回國文專區" : "回主畫面";
  const box = $("past-list");
  box.innerHTML = "<p class=\"rules\">載入歷屆清單中…</p>";
  try { await loadPastpapers(); } catch (e) {
    box.innerHTML = "<p class=\"rules\">歷屆清單載入失敗（已自動重試 3 次）。</p>";
    const rb = document.createElement("button");
    rb.className = "big-btn secondary"; rb.textContent = "重新載入";
    rb.addEventListener("click", () => { pastLoaded = false; box.innerHTML = ""; openPast(pastFilter); });
    box.appendChild(rb); return;
  }
  box.innerHTML = "";
  const years = [...new Set(PASTPAPERS.map((x) => x.year))].sort((a, b) => b - a);
  years.forEach((year) => {
    const h = document.createElement("h2");
    h.textContent = year + " 學年度學測" + (year >= 111 ? "（新制，跟你考的一樣）" : "（舊制，題型範圍不同，練基本功）");
    box.appendChild(h);
    PASTPAPERS.filter((x) => x.year === year && PAST_SLUGS[x.subject] && (!pastFilter || PAST_SLUGS[x.subject] === pastFilter)).forEach((x) => {
      const row = document.createElement("div"); row.className = "past-row";
      const name = document.createElement("span"); name.textContent = x.subject; row.appendChild(name);
      const practice = document.createElement("button");
      practice.className = "past-link";
      const cnt = window.PAST_COUNTS && window.PAST_COUNTS[PAST_SLUGS[x.subject] + "-" + x.year];
      practice.textContent = "逐題練習" + (cnt ? "（" + cnt + " 題）" : "");
      practice.addEventListener("click", () => startPastQuiz(x));
      row.append(practice);
      box.appendChild(row);
    });
  });
}
const DRILL_MAP = { "國綜": "國文", "國文（選擇題）": "國文", "國寫": "國文", "英文": "英文",
  "數學A": "數學", "數學（舊制）": "數學", "社會": "社會", "自然": "自然" };
function startDrill(paperSubject) {
  selectedSubject = DRILL_MAP[paperSubject] || "全部";
  selectedMode = "sprint";
  document.querySelectorAll("#subject-chips .chip").forEach((b) =>
    b.classList.toggle("selected", b.dataset.subject === selectedSubject));
  document.querySelectorAll("#mode-list .mode").forEach((b) =>
    b.classList.toggle("selected", b.dataset.mode === "sprint"));
  startGame();
}

// ---------- 歷屆練習：真題逐題作答（選項/官方答案整合進系統） ----------
const PAST_SLUGS = { "國綜": "chinese", "國文（選擇題）": "chinese", "英文": "english",
  "數學A": "math", "數學（舊制）": "math", "社會": "social", "自然": "science" };
const PASTQ = {}; const PASTQ_LOADING = {};
function loadPastQuizData(slug, year) {
  const key = slug + "-" + year;
  if (PASTQ[key]) return Promise.resolve(PASTQ[key]);
  if (PASTQ_LOADING[key]) return PASTQ_LOADING[key];
  const base = "past-" + key + ".js?v=" + (window.BANK_VERSION || "1");
  PASTQ_LOADING[key] = loadWithRetry((attempt) =>
    loadScriptOnce(attempt === 0 ? base : base + "&r=" + attempt + "-" + Date.now(), 60000)
      .then(() => { if (!window.PASTQ || !window.PASTQ[key]) throw new Error("empty"); }),
    { retries: 3 })
    .then(() => { PASTQ[key] = window.PASTQ[key]; delete PASTQ_LOADING[key]; return PASTQ[key]; })
    .catch((err) => { delete PASTQ_LOADING[key]; throw err; });
  return PASTQ_LOADING[key];
}
function loadPastSeen() {
  try { return JSON.parse(localStorage.getItem("xuece-king-past-seen") || "{}"); } catch (e) { return {}; }
}
let pastQuiz = null;
async function startPastQuiz(entry) {
  const slug = PAST_SLUGS[entry.subject];
  if (!slug) return; // 無逐題資料的科目不列入清單
  show("screen-pastquiz");
  $("pq-source").textContent = entry.year + " 學測・" + entry.subject + "・歷屆練習";
  $("pq-question").textContent = "載入歷屆題目中…慢速網路請稍候";
  $("pq-options").innerHTML = ""; $("pq-feedback").classList.add("hidden");
  $("pq-next").classList.add("hidden"); $("pq-submit").classList.add("hidden");
  $("pq-passage").classList.add("hidden"); $("pq-figure").classList.add("hidden");
  $("pq-fill").classList.add("hidden");
  let items;
  try { items = await loadPastQuizData(slug, entry.year); }
  catch (e) {
    $("pq-question").textContent = "歷屆題目載入失敗（已自動重試 3 次）。";
    const rb = $("pq-submit");
    rb.textContent = "重新載入"; rb.classList.remove("hidden");
    rb.onclick = () => startPastQuiz(entry);
    return;
  }
  const seen = loadPastSeen();
  const unseen = shuffle(items.filter((q) => !seen[q.id]));
  const rest = shuffle(items.filter((q) => seen[q.id]));
  pastQuiz = { entry, queue: unseen.concat(rest), index: 0, right: 0, graded: 0,
    selected: new Set(), locked: false, total: items.length, unseenCount: unseen.length };
  nextPastQuestion();
}
function pastSourceLabel(q) {
  return q.year + " 學測・" + q.paperSubject + "・第 " + q.no + " 題・" +
    ({ single: "單選", multi: "多選", fill: "選填", open: "非選擇" }[q.type] || q.type) +
    "（出處：大考中心）";
}
function nextPastQuestion() {
  const pq = pastQuiz;
  if (!pq || pq.index >= pq.queue.length) {
    $("pq-question").textContent = "這一卷練完了！" + scoreSummaryText(pq.right, pq.graded, { year: pq.entry.year, subject: pq.entry.subject }) +
      "（非選擇題不計分）。回歷屆逐題練習選下一卷，或重進這一卷會先出沒練過的。";
    $("pq-options").innerHTML = ""; $("pq-passage").classList.add("hidden");
    $("pq-figure").classList.add("hidden"); $("pq-fill").classList.add("hidden");
    $("pq-submit").classList.add("hidden"); $("pq-next").classList.add("hidden");
    $("pq-feedback").classList.add("hidden");
    $("pq-progress").textContent = "完成";
    return;
  }
  const q = pq.queue[pq.index];
  pq.selected = new Set(); pq.locked = false;
  $("pq-progress").textContent = "第 " + (pq.index + 1) + " / " + pq.queue.length + " 題";
  $("pq-score").textContent = "答對 " + pq.right + " / " + pq.graded;
  $("pq-source").textContent = pastSourceLabel(q);
  const pass = $("pq-passage");
  if (q.passage) { pass.textContent = q.passage; pass.classList.remove("hidden"); }
  else pass.classList.add("hidden");
  $("pq-question").textContent = q.stem;
  const fig = $("pq-figure");
  if (q.figure) {
    fig.className = "feedback";
    fig.innerHTML = "這題有圖表，文字版可能不完整。";
    if (pq.entry.paper) {
      const a = document.createElement("a");
      a.href = pq.entry.paper + (q.page ? "#page=" + q.page : "");
      a.target = "_blank"; a.rel = "noopener";
      a.textContent = "點我看官方試題原圖（第 " + (q.page || "?") + " 頁）";
      fig.appendChild(a);
    }
    fig.classList.remove("hidden");
  } else fig.classList.add("hidden");
  $("pq-feedback").classList.add("hidden");
  $("pq-next").classList.add("hidden");
  const box = $("pq-options"); box.innerHTML = "";
  $("pq-fill").classList.add("hidden");
  const submit = $("pq-submit");
  submit.classList.add("hidden"); submit.onclick = null;
  if (q.type === "single" || q.type === "multi") {
    const letters = "ABCDEFGHIJ";
    q.options.forEach((text, i) => {
      const b = document.createElement("button");
      b.className = "option"; b.textContent = "(" + letters[i] + ") " + text;
      b.addEventListener("click", () => {
        if (pq.locked) return;
        if (q.type === "single") { pq.selected = new Set([i]); gradePastQuestion(); }
        else {
          pq.selected.has(i) ? pq.selected.delete(i) : pq.selected.add(i);
          b.classList.toggle("selected", pq.selected.has(i));
        }
      });
      box.appendChild(b);
    });
    if (q.type === "multi") {
      submit.textContent = "送出答案（多選，選完再按）";
      submit.classList.remove("hidden");
      submit.onclick = () => { if (!pq.locked && pq.selected.size) gradePastQuestion(); };
    }
  } else if (q.type === "fill") {
    $("pq-fill").classList.remove("hidden");
    $("pq-fill-input").value = "";
    submit.textContent = "送出答案";
    submit.classList.remove("hidden");
    submit.onclick = () => { if (!pq.locked) gradePastQuestion(); };
  } else { // open
    submit.textContent = "看官方參考答案／評分要點";
    submit.classList.remove("hidden");
    submit.onclick = () => { if (!pq.locked) gradePastQuestion(); };
  }
  window.scrollTo(0, 0);
}
function normalizeFill(v) {
  return String(v || "").replace(/[\s,，]/g, "")
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/．/g, ".").replace(/－/g, "-").replace(/／/g, "/").toLowerCase();
}
function gradePastQuestion() {
  const pq = pastQuiz; const q = pq.queue[pq.index];
  pq.locked = true;
  const seen = loadPastSeen(); seen[q.id] = 1;
  localStorage.setItem("xuece-king-past-seen", JSON.stringify(seen));
  const fb = $("pq-feedback");
  let correct = null;
  if (q.type === "single" || q.type === "multi") {
    const picked = [...pq.selected].sort((a, b) => a - b);
    const ans = (q.answer || []).slice().sort((a, b) => a - b);
    correct = ans.length ? JSON.stringify(picked) === JSON.stringify(ans) : null; // 官方無答案題不計分
    [...$("pq-options").children].forEach((b, i) => {
      b.disabled = true;
      if (ans.includes(i)) b.classList.add("correct");
      else if (pq.selected.has(i)) b.classList.add("wrong");
    });
  } else if (q.type === "fill") {
    correct = q.answerText ? normalizeFill($("pq-fill-input").value) === normalizeFill(q.answerText) : null;
  }
  if (correct !== null) { pq.graded++; if (correct) pq.right++; }
  if (correct === false) {
    addWrong({ type: "past", id: q.id, year: q.year, subject: q.paperSubject, no: q.no,
      q: q.stem.slice(0, 200), answerText: q.answerText, explain: q.explain || "", ts: Date.now() });
    if (q.type === "single" || q.type === "multi")
      scheduleWrongReview({ subject: q.subject || "國文", unit: "歷屆" + q.year, q: q.stem,
        options: q.options, answer: q.type === "multi" ? (q.answer || []) : (q.answer || [])[0], explain: q.explain || "" });
  }
  fb.className = "feedback " + (correct === null ? "" : correct ? "good" : "bad");
  fb.textContent = (correct === null ? (q.type === "open" || q.type === "fill" ? "非選擇／填空題不計分，自己對照官方要點。" : "這題官方公告無答案，所有考生均給分，不計分。")
    : correct ? "答對了！" : "答錯了，已收進錯題本。") +
    " 官方答案：" + (q.answerText || "（見官方評分原則）") +
    (q.explain ? " 講解：" + q.explain : "") +
    " 出處：大考中心 " + q.year + " 學測" + q.paperSubject + "第 " + q.no + " 題。";
  fb.classList.remove("hidden");
  $("pq-submit").classList.add("hidden");
  $("pq-score").textContent = "答對 " + pq.right + " / " + pq.graded;
  const next = $("pq-next");
  next.textContent = pq.index + 1 >= pq.queue.length ? "看結果" : "下一題";
  next.classList.remove("hidden");
  next.onclick = () => { pq.index++; nextPastQuestion(); };
}

// 答題專注模式：進入測驗隱藏上方說明/連結/分類區，只留題目；結束或返回恢復
function setQuizFocus(headerIds, on) {
  headerIds.forEach((id) => { const el = $(id); if (el) el.classList.toggle("hidden", !!on); });
}
// ---------- 國文專區（原創題，懶載入 gz-chinese.js） ----------
const GZ_CATS = ["全部", "形音義", "成語", "文言詞義", "古文15", "國學常識", "諸子百家", "修辭文法", "文學流派", "現代文學", "韻文詩詞", "應用文", "閱讀推論"];
let gzCat = "全部", gzLoaded = false, gzQuiz = null;
function loadGzData() {
  if (gzLoaded && window.GZBANK) return Promise.resolve();
  const base = "gz-chinese.js?v=" + (window.BANK_VERSION || "1");
  return loadWithRetry((attempt) =>
    loadScriptOnce(attempt === 0 ? base : base + "&r=" + attempt + "-" + Date.now(), 60000)
      .then(() => { if (!window.GZBANK || !window.GZBANK.length) throw new Error("empty"); }),
    { retries: 3 }).then(() => { gzLoaded = true; });
}
function loadGzSeen() {
  try { return JSON.parse(localStorage.getItem("xuece-king-gz-seen") || "{}"); } catch (e) { return {}; }
}
function gzPool() {
  return (window.GZBANK || []).filter((q) => gzCat === "全部" || q.cat === gzCat);
}
function refreshGzProgress() {
  const el = $("gz-progress"); if (!el || !window.GZBANK) return;
  const seen = loadGzSeen();
  const pool = gzPool();
  const done = pool.filter((q) => seen[q.id]).length;
  el.textContent = "「" + gzCat + "」共 " + pool.length + " 題，已練 " + done + " 題。練過的不重複出，整類練完才重新洗牌。";
}
async function openGz() {
  show("screen-gz");
  setQuizFocus(["gz-header", "gz-writing-wrap"], false);
  $("gz-quiz").classList.add("hidden");
  const chips = $("gz-chips");
  if (!chips.children.length) {
    GZ_CATS.forEach((c) => {
      const b = document.createElement("button");
      b.className = "chip" + (c === gzCat ? " selected" : ""); b.textContent = c;
      b.addEventListener("click", () => {
        gzCat = c;
        [...chips.children].forEach((x) => x.classList.toggle("selected", x.textContent === c));
        refreshGzProgress();
      });
      chips.appendChild(b);
    });
  }
  const btn = $("btn-gz-start");
  try { btn.textContent = "載入國文專區題庫中…"; await loadGzData(); }
  catch (e) { btn.textContent = "題庫載入失敗，點我重新載入"; return; }
  btn.textContent = "開始練習（" + window.GZBANK.length + " 題題庫）";
  refreshGzProgress();
  const wbox = $("gz-writing");
  if (!wbox.children.length && window.GZWRITING) {
    window.GZWRITING.forEach((w) => {
      const div = document.createElement("div"); div.className = "review-item";
      const rq = document.createElement("div"); rq.className = "rq";
      rq.textContent = "【" + w.kind + "】" + w.prompt;
      const re = document.createElement("div"); re.className = "re";
      re.textContent = "寫作指引：" + w.guide;
      div.append(rq, re); wbox.appendChild(div);
    });
  }
}
function startGzQuiz() {
  if (!window.GZBANK) { openGz(); return; }
  const seen = loadGzSeen();
  const pool = gzPool();
  const unseen = shuffle(pool.filter((q) => !seen[q.id]));
  const rest = shuffle(pool.filter((q) => seen[q.id]));
  gzQuiz = { queue: interleaveQueue(unseen, (q) => q.cat).concat(rest), index: 0, right: 0, graded: 0, locked: false, infinite: false };
  setQuizFocus(["gz-header", "gz-writing-wrap"], true);
  $("gz-quiz").classList.remove("hidden");
  nextGzQuestion();
}
function loadGzInfiniteRecent() {
  // 已刷 key 全量保存不截斷：跨場次也不重複，直到 7 萬多題池真的刷完
  try { const v = JSON.parse(localStorage.getItem("xuece-king-gz-infinite-recent") || "[]"); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function saveGzInfiniteRecent(list) {
  try { localStorage.setItem("xuece-king-gz-infinite-recent", JSON.stringify(list)); } catch (e) {}
}
async function startGzInfinite() {
  if (!window.GZLEX) { await openGz(); }
  if (!window.GZLEX) return;
  const recent = loadGzInfiniteRecent();
  gzQuiz = { queue: [], index: 0, right: 0, graded: 0, locked: false, infinite: true,
    recent, recentSet: new Set(recent), poolSize: infinitePoolSize(window.GZLEX, window.GZBANK || []) };
  setQuizFocus(["gz-header", "gz-writing-wrap"], true);
  $("gz-quiz").classList.remove("hidden");
  nextGzQuestion();
}
function nextGzQuestion() {
  const gz = gzQuiz;
  if (gz && gz.infinite && gz.index >= gz.queue.length) {
    const q = generateInfiniteQuestion(window.GZLEX, gz.recentSet, Math.random, window.GZBANK || []);
    if (!q) { // 題池真的耗盡：明說，讓使用者自己按重置，不偷偷重出
      $("gz-count").textContent = "無限刷題・題池已刷完";
      $("gz-cat").textContent = "國文專區・無限刷題";
      $("gz-question").textContent = "恭喜， " + gz.poolSize + " 題不重複題池全部刷完了！按下方按鈕重置題池，才會重新開始出題。";
      $("gz-options").innerHTML = ""; $("gz-feedback").classList.add("hidden");
      const next = $("gz-next");
      next.textContent = "重置無限題池，重新開始";
      next.classList.remove("hidden");
      next.onclick = () => {
        gz.recent = []; gz.recentSet = new Set(); gz.queue = []; gz.index = 0; gz.right = 0; gz.graded = 0;
        saveGzInfiniteRecent([]);
        nextGzQuestion();
      };
      return;
    }
    gz.queue.push(q); gz.recent.push(q.key); gz.recentSet.add(q.key);
    saveGzInfiniteRecent(gz.recent);
  }
  if (!gz || gz.index >= gz.queue.length) {
    $("gz-question").textContent = "這一類練完了！" + scoreSummaryText(gz.right, gz.graded, { year: 115, subject: "國文" }) + "。換個分類繼續，或回主畫面。";
    $("gz-options").innerHTML = ""; $("gz-feedback").classList.add("hidden");
    $("gz-next").classList.add("hidden"); $("gz-count").textContent = "完成";
    setQuizFocus(["gz-header", "gz-writing-wrap"], false);
    refreshGzProgress(); return;
  }
  const q = gz.queue[gz.index]; gz.locked = false;
  $("gz-count").textContent = gz.infinite
    ? "無限刷題・本場第 " + (gz.index + 1) + " 題｜已刷 " + gz.recentSet.size + " / " + gz.poolSize + " 題不重複（不限時間）"
    : "第 " + (gz.index + 1) + " / " + gz.queue.length + " 題";
  $("gz-score").textContent = "答對 " + gz.right + " / " + gz.graded;
  $("gz-cat").textContent = "國文專區・" + q.cat;
  $("gz-question").textContent = q.q;
  $("gz-feedback").classList.add("hidden"); $("gz-next").classList.add("hidden");
  const box = $("gz-options"); box.innerHTML = "";
  const order = shuffle(q.options.map((text, i) => ({ text, i })));
  order.forEach(({ text, i }) => {
    const b = document.createElement("button");
    b.className = "option"; b.textContent = text; b.dataset.idx = i;
    b.addEventListener("click", () => gradeGzQuestion(i));
    box.appendChild(b);
  });
  window.scrollTo(0, 0);
}
function gradeGzQuestion(picked) {
  const gz = gzQuiz; if (!gz || gz.locked) return;
  gz.locked = true;
  const q = gz.queue[gz.index];
  const correct = picked === q.answer;
  gz.graded++; if (correct) gz.right++;
  const seen = loadGzSeen(); seen[q.id] = 1;
  localStorage.setItem("xuece-king-gz-seen", JSON.stringify(seen));
  [...$("gz-options").children].forEach((b) => {
    b.disabled = true;
    if (Number(b.dataset.idx) === q.answer) b.classList.add("correct");
    else if (Number(b.dataset.idx) === picked) b.classList.add("wrong");
  });
  if (!correct) {
    addWrong({ type: "bank", subject: "國文專區", unit: q.cat, q: q.q,
      options: q.options, answer: q.answer, explain: q.explain, ts: Date.now() });
    scheduleWrongReview({ subject: "國文", unit: q.cat, q: q.q, options: q.options, answer: q.answer, explain: q.explain });
  }
  const fb = $("gz-feedback");
  fb.className = "feedback " + (correct ? "good" : "bad");
  fb.textContent = (correct ? "答對了！" : "答錯了，已收進錯題本。") + "\n" + (q.explain || "");
  fb.classList.remove("hidden");
  $("gz-score").textContent = "答對 " + gz.right + " / " + gz.graded;
  const next = $("gz-next");
  next.textContent = !gz.infinite && gz.index + 1 >= gz.queue.length ? "看結果" : "下一題";
  next.classList.remove("hidden");
  next.onclick = () => { gz.index++; nextGzQuestion(); };
  refreshGzProgress();
}



// ---------- 分析猜題專區（大字短句，點主題直接練） ----------
let guessLoaded = false, guessQuiz = null;
function loadGuessData() {
  if (guessLoaded && window.GUESS) return Promise.resolve();
  const base = "guess-chinese.js?v=" + (window.BANK_VERSION || "1");
  return loadWithRetry((attempt) =>
    loadScriptOnce(attempt === 0 ? base : base + "&r=" + attempt + "-" + Date.now(), 60000)
      .then(() => { if (!window.GUESS || !window.GUESS.topics) throw new Error("empty"); }),
    { retries: 3 }).then(() => { guessLoaded = true; });
}
async function openGuess() {
  show("screen-guess");
  $("guess-header").classList.remove("hidden");
  $("guess-quiz").classList.add("hidden");
  const list = $("guess-list");
  if (!list.children.length) {
    list.innerHTML = '<p class="guess-sub">載入中…</p>';
    try { await loadGuessData(); } catch (e) { list.innerHTML = '<p class="guess-sub">載入失敗。點回國文專區再進來。</p>'; return; }
    list.innerHTML = "";
    window.GUESS.topics.forEach((t) => {
      const b = document.createElement("button");
      b.className = "guess-card";
      const r = document.createElement("div"); r.className = "g-rank";
      r.textContent = "第 " + t.rank + " 名・信心" + t.conf + "・" + t.questions.length + " 題";
      const ti = document.createElement("div"); ti.className = "g-title"; ti.textContent = t.title;
      const re = document.createElement("div"); re.className = "g-reason"; re.textContent = t.reason;
      const pr = document.createElement("div"); pr.className = "g-practice"; pr.textContent = "練法：" + t.practice;
      b.append(r, ti, re, pr);
      b.addEventListener("click", () => startGuessTopic(t));
      list.appendChild(b);
    });
    const mb = $("guess-method-body");
    mb.textContent = "";
    const p1 = document.createElement("p"); p1.textContent = window.GUESS.method;
    const p2 = document.createElement("p"); p2.textContent = window.GUESS.webNote;
    mb.append(p1, p2);
    window.GUESS.sources.forEach(([name, url]) => {
      const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener";
      a.textContent = name; const br = document.createElement("br"); mb.append(a, br);
    });
  }
}
function startGuessTopic(topic) {
  guessQuiz = { topic, queue: shuffle(topic.questions.slice()), index: 0, right: 0, graded: 0, locked: false };
  $("guess-header").classList.add("hidden");
  $("guess-quiz").classList.remove("hidden");
  nextGuessQuestion();
}
function nextGuessQuestion() {
  const g = guessQuiz;
  if (!g || g.index >= g.queue.length) {
    $("guess-count").textContent = "完成";
    $("guess-question").textContent = "練完了。答對 " + g.right + " / " + g.graded + " 題。";
    $("guess-options").innerHTML = ""; $("guess-feedback").classList.add("hidden");
    const next = $("guess-next"); next.textContent = "回猜題清單"; next.classList.remove("hidden");
    next.onclick = openGuess; return;
  }
  const q = g.queue[g.index]; g.locked = false;
  $("guess-count").textContent = "第 " + (g.index + 1) + " / " + g.queue.length + " 題";
  $("guess-score").textContent = "答對 " + g.right + " / " + g.graded;
  $("guess-cat").textContent = "猜題・" + g.topic.title;
  $("guess-question").textContent = q.q;
  $("guess-feedback").classList.add("hidden"); $("guess-next").classList.add("hidden");
  const box = $("guess-options"); box.innerHTML = "";
  shuffle(q.options.map((text, i) => ({ text, i }))).forEach(({ text, i }) => {
    const b = document.createElement("button");
    b.className = "option"; b.textContent = text; b.dataset.idx = i;
    b.addEventListener("click", () => gradeGuessQuestion(i));
    box.appendChild(b);
  });
  window.scrollTo(0, 0);
}
function gradeGuessQuestion(picked) {
  const g = guessQuiz; if (!g || g.locked) return;
  g.locked = true;
  const q = g.queue[g.index];
  const correct = picked === q.answer;
  g.graded++; if (correct) g.right++;
  [...$("guess-options").children].forEach((b) => {
    b.disabled = true;
    if (Number(b.dataset.idx) === q.answer) b.classList.add("correct");
    else if (Number(b.dataset.idx) === picked) b.classList.add("wrong");
  });
  if (!correct) {
    addWrong({ type: "bank", subject: "分析猜題", unit: g.topic.title, q: q.q,
      options: q.options, answer: q.answer, explain: q.explain, ts: Date.now() });
    scheduleWrongReview({ subject: "國文", unit: g.topic.title, q: q.q, options: q.options, answer: q.answer, explain: q.explain });
  }
  const fb = $("guess-feedback");
  fb.className = "feedback " + (correct ? "good" : "bad");
  fb.textContent = (correct ? "對。" : "錯。已進錯題本。") + "正解：" + q.options[q.answer] + "。" + q.explain;
  fb.classList.remove("hidden");
  $("guess-score").textContent = "答對 " + g.right + " / " + g.graded;
  const next = $("guess-next");
  next.textContent = g.index + 1 >= g.queue.length ? "看結果" : "下一題";
  next.classList.remove("hidden");
  next.onclick = () => { g.index++; nextGuessQuestion(); };
}

// ---------- 特工任務（任務式練法，不限時間） ----------
let agentSubject = "數學", agentMission = null;
function loadAgentReviews() {
  try { return JSON.parse(localStorage.getItem("xuece-king-agent-review") || "[]"); } catch (e) { return []; }
}
function saveAgentReviews(list) { localStorage.setItem("xuece-king-agent-review", JSON.stringify(list)); refreshAgentDue(); }
// 全模式錯題都排間隔複習（單人/專區/歷屆答錯也進排程，不只特工任務）
function scheduleWrongReview(record) {
  if (!record || !record.q || !Array.isArray(record.options) || !record.options.length) return;
  const scheduled = agentReviewSchedule([{ ...record, correct: false, confidence: record.confidence || "sure" }], Date.now());
  const kept = loadAgentReviews().filter((x) => x.q !== record.q);
  saveAgentReviews(kept.concat(scheduled));
}
// 費曼輸出：用一句話講給自己聽，存在這支手機，不上傳
function saveFeynmanNote(q, text) {
  try {
    const notes = JSON.parse(localStorage.getItem("xuece-king-feynman") || "{}");
    notes[q] = { text, ts: Date.now() };
    localStorage.setItem("xuece-king-feynman", JSON.stringify(notes));
  } catch (e) {}
}
function weakUnitCounts() {
  const counts = {};
  for (const e of loadWrongBook()) if (e.unit) {
    const k = (e.subject || "") + "/" + e.unit;
    counts[k] = (counts[k] || 0) + 1;
  }
  return counts;
}
function refreshAgentDue() {
  const el = $("agent-due"); if (!el) return;
  const due = agentDueReviews(loadAgentReviews(), Date.now());
  const text = due.length ? "有 " + due.length + " 題間隔複習到期，點「特工任務」先清掉。" : "目前沒有到期的間隔複習。";
  el.textContent = text;
  const learn = $("learn-due"); if (learn) learn.textContent = text;
}
function weakestUnitFor(subject) {
  const counts = {};
  for (const e of loadWrongBook()) if (e.subject === subject && e.unit) counts[e.unit] = (counts[e.unit] || 0) + 1;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : null;
}
async function openAgent() {
  show("screen-agent"); refreshAgentDue();
  setQuizFocus(["agent-header"], false);
  $("agent-quiz").classList.add("hidden"); $("agent-result").classList.add("hidden");
  const chips = $("agent-chips");
  if (!chips.children.length) SUBJECTS.forEach((s) => {
    const b = document.createElement("button");
    b.className = "chip" + (s === agentSubject ? " selected" : ""); b.textContent = s;
    b.addEventListener("click", () => { agentSubject = s;
      [...chips.children].forEach((x) => x.classList.toggle("selected", x.textContent === s)); updateAgentBrief(); });
    chips.appendChild(b);
  });
  updateAgentBrief();
}
function updateAgentBrief() {
  const weak = weakestUnitFor(agentSubject);
  $("agent-brief").textContent = "任務簡報：" + agentSubject + " 10 題，不限時間。重點：" +
    (weak ? "你的弱點單元「" + weak + "」優先出題" : "高頻基礎優先，先蒐集情報找出弱點") +
    "。每題先選答案、標信心（確定／猜的），再看講解；錯題與猜對題會排間隔複習。";
}
async function startAgentMission(reviewOnly) {
  const due = agentDueReviews(loadAgentReviews(), Date.now());
  let queue;
  if (reviewOnly && due.length) {
    queue = interleaveQueue(due.slice(0, 10), (x) => (x.subject || "") + "/" + (x.unit || ""))
      .map((x) => ({ subject: x.subject, unit: x.unit, q: x.q, options: x.options, answer: x.answer, explain: x.explain, streak: x.streak || 0, isReview: true }));
  } else {
    $("agent-brief").textContent = "載入" + agentSubject + "題庫中…";
    let bank;
    try { bank = await loadSubject(agentSubject); }
    catch (e) { $("agent-brief").textContent = "題庫載入失敗，點開始重新載入。"; return; }
    const weak = weakestUnitFor(agentSubject);
    const unseen = bank.filter((q) => !SEEN[agentSubject].seen.includes(q.id));
    const pool = unseen.length >= 10 ? unseen : bank;
    const weakQs = shuffle(pool.filter((q) => q.unit === weak));
    const rest = shuffle(sprintSort(pool.filter((q) => q.unit !== weak)).slice(0, 30));
    queue = weakQs.concat(rest).slice(0, 10);
    updateAgentBrief();
  }
  agentMission = { queue, index: 0, records: [], picked: null, locked: false, reviewOnly: !!reviewOnly };
  setQuizFocus(["agent-header"], true);
  $("agent-quiz").classList.remove("hidden"); $("agent-result").classList.add("hidden");
  nextAgentQuestion();
}
function nextAgentQuestion() {
  const m = agentMission;
  if (!m || m.index >= m.queue.length) return finishAgentMission();
  const q = m.queue[m.index]; m.picked = null; m.pickedSet = new Set(); m.locked = false;
  $("agent-count").textContent = "蒐集情報・第 " + (m.index + 1) + " / " + m.queue.length + " 題（不限時間）";
  $("agent-cat").textContent = q.subject + "・" + (q.unit || "綜合");
  $("agent-question").textContent = q.q;
  $("agent-feedback").classList.add("hidden"); $("agent-next").classList.add("hidden");
  $("agent-confidence").classList.add("hidden"); $("agent-errorkind").classList.add("hidden");
  $("agent-feynman").classList.add("hidden"); $("agent-feynman-input").value = "";
  const box = $("agent-options"); box.innerHTML = "";
  shuffle(q.options.map((text, i) => ({ text, i }))).forEach(({ text, i }) => {
    const b = document.createElement("button");
    b.className = "option"; b.textContent = text; b.dataset.idx = i;
    b.addEventListener("click", () => {
      if (m.locked) return;
      if (Array.isArray(q.answer)) { // 歷屆多選複習：可複選，選完標信心
        m.pickedSet.has(i) ? m.pickedSet.delete(i) : m.pickedSet.add(i);
        b.classList.toggle("selected", m.pickedSet.has(i));
        m.picked = m.pickedSet.size ? [...m.pickedSet] : null;
      } else {
        m.picked = i;
        [...box.children].forEach((x) => x.classList.toggle("correct", Number(x.dataset.idx) === i));
      }
      if (m.picked !== null) $("agent-confidence").classList.remove("hidden");
      else $("agent-confidence").classList.add("hidden");
    });
    box.appendChild(b);
  });
  window.scrollTo(0, 0);
}
function gradeAgentQuestion(confidence) {
  const m = agentMission; if (!m || m.locked || m.picked === null) return;
  m.locked = true;
  const q = m.queue[m.index];
  const correct = Array.isArray(q.answer)
    ? JSON.stringify([...m.picked].sort((a, b) => a - b)) === JSON.stringify(q.answer.slice().sort((a, b) => a - b))
    : m.picked === q.answer;
  const record = { subject: q.subject, unit: q.unit, q: q.q, options: q.options, answer: q.answer,
    explain: q.explain, correct, confidence, errorKind: null, streak: q.streak || 0, isReview: !!q.isReview,
    feynman: (!correct || confidence === "guess") ? false : null };
  m.records.push(record); m.current = record;
  if (q.id) markSeen(q);
  [...$("agent-options").children].forEach((b) => {
    b.disabled = true; b.classList.remove("correct");
    const ansArr = Array.isArray(q.answer) ? q.answer : [q.answer];
    const pickArr = Array.isArray(m.picked) ? m.picked : [m.picked];
    if (ansArr.includes(Number(b.dataset.idx))) b.classList.add("correct");
    else if (pickArr.includes(Number(b.dataset.idx))) b.classList.add("wrong");
  });
  $("agent-confidence").classList.add("hidden");
  if (!correct) {
    addWrong({ type: "bank", subject: q.subject, unit: q.unit, q: q.q, options: q.options,
      answer: q.answer, explain: q.explain, ts: Date.now() });
    $("agent-errorkind").classList.remove("hidden");
  }
  if (!correct || confidence === "guess") $("agent-feynman").classList.remove("hidden");
  const fb = $("agent-feedback");
  fb.className = "feedback " + (correct ? "good" : "bad");
  fb.textContent = "分析研判：" + (correct ? (confidence === "guess" ? "猜對了，這是假會，已排 3 天後再測。" : "答對，真會。")
    : "答錯，已進錯題本並排明天再測。") + "正解：" + (Array.isArray(q.answer) ? q.answer.map((i) => q.options[i]).join("、") : q.options[q.answer]) + "。" + (q.explain || "");
  fb.classList.remove("hidden");
  const next = $("agent-next");
  next.textContent = m.index + 1 >= m.queue.length ? "看復盤簡報" : "下一題";
  next.classList.remove("hidden");
  next.onclick = () => { m.index++; nextAgentQuestion(); };
}
function finishAgentMission() {
  const m = agentMission; if (!m) return;
  const now = Date.now();
  const scheduled = agentReviewSchedule(m.records, now);
  const doneQs = new Set(m.records.map((r) => r.q));
  const kept = loadAgentReviews().filter((x) => !(m.reviewOnly && doneQs.has(x.q) && x.due <= now));
  const merged = kept.filter((x) => !scheduled.some((y) => y.q === x.q)).concat(scheduled);
  saveAgentReviews(merged);
  const s = agentMissionSummary(m.records);
  $("agent-quiz").classList.add("hidden");
  setQuizFocus(["agent-header"], false);
  const box = $("agent-result"); box.classList.remove("hidden");
  box.textContent = "復盤簡報：答對 " + s.right + " / " + s.total + "，正確率 " + s.pct + "%。猜對（假會）" +
    s.guessedRight + " 題。最弱單元：" + (s.weakestUnit || "無") + "。錯因分類：" +
    Object.entries(s.kinds).map(([k, v]) => k + " " + v).join("、") + "。" + s.nextMission +
    " 信心校準：猜了 " + s.guessed + " 題（" + s.guessRate + "%），猜對率 " + (s.guessPct === null ? "—" : s.guessPct + "%") +
    "，確定卻答錯（過度自信）" + s.overconfident + " 題" +
    (s.feynmanPending ? "，費曼沒確認 " + s.feynmanPending + " 題已排複習" : "") +
    "。已排間隔複習 " + scheduled.length + " 題（1 天→3 天→7 天，連續答對就畢業）。";
  refreshAgentDue();
}

// ---------- 國文整合專區（歷屆國文＋專區原創＋無限生成，套特工任務流程） ----------
let gzAll = null, gzAllPast = [], gzAllPaper = {};
function gzAllWeakCat() {
  const counts = {};
  for (const e of loadWrongBook()) if (e.unit && GZ_CATS.includes(e.unit)) counts[e.unit] = (counts[e.unit] || 0) + 1;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : null;
}
async function openGzAll() {
  show("screen-gzall");
  setQuizFocus(["gzall-header"], false);
  $("gzall-quiz").classList.add("hidden"); $("gzall-result").classList.add("hidden");
  const brief = $("gzall-brief"), btn = $("btn-gzall-start");
  brief.textContent = "任務簡報載入中…（國文專區題庫＋歷屆國文，慢速網路請稍候）";
  btn.disabled = true;
  try {
    await loadGzData();
    await loadPastpapers();
    // 慢速網路只載未練最少的 3 個年份歷屆國文（每輪輪替，練過的年份自然換掉）
    const seen = loadPastSeen();
    const years = [108, 109, 110, 111, 112, 113, 114, 115];
    const seenCount = (y) => Object.keys(seen).filter((id) => id.startsWith("past-" + y + "-chinese-")).length;
    const pickYears = years.slice().sort((a, b) => seenCount(a) - seenCount(b) || b - a).slice(0, 3);
    gzAllPast = [];
    for (const y of pickYears) gzAllPast = gzAllPast.concat(await loadPastQuizData("chinese", y));
    gzAllPaper = {};
    for (const x of (window.PASTPAPERS || []))
      if (x.subject === "國綜" || x.subject === "國文（選擇題）") gzAllPaper[x.year] = x.paper;
    const weak = gzAllWeakCat();
    brief.textContent = "任務簡報：一輪 20 題＝歷屆國文 8 題（本輪 " + pickYears.join("、") +
      " 年，未練優先）＋專區原創 8 題" + (weak ? "（弱分類「" + weak + "」至少 3 題）" : "") +
      "＋無限生成 4 題，三來源交錯混出。不限時間；每題先選答案、標信心（確定／猜的），再看講解歸類錯因；" +
      "非選自評不計分。復盤看正確率、猜對假會與最弱分類，錯題明天、猜對 3 天後間隔複習，結算依 115 年五標。";
    btn.disabled = false;
  } catch (e) {
    brief.textContent = "題庫載入失敗（已自動重試 3 次），點開始重新載入。";
    btn.disabled = false;
  }
}
function startGzAll() {
  if (!window.GZBANK || !window.GZLEX || !gzAllPast.length) { openGzAll(); return; }
  const recent = loadGzInfiniteRecent();
  const recentSet = new Set(recent);
  const infinite = [];
  for (let i = 0; i < 4; i++) {
    const q = generateInfiniteQuestion(window.GZLEX, recentSet, Math.random, window.GZBANK);
    if (!q) {
      $("gzall-brief").textContent = "無限題池已全部刷完。先到國文專區「無限刷題」按重置題池，再回來整合混出。";
      setQuizFocus(["gzall-header"], false);
      return;
    }
    recentSet.add(q.key);
    infinite.push(q);
  }
  const queue = buildChineseIntegratedQueue({
    past: gzAllPast, gz: window.GZBANK, infinite,
    pastSeen: loadPastSeen(), gzSeen: loadGzSeen(), weakCat: gzAllWeakCat(), rng: Math.random });
  gzAll = { queue, index: 0, records: [], unscored: 0, picked: null, pickedSet: new Set(), locked: false, current: null };
  setQuizFocus(["gzall-header"], true);
  $("gzall-quiz").classList.remove("hidden"); $("gzall-result").classList.add("hidden");
  nextGzAllQuestion();
}
function gzAllLabel(item) {
  const q = item.data;
  if (item.source === "past") return "歷屆・" + pastSourceLabel(q);
  if (item.source === "gz") return "國文專區・" + q.cat;
  return "無限生成・" + q.cat;
}
function nextGzAllQuestion() {
  const m = gzAll;
  if (!m || m.index >= m.queue.length) return finishGzAll();
  const item = m.queue[m.index], q = item.data;
  m.picked = null; m.pickedSet = new Set(); m.locked = false; m.current = null;
  const graded = m.records.length, right = m.records.filter((r) => r.correct).length;
  $("gzall-count").textContent = "整合任務・第 " + (m.index + 1) + " / " + m.queue.length + " 題（不限時間）";
  $("gzall-score").textContent = "答對 " + right + " / " + graded;
  $("gzall-cat").textContent = gzAllLabel(item);
  const pass = $("gzall-passage");
  if (item.source === "past" && q.passage) { pass.textContent = q.passage; pass.classList.remove("hidden"); }
  else pass.classList.add("hidden");
  $("gzall-question").textContent = item.source === "past" ? q.stem : q.q;
  const fig = $("gzall-figure");
  if (item.source === "past" && q.figure) {
    fig.className = "feedback";
    fig.innerHTML = "這題有圖表，文字版可能不完整。";
    if (gzAllPaper[q.year]) {
      const a = document.createElement("a");
      a.href = gzAllPaper[q.year] + (q.page ? "#page=" + q.page : "");
      a.target = "_blank"; a.rel = "noopener";
      a.textContent = "點我看官方試題原圖（第 " + (q.page || "?") + " 頁）";
      fig.appendChild(a);
    }
    fig.classList.remove("hidden");
  } else fig.classList.add("hidden");
  $("gzall-feedback").classList.add("hidden"); $("gzall-next").classList.add("hidden");
  $("gzall-confidence").classList.add("hidden"); $("gzall-errorkind").classList.add("hidden");
  $("gzall-feynman").classList.add("hidden"); $("gzall-feynman-input").value = "";
  $("gzall-selfeval").classList.add("hidden"); $("gzall-submit").classList.add("hidden");
  const box = $("gzall-options"); box.innerHTML = "";
  const isMulti = item.source === "past" && q.type === "multi";
  const isOpen = item.source === "past" && q.type === "open";
  if (isOpen) {
    const b = document.createElement("button");
    b.className = "big-btn duel-btn"; b.textContent = "看官方參考答案／評分要點";
    b.addEventListener("click", () => gradeGzAllOpen());
    box.appendChild(b);
  } else {
    const order = item.source === "past"
      ? q.options.map((text, i) => ({ text, i }))
      : shuffle(q.options.map((text, i) => ({ text, i })));
    order.forEach(({ text, i }) => {
      const b = document.createElement("button");
      b.className = "option";
      b.textContent = item.source === "past" ? "(" + "ABCDEFGHIJ"[i] + ") " + text : text;
      b.dataset.idx = i;
      b.addEventListener("click", () => {
        if (m.locked) return;
        if (isMulti) {
          m.pickedSet.has(i) ? m.pickedSet.delete(i) : m.pickedSet.add(i);
          b.classList.toggle("selected", m.pickedSet.has(i));
          $("gzall-submit").classList.toggle("hidden", !m.pickedSet.size);
        } else {
          m.picked = i;
          [...box.children].forEach((x) => x.classList.toggle("correct", Number(x.dataset.idx) === i));
          $("gzall-confidence").classList.remove("hidden");
        }
      });
      box.appendChild(b);
    });
    if (isMulti) $("gzall-submit").onclick = () => {
      if (m.locked || !m.pickedSet.size) return;
      m.picked = [...m.pickedSet];
      $("gzall-submit").classList.add("hidden");
      $("gzall-confidence").classList.remove("hidden");
    };
  }
  window.scrollTo(0, 0);
}
function gzAllMarkSeen(item) {
  const q = item.data;
  if (item.source === "past") {
    const seen = loadPastSeen(); seen[q.id] = 1;
    localStorage.setItem("xuece-king-past-seen", JSON.stringify(seen));
  } else if (item.source === "gz") {
    const seen = loadGzSeen(); seen[q.id] = 1;
    localStorage.setItem("xuece-king-gz-seen", JSON.stringify(seen));
  } else {
    const recent = loadGzInfiniteRecent();
    if (!recent.includes(q.key)) recent.push(q.key);
    saveGzInfiniteRecent(recent);
  }
}
function gradeGzAllOpen() {
  const m = gzAll; if (!m || m.locked) return;
  m.locked = true;
  const item = m.queue[m.index], q = item.data;
  gzAllMarkSeen(item); m.unscored++;
  $("gzall-options").innerHTML = "";
  const fb = $("gzall-feedback");
  fb.className = "feedback";
  fb.textContent = "非選擇題不計分，自己對照官方要點。官方答案：" + (q.answerText || "（見官方評分原則）") +
    (q.explain ? " 講解：" + q.explain : "") +
    " 出處：大考中心 " + q.year + " 學測" + q.paperSubject + "第 " + q.no + " 題。";
  fb.classList.remove("hidden");
  $("gzall-selfeval").classList.remove("hidden");
  const next = $("gzall-next");
  next.textContent = m.index + 1 >= m.queue.length ? "看復盤簡報" : "下一題";
  next.classList.remove("hidden");
  next.onclick = () => { m.index++; nextGzAllQuestion(); };
}
function gradeGzAllQuestion(confidence) {
  const m = gzAll; if (!m || m.locked || m.picked === null) return;
  m.locked = true;
  const item = m.queue[m.index], q = item.data;
  gzAllMarkSeen(item);
  let correct, answerForRecord, unit, qText, explain;
  if (item.source === "past") {
    const ans = (q.answer || []).slice().sort((a, b) => a - b);
    const picked = (Array.isArray(m.picked) ? m.picked : [m.picked]).slice().sort((a, b) => a - b);
    correct = ans.length ? JSON.stringify(picked) === JSON.stringify(ans) : null;
    answerForRecord = q.type === "multi" ? ans : ans[0];
    unit = "歷屆" + q.year; qText = q.stem; explain = q.explain || "";
  } else {
    correct = m.picked === q.answer;
    answerForRecord = q.answer; unit = q.cat; qText = q.q; explain = q.explain;
  }
  const ansArr = Array.isArray(answerForRecord) ? answerForRecord : [answerForRecord];
  const pickArr = Array.isArray(m.picked) ? m.picked : [m.picked];
  [...$("gzall-options").children].forEach((b) => {
    b.disabled = true; b.classList.remove("correct", "selected");
    if (ansArr.includes(Number(b.dataset.idx))) b.classList.add("correct");
    else if (pickArr.includes(Number(b.dataset.idx))) b.classList.add("wrong");
  });
  $("gzall-confidence").classList.add("hidden"); $("gzall-submit").classList.add("hidden");
  const fb = $("gzall-feedback");
  if (correct === null) { // 官方無答案題不計分
    m.unscored++;
    fb.className = "feedback";
    fb.textContent = "這題官方公告無答案，所有考生均給分，不計分。官方答案：" + (q.answerText || "") +
      (explain ? " 講解：" + explain : "");
  } else {
    const record = { subject: "國文", unit, q: qText, options: q.options, answer: answerForRecord,
      explain, correct, confidence, errorKind: null, feynman: (!correct || confidence === "guess") ? false : null };
    m.records.push(record); m.current = record;
    if (!correct) {
      if (item.source === "past")
        addWrong({ type: "past", id: q.id, year: q.year, subject: q.paperSubject, no: q.no,
          q: q.stem.slice(0, 200), answerText: q.answerText, explain, ts: Date.now() });
      else
        addWrong({ type: "bank", subject: "國文專區", unit: q.cat, q: q.q,
          options: q.options, answer: q.answer, explain, ts: Date.now() });
      $("gzall-errorkind").classList.remove("hidden");
    }
    if (!correct || confidence === "guess") $("gzall-feynman").classList.remove("hidden");
    fb.className = "feedback " + (correct ? "good" : "bad");
    fb.textContent = "分析研判：" + (correct ? (confidence === "guess" ? "猜對了，這是假會，已排 3 天後再測。" : "答對，真會。")
      : "答錯，已進錯題本並排明天再測。") +
      (item.source === "past"
        ? "官方答案：" + (q.answerText || ansArr.map((i) => q.options[i]).join("、")) + "。" + (explain ? "講解：" + explain : "") +
          " 出處：大考中心 " + q.year + " 學測" + q.paperSubject + "第 " + q.no + " 題。"
        : "正解：" + q.options[q.answer] + "。" + explain);
  }
  fb.classList.remove("hidden");
  const right = m.records.filter((r) => r.correct).length;
  $("gzall-score").textContent = "答對 " + right + " / " + m.records.length;
  const next = $("gzall-next");
  next.textContent = m.index + 1 >= m.queue.length ? "看復盤簡報" : "下一題";
  next.classList.remove("hidden");
  next.onclick = () => { m.index++; nextGzAllQuestion(); };
}
function finishGzAll() {
  const m = gzAll; if (!m) return;
  const now = Date.now();
  const scheduled = agentReviewSchedule(m.records, now);
  const kept = loadAgentReviews().filter((x) => !scheduled.some((y) => y.q === x.q));
  saveAgentReviews(kept.concat(scheduled));
  const s = agentMissionSummary(m.records);
  $("gzall-quiz").classList.add("hidden");
  setQuizFocus(["gzall-header"], false);
  const box = $("gzall-result"); box.classList.remove("hidden");
  box.textContent = "復盤簡報：答對 " + s.right + " / " + s.total + "，正確率 " + s.pct + "%" +
    (m.unscored ? "（另有 " + m.unscored + " 題非選／無答案不計分）" : "") +
    "。猜對（假會）" + s.guessedRight + " 題。最弱分類：" + (s.weakestUnit || "無") + "。錯因分類：" +
    Object.entries(s.kinds).map(([k, v]) => k + " " + v).join("、") + "。" + s.nextMission +
    " 信心校準：猜了 " + s.guessed + " 題（" + s.guessRate + "%），猜對率 " + (s.guessPct === null ? "—" : s.guessPct + "%") +
    "，確定卻答錯（過度自信）" + s.overconfident + " 題" +
    (s.feynmanPending ? "，費曼沒確認 " + s.feynmanPending + " 題已排複習" : "") +
    "。已排間隔複習 " + scheduled.length + " 題（1 天→3 天→7 天，連續答對就畢業）。" +
    scoreSummaryText(s.right, s.total, { year: 115, subject: "國文" });
  refreshAgentDue(); refreshWrongCount();
}

// iOS 主畫面圖示不吃 SVG：載入 icon.svg 後用 canvas 轉 180 PNG data URI 換上
(function(){try{const img=new Image();img.onload=function(){try{const c=document.createElement("canvas");c.width=180;c.height=180;c.getContext("2d").drawImage(img,0,0,180,180);let l=document.querySelector('link[rel="apple-touch-icon"]');if(!l){l=document.createElement("link");l.rel="apple-touch-icon";document.head.appendChild(l)}l.href=c.toDataURL("image/png")}catch(e){}};img.src="icon.svg"}catch(e){}})();
// ---------- 初始化 ----------
$("duel-result-crown").innerHTML = crownSVG();
$("wheel-hub").innerHTML = crownSVG();
$("duel-avatar-0").innerHTML = avatarSVG(false);
$("duel-avatar-1").innerHTML = avatarSVG(true);
$("result-avatar-player").innerHTML = avatarSVG(false);
$("result-avatar-player2").innerHTML = avatarSVG(true);
buildWheel();
$("btn-create-room").addEventListener("click", createRoom);
$("btn-join-room").addEventListener("click", joinRoom);
$("btn-copy-link").addEventListener("click", async () => {
  if (!online || !online.code) return;
  const link = location.origin + location.pathname + "?room=" + online.code;
  try { await navigator.clipboard.writeText(link); onlineStatus("邀請連結已複製，貼給朋友就能加入！"); }
  catch (e) { onlineStatus("複製失敗，請直接把房號 " + online.code + " 給朋友。"); }
});
$("btn-spin").addEventListener("click", () => {
  if (duel && duel.mode === "online") onlineAction("spin");
});
$("btn-quit-duel").addEventListener("click", () => {
  if (duel && duel.mode === "online") { cleanupOnline(); $("room-info").classList.add("hidden"); }
  if (duel) { duel.token++; clearDuelTimers(); }
  show("screen-start");
});
$("btn-duel-again").addEventListener("click", () => {
  if (duel && duel.mode === "online") { onlineAction("rematch"); duelBanner("已送出再戰，等待開始…"); }
});
$("btn-duel-home").addEventListener("click", () => {
  if (duel && duel.mode === "online") { cleanupOnline(); $("room-info").classList.add("hidden"); }
  show("screen-start");
});
// 還原名字、處理邀請連結 ?room=CODE
try {
  $("online-name").value = localStorage.getItem("xuece-king-online-name") || "";
} catch (e) {}
const roomParam = new URLSearchParams(location.search).get("room");
if (roomParam) {
  $("join-code").value = roomParam.toUpperCase().slice(0, 6);
  onlineStatus("朋友邀請你對戰！填好名字後按「加入房間」。");
  $("btn-join-room").scrollIntoView({ behavior: "smooth", block: "center" });
}
$("btn-start").addEventListener("click", startGame);
$("btn-past").addEventListener("click", () => openPast());
$("btn-gz-past").addEventListener("click", () => openPast("chinese"));
$("btn-gz").addEventListener("click", openGz);
$("btn-agent").addEventListener("click", openAgent);
$("btn-agent-start").addEventListener("click", () => startAgentMission(false));
$("btn-agent-review").addEventListener("click", () => startAgentMission(true));
$("btn-agent-home").addEventListener("click", () => { setQuizFocus(["agent-header"], false); $("agent-quiz").classList.add("hidden"); show("screen-start"); });
$("agent-conf-sure").addEventListener("click", () => gradeAgentQuestion("sure"));
$("agent-conf-guess").addEventListener("click", () => gradeAgentQuestion("guess"));
document.querySelectorAll("[data-errorkind]").forEach((b) => b.addEventListener("click", () => {
  if (agentMission && agentMission.current) agentMission.current.errorKind = b.dataset.errorkind;
  $("agent-errorkind").classList.add("hidden");
}));
refreshAgentDue();
$("btn-gzall").addEventListener("click", openGzAll);
$("btn-gzall-start").addEventListener("click", startGzAll);
$("btn-gzall-home").addEventListener("click", () => { setQuizFocus(["gzall-header"], false); $("gzall-quiz").classList.add("hidden"); openGz(); });
$("gzall-conf-sure").addEventListener("click", () => gradeGzAllQuestion("sure"));
$("gzall-conf-guess").addEventListener("click", () => gradeGzAllQuestion("guess"));
$("gzall-self-yes").addEventListener("click", () => $("gzall-selfeval").classList.add("hidden"));
$("gzall-self-no").addEventListener("click", () => {
  const item = gzAll && gzAll.queue[gzAll.index];
  if (item && item.source === "past") {
    const q = item.data;
    addWrong({ type: "past", id: q.id, year: q.year, subject: q.paperSubject, no: q.no,
      q: q.stem.slice(0, 200), answerText: q.answerText, explain: q.explain || "", ts: Date.now() });
    refreshWrongCount();
  }
  $("gzall-selfeval").classList.add("hidden");
});
document.querySelectorAll("[data-gzall-errorkind]").forEach((b) => b.addEventListener("click", () => {
  if (gzAll && gzAll.current) gzAll.current.errorKind = b.dataset.gzallErrorkind;
  $("gzall-errorkind").classList.add("hidden");
}));
function wireFeynman(prefix, getMission) {
  const confirm = (save) => {
    const m = getMission();
    if (m && m.current) {
      m.current.feynman = true;
      if (save) saveFeynmanNote(m.current.q, $(prefix + "-feynman-input").value.trim());
    }
    $(prefix + "-feynman").classList.add("hidden");
  };
  $(prefix + "-feynman-save").addEventListener("click", () => confirm(true));
  $(prefix + "-feynman-ok").addEventListener("click", () => confirm(false));
}
wireFeynman("agent", () => agentMission);
wireFeynman("gzall", () => gzAll);
$("btn-guess").addEventListener("click", openGuess);
$("btn-guess-home").addEventListener("click", openGz);
$("btn-gz-start").addEventListener("click", startGzQuiz);
$("btn-gz-infinite").addEventListener("click", startGzInfinite);
$("btn-gz-home").addEventListener("click", () => { setQuizFocus(["gz-header", "gz-writing-wrap"], false); $("gz-quiz").classList.add("hidden"); show("screen-start"); });
$("pq-quit").addEventListener("click", () => show("screen-past"));
$("btn-past-home").addEventListener("click", () => { if (pastReturn === "screen-gz") openGz(); else show("screen-start"); });
$("btn-wrong").addEventListener("click", openWrongBook);
$("btn-wrong-home").addEventListener("click", () => show("screen-start"));
$("btn-wrong-clear").addEventListener("click", () => { saveWrongBook([]); openWrongBook(); });
$("btn-wrong-sprint").addEventListener("click", () => {
  const wrongQs = loadWrongBook().filter((e) => e.type === "bank");
  if (!wrongQs.length) { alert("錯題本裡還沒有可重練的題目，先去練習。"); return; }
  selectedMode = "sprint"; selectedSubject = "全部";
  game = { isWrongReview: true, pool: wrongQs, index: 0, score: 0, correct: 0, answered: 0,
    streak: 0, bestStreak: 0, wrong: [], bySubject: {}, timer: null, deadline: 0,
    locked: false, totalDeadline: 0 };
  SUBJECTS.forEach((x) => (game.bySubject[x] = { right: 0, total: 0 }));
  show("screen-quiz"); nextQuestion();
});
refreshWrongCount();
preloadBanks();
$("btn-again").addEventListener("click", startGame);
$("btn-home").addEventListener("click", () => show("screen-start"));
refreshBest();
// 離線快取：第二次開啟不用再下載（慢速網路也秒開）
if (location.protocol === "https:" && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").then((reg) => { if (reg) reg.update().catch(() => {}); }).catch(() => {});
}
}
