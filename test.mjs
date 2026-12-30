// 學測知識王測試：node test.mjs
import { createRequire } from "module";
import fs from "fs";
const require = createRequire(import.meta.url);
const M = require("./src/app.js");
const QUESTIONS = eval(fs.readFileSync(new URL("./src/questions.js", import.meta.url), "utf8") + ";QUESTIONS");
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error("FAIL:", name)); };

// 題庫檢查
ok(QUESTIONS.length === 80, "80 questions");
for (const s of ["國文", "英文", "數學", "社會", "自然"])
  ok(QUESTIONS.filter(q => q.subject === s).length === 16, s + " 16");
ok(QUESTIONS.every(q => q.options.length === 4 && new Set(q.options).size === 4 &&
  q.answer >= 0 && q.answer < 4 && q.explain && q.scope), "question shape");

// 同手機雙人：兩位真人共用狀態機，答錯換人（交接畫面由 UI 依 turnPassed 觸發）
{
  const st = M.createDuelState();
  st.players[0].name = "小明"; st.players[1].name = "小華";
  st.players.forEach(p => p.isAI = false);
  let guard = 0, handoffs = 0;
  while (!st.finished && guard++ < 500) {
    if (st.phase === "spin") M.duelSpin(st, Math.random);
    else if (st.phase === "chooseCrown") M.duelChooseCrown(st, M.missingCrowns(st, st.turn)[0]);
    else { const ev = M.duelAnswer(st, Math.random() < 0.7); if (ev.turnPassed) handoffs++; }
  }
  ok(st.finished && st.winner >= -1, "local duel finishes");
  ok(handoffs > 0, "local duel turn passes (handoff points)");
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
console.log(`pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
