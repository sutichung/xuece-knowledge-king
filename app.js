"use strict";
/* 學測知識王：對戰（轉盤＋王冠收集）＋單人練習。
   玩法致敬經典問答對戰遊戲，所有圖案皆為原創 CSS/SVG 繪製。
   上半部是純邏輯（可在 node 測試），下半部是瀏覽器 UI。 */

// ---------- 純邏輯：對戰狀態機 ----------
const CATEGORIES = ["國文", "英文", "數學", "社會", "自然", "綜合"];
const WHEEL = CATEGORIES.concat(["王冠"]); // 7 格：6 類別 + 王冠
const MAX_DUEL_ANSWERS = 160; // 上限，避免無限對戰；到上限以皇冠數判勝

function createDuelState() {
  return {
    players: [
      { name: "你", isAI: false, crowns: [], correct: 0, wrong: 0 },
      { name: "阿智", isAI: true, crowns: [], correct: 0, wrong: 0 }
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
// AI 選答案：accuracy 機率選對，否則隨機選一個錯的（回傳顯示順序的 index）
function aiPickIndex(order, accuracy, rng) {
  const correctIdx = order.findIndex((o) => o.correct);
  if (rng() < accuracy) return correctIdx;
  const wrong = order.map((o, i) => i).filter((i) => i !== correctIdx);
  return wrong[Math.floor(rng() * wrong.length)];
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = { CATEGORIES, WHEEL, MAX_DUEL_ANSWERS, createDuelState, missingCrowns, duelSpin, duelChooseCrown, duelAnswer, aiPickIndex };
}

// ---------- 瀏覽器 UI ----------
if (typeof document !== "undefined") {
const $ = (id) => document.getElementById(id);
const SUBJECTS = ["國文", "英文", "數學", "社會", "自然"];
const CAT_COLORS = { "國文": "#ef476f", "英文": "#118ab2", "數學": "#f4a261", "社會": "#e76f51", "自然": "#2a9d8f", "綜合": "#9b5de5", "王冠": "#ffb703" };
let selectedSubject = "全部";
let selectedMode = "classic";
let game = null;   // 單人模式
let duel = null;   // 對戰模式

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function show(screenId) {
  ["screen-start", "screen-duel", "screen-duel-result", "screen-quiz", "screen-result"]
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
function avatarSVG(isAI) {
  if (isAI) { // 原創機器人對手
    return '<svg viewBox="0 0 100 100"><rect x="18" y="30" width="64" height="52" rx="16" fill="#8ecae6"/><rect x="28" y="42" width="44" height="26" rx="12" fill="#023047"/><circle cx="41" cy="55" r="5" fill="#8ecae6"/><circle cx="59" cy="55" r="5" fill="#8ecae6"/><path d="M42 76 q8 6 16 0" stroke="#023047" stroke-width="4" fill="none" stroke-linecap="round"/><line x1="50" y1="30" x2="50" y2="16" stroke="#023047" stroke-width="5" stroke-linecap="round"/><circle cx="50" cy="12" r="6" fill="#ffb703"/><rect x="10" y="48" width="8" height="18" rx="4" fill="#219ebc"/><rect x="82" y="48" width="8" height="18" rx="4" fill="#219ebc"/></svg>';
  }
  // 原創畢業生玩家
  return '<svg viewBox="0 0 100 100"><circle cx="50" cy="56" r="30" fill="#ffd6a5"/><circle cx="40" cy="54" r="3.5" fill="#333"/><circle cx="60" cy="54" r="3.5" fill="#333"/><path d="M41 66 q9 8 18 0" stroke="#333" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="33" cy="63" r="5" fill="#ffb4a2" opacity=".8"/><circle cx="67" cy="63" r="5" fill="#ffb4a2" opacity=".8"/><polygon points="50,14 92,30 50,46 8,30" fill="#2b1055"/><path d="M30 38 V56 C30 66 70 66 70 56 V38 L50 46 Z" fill="#3a1666"/><line x1="92" y1="30" x2="92" y2="52" stroke="#ffb703" stroke-width="5" stroke-linecap="round"/><circle cx="92" cy="56" r="5" fill="#ffb703"/></svg>';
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
function duelLater(fn, ms) {
  const token = duel.token;
  duel.timeouts.push(setTimeout(() => { if (duel && duel.token === token) fn(); }, ms));
}
function clearDuelTimers() {
  if (!duel) return;
  duel.timeouts.forEach(clearTimeout);
  duel.timeouts = [];
  clearInterval(duel.timer);
}
function startDuel() {
  if (duel) { duel.token++; clearDuelTimers(); }
  duel = {
    state: createDuelState(), used: new Set(), wheelRotation: 0,
    busy: false, timer: null, timeouts: [], token: Date.now(),
    currentQ: null, currentOrder: null, aiAccuracy: 0.65
  };
  $("wheel").style.transition = "none";
  $("wheel").style.transform = "rotate(0deg)";
  show("screen-duel");
  renderDuelPlayers();
  duelWheelPhase("你先攻！按轉盤決定科目");
}
function renderDuelPlayers() {
  renderCrownSlots($("duel-crowns-0"), duel.state.players[0].crowns);
  renderCrownSlots($("duel-crowns-1"), duel.state.players[1].crowns);
  $("duel-player-0").classList.toggle("active", duel.state.turn === 0 && !duel.state.finished);
  $("duel-player-1").classList.toggle("active", duel.state.turn === 1 && !duel.state.finished);
}
function duelBanner(text) { $("duel-banner").textContent = text; }
function duelWheelPhase(msg) {
  renderDuelPlayers();
  $("duel-wheel-wrap").classList.remove("hidden");
  $("duel-crown-wrap").classList.add("hidden");
  $("duel-question-wrap").classList.add("hidden");
  const isAI = duel.state.players[duel.state.turn].isAI;
  const streak = duel.state.streak;
  duelBanner(msg || (isAI
    ? "阿智的回合" + (streak ? "（連對 " + streak + "）" : "") + "，轉盤中…"
    : "你的回合" + (streak ? "（連對 " + streak + "，再對 " + (3 - streak) + " 題挑戰王冠）" : "") + "，按轉盤！"));
  $("btn-spin").disabled = isAI;
  $("btn-spin").textContent = isAI ? "阿智轉盤中…" : "轉盤！";
  if (isAI) duelLater(spinWheel, 1100);
}
function spinWheel() {
  if (!duel || duel.busy || duel.state.phase !== "spin") return;
  duel.busy = true;
  $("btn-spin").disabled = true;
  const seg = duelSpin(duel.state, Math.random);
  const idx = WHEEL.indexOf(seg);
  const segDeg = 360 / WHEEL.length;
  const center = idx * segDeg + segDeg / 2;         // 該格中心角度（自頂端順時針）
  const targetMod = (360 - center) % 360;           // 轉到指針（頂端）所需的角度
  const currentMod = ((duel.wheelRotation % 360) + 360) % 360;
  const delta = ((targetMod - currentMod) + 360) % 360;
  duel.wheelRotation += 360 * 5 + delta;
  const wheel = $("wheel");
  wheel.style.transition = "transform 3.2s cubic-bezier(.12,.8,.08,1)";
  wheel.style.transform = "rotate(" + duel.wheelRotation + "deg)";
  duelLater(() => {
    duel.busy = false;
    if (seg === "王冠") duelCrownChoosePhase("轉到王冠！");
    else duelAsk(duel.state.category, false);
  }, 3350);
}
function duelCrownChoosePhase(prefix) {
  renderDuelPlayers();
  $("duel-wheel-wrap").classList.add("hidden");
  $("duel-question-wrap").classList.add("hidden");
  $("duel-crown-wrap").classList.remove("hidden");
  const isAI = duel.state.players[duel.state.turn].isAI;
  duelBanner((prefix || "") + (isAI ? "阿智挑戰王冠，選科目中…" : "王冠挑戰！選一科來集皇冠"));
  const box = $("duel-crown-choices");
  box.innerHTML = "";
  missingCrowns(duel.state, duel.state.turn).forEach((cat) => {
    const btn = document.createElement("button");
    btn.className = "crown-choice";
    btn.style.background = CAT_COLORS[cat];
    btn.innerHTML = '<span class="cat-icon">' + catIconSVG(cat) + "</span><span>" + cat + "</span>";
    btn.disabled = isAI;
    btn.addEventListener("click", () => {
      if (duelChooseCrown(duel.state, cat)) duelAsk(cat, true);
    });
    box.appendChild(btn);
  });
  if (isAI) {
    duelLater(() => {
      const missing = missingCrowns(duel.state, duel.state.turn);
      const cat = missing[Math.floor(Math.random() * missing.length)];
      if (duelChooseCrown(duel.state, cat)) duelAsk(cat, true);
    }, 1500);
  }
}
function drawDuelQuestion(category) {
  let pool = category === "綜合" ? QUESTIONS.slice() : QUESTIONS.filter((q) => q.subject === category);
  let fresh = pool.filter((q) => !duel.used.has(q));
  if (!fresh.length) { pool.forEach((q) => duel.used.delete(q)); fresh = pool; }
  const q = fresh[Math.floor(Math.random() * fresh.length)];
  duel.used.add(q);
  return q;
}
function duelAsk(category, isCrown) {
  renderDuelPlayers();
  $("duel-wheel-wrap").classList.add("hidden");
  $("duel-crown-wrap").classList.add("hidden");
  $("duel-question-wrap").classList.remove("hidden");
  const isAI = duel.state.players[duel.state.turn].isAI;
  const q = drawDuelQuestion(category);
  duel.currentQ = q;
  duel.currentOrder = shuffle(q.options.map((text, i) => ({ text, correct: i === q.answer })));
  duelBanner(isCrown
    ? (isAI ? "阿智" : "你") + "的王冠挑戰：" + category + "！"
    : (isAI ? "阿智" : "你") + "抽到【" + category + "】" + (isAI ? "，思考中…" : ""));
  const tag = $("duel-subject");
  tag.textContent = (isCrown ? "王冠挑戰・" : "") + q.subject + "・" + q.scope;
  tag.style.background = CAT_COLORS[category];
  $("duel-question").textContent = q.q;
  $("duel-feedback").className = "feedback hidden";
  const box = $("duel-options");
  box.innerHTML = "";
  const letters = ["A", "B", "C", "D"];
  duel.currentOrder.forEach((opt, i) => {
    const btn = document.createElement("button");
    btn.className = "option";
    btn.textContent = letters[i] + ". " + opt.text;
    btn.disabled = isAI;
    btn.addEventListener("click", () => duelResolve(i));
    box.appendChild(btn);
  });
  const bar = $("duel-timer-bar");
  bar.classList.remove("low");
  bar.style.width = "100%";
  if (!isAI) {
    const deadline = Date.now() + 20000;
    clearInterval(duel.timer);
    duel.timer = setInterval(() => {
      const remain = (deadline - Date.now()) / 1000;
      bar.style.width = Math.max(0, remain / 20 * 100) + "%";
      if (remain <= 5) bar.classList.add("low");
      if (remain <= 0) { clearInterval(duel.timer); duelResolve(-1); }
    }, 100);
  } else {
    duelLater(() => duelResolve(aiPickIndex(duel.currentOrder, duel.aiAccuracy, Math.random)),
      1600 + Math.random() * 1200);
  }
}
function duelResolve(picked) {
  if (!duel || duel.busy) return;
  duel.busy = true;
  clearInterval(duel.timer);
  const q = duel.currentQ;
  const correctIdx = duel.currentOrder.findIndex((o) => o.correct);
  const isRight = picked === correctIdx;
  const isAI = duel.state.players[duel.state.turn].isAI;
  document.querySelectorAll("#duel-options .option").forEach((btn, i) => {
    btn.disabled = true;
    if (i === correctIdx) btn.classList.add("correct");
    else if (i === picked) btn.classList.add("wrong");
  });
  const ev = duelAnswer(duel.state, isRight);
  const fb = $("duel-feedback");
  const who = isAI ? "阿智" : "你";
  fb.className = "feedback " + (isRight ? "good" : "bad");
  fb.textContent = (picked < 0 ? "時間到！" : isRight ? who + "答對了！" : who + "答錯了。") +
    (isRight ? "" : "正確答案：" + q.options[q.answer] + "。") + q.explain +
    (ev && ev.crownWon ? " 集到【" + ev.crownWon + "】皇冠！" : "");
  if (ev && ev.crownWon && !isAI) confetti();
  renderDuelPlayers();
  duelLater(() => {
    duel.busy = false;
    if (duel.state.finished) return duelResult();
    if (duel.state.phase === "chooseCrown") return duelCrownChoosePhase("連對 3 題！");
    duelWheelPhase(ev && ev.turnPassed
      ? "換" + (duel.state.turn === 0 ? "你" : "阿智") + "的回合"
      : null);
  }, 2800);
}
function duelResult() {
  const s = duel.state;
  renderCrownSlots($("result-crowns-player"), s.players[0].crowns);
  renderCrownSlots($("result-crowns-ai"), s.players[1].crowns);
  if (s.winner === 0) {
    $("duel-result-title").textContent = "你贏了，知識王！";
    $("duel-result-sub").textContent = s.players[0].crowns.length >= 6
      ? "六科皇冠全部集滿，太強了！" : "皇冠數領先，拿下這一場！";
    confetti();
  } else if (s.winner === 1) {
    $("duel-result-title").textContent = "阿智獲勝";
    $("duel-result-sub").textContent = "差一點！再戰一場把皇冠搶回來。";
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
    div.children[0].textContent = k + "（你 : 阿智）";
    div.children[1].textContent = v;
    stats.appendChild(div);
  });
  show("screen-duel-result");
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
    ? QUESTIONS.slice()
    : QUESTIONS.filter((q) => q.subject === selectedSubject);
  return shuffle(pool);
}
function startGame() {
  let pool = buildPool();
  if (selectedMode === "classic") pool = pool.slice(0, 10);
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
  game.currentOrder = shuffle(q.options.map((text, i) => ({ text, correct: i === q.answer })));
  $("quiz-progress").textContent =
    selectedMode === "classic" ? "第 " + (game.index + 1) + " / " + game.pool.length + " 題"
    : "已答 " + game.answered + " 題";
  $("quiz-streak").textContent = game.streak >= 2 ? "連勝 " + game.streak : "";
  $("quiz-score").textContent = game.score + " 分";
  const tag = $("quiz-subject");
  tag.textContent = q.subject + "・" + q.scope;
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
  addRow($("result-stats"), "最高連勝", game.bestStreak + " 連勝");
  addRow($("result-stats"), "科目", selectedSubject);
  addRow($("result-stats"), "模式", { classic: "經典 10 題", timed: "限時挑戰", streak: "連勝模式" }[selectedMode]);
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

// ---------- 初始化 ----------
$("logo-crown").innerHTML = crownSVG();
$("duel-result-crown").innerHTML = crownSVG();
$("wheel-hub").innerHTML = crownSVG();
$("home-avatar-player").innerHTML = avatarSVG(false);
$("home-avatar-ai").innerHTML = avatarSVG(true);
$("duel-avatar-0").innerHTML = avatarSVG(false);
$("duel-avatar-1").innerHTML = avatarSVG(true);
$("result-avatar-player").innerHTML = avatarSVG(false);
$("result-avatar-ai").innerHTML = avatarSVG(true);
renderCrownSlots($("home-crowns-player"), []);
renderCrownSlots($("home-crowns-ai"), []);
buildWheel();
$("btn-duel").addEventListener("click", startDuel);
$("btn-spin").addEventListener("click", spinWheel);
$("btn-quit-duel").addEventListener("click", () => {
  if (duel) { duel.token++; clearDuelTimers(); }
  show("screen-start");
});
$("btn-duel-again").addEventListener("click", startDuel);
$("btn-duel-home").addEventListener("click", () => show("screen-start"));
$("btn-start").addEventListener("click", startGame);
$("btn-again").addEventListener("click", startGame);
$("btn-home").addEventListener("click", () => show("screen-start"));
refreshBest();
}
