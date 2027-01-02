// 建置：index.html 只內嵌樣式+程式（首載輕量）；題庫分科懶載入 q-*.js；國文專區 gz-chinese.js；歷屆清單 pastpapers.js（資料保留）
// 用法：node build.mjs
import fs from "fs";
import crypto from "crypto";

function minJS(src) {
  let out = "", i = 0, prev = "";
  const word = /[\w$]/;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) { if (src[j] === "\\") j++; j++; }
      const str = src.slice(i, j + 1);
      if (word.test(prev)) out += " ";
      out += str; prev = c; i = j + 1; continue;
    }
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { i = src.indexOf("*/", i) + 2; continue; }
    if (/\s/.test(c)) {
      let j = i; while (j < src.length && /\s/.test(src[j])) j++;
      const next = src[j] || "";
      if ((word.test(prev) && word.test(next)) ||
          (prev === "+" && next === "+") || (prev === "-" && next === "-") ||
          (prev === "/" && (next === "/" || next === "*"))) out += " ";
      i = j; continue;
    }
    out += c; prev = c; i++;
  }
  return out.replace(/;}/g, "}").trim();
}
const minCSS = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s+/g, " ").replace(/\s*([{}:;,>])\s*/g, "$1").replace(/;}/g, "}").trim();
const minHTML = (src) => src.replace(/<!--[\s\S]*?-->/g, "")
  .replace(/>\s+</g, "><").replace(/\s+/g, " ").trim();

// 合併題庫：既有 src/questions.js + 各科 src/new-*.json
const SUBJECTS = ["國文", "英文", "數學", "社會", "自然"];
const SLUGS = { "國文": "chinese", "英文": "english", "數學": "math", "社會": "social", "自然": "science" };
const existing = eval(fs.readFileSync("src/questions.js", "utf8") + ";QUESTIONS");
const all = [...existing];
for (const s of SUBJECTS) {
  const file = `src/new-${SLUGS[s]}.json`;
  if (!fs.existsSync(file)) throw new Error("missing " + file);
  for (const q of JSON.parse(fs.readFileSync(file, "utf8"))) all.push({ subject: s, ...q });
}
const seen = new Set();
for (const q of all) {
  if (!SUBJECTS.includes(q.subject) || !q.unit || !q.scope || !q.q || !q.explain)
    throw new Error("bad question " + JSON.stringify(q).slice(0, 80));
  if (!Array.isArray(q.options) || q.options.length !== 4 || new Set(q.options).size !== 4)
    throw new Error("bad options " + q.q);
  if (!(q.answer >= 0 && q.answer < 4)) throw new Error("bad answer " + q.q);
  if (!["basic", "core", "hard"].includes(q.diff)) throw new Error("bad diff " + q.q);
  if (seen.has(q.q)) throw new Error("duplicate question " + q.q);
  seen.add(q.q);
}
const bankHash = crypto.createHash("sha256").update(JSON.stringify(all)).digest("hex").slice(0, 10);

// 分科題庫檔（字典編號壓縮，懶載入）
for (const s of SUBJECTS) {
  const qs = all.filter(q => q.subject === s);
  const scopes = [...new Set(qs.map(q => q.scope))];
  const units = [...new Set(qs.map(q => q.unit))];
  const diffs = ["basic", "core", "hard"];
  const compact = qs.map(q => [scopes.indexOf(q.scope), units.indexOf(q.unit),
    diffs.indexOf(q.diff), q.hf ? 1 : 0, q.q, q.options, q.answer, q.explain, q.level || {basic:"學測基本",core:"學測中堅",hard:"學測挑戰"}[q.diff]]);
  const js = `window.QBANK=window.QBANK||{};window.QBANK[${JSON.stringify(s)}]=` + JSON.stringify(compact) +
    `.map((a,i)=>({id:"${s}-"+i,subject:${JSON.stringify(s)},scope:${JSON.stringify(scopes)}[a[0]],unit:${JSON.stringify(units)}[a[1]],diff:${JSON.stringify(diffs)}[a[2]],hf:!!a[3],q:a[4],options:a[5],answer:a[6],explain:a[7],level:a[8]}));`;
  fs.writeFileSync(`q-${SLUGS[s]}.js`, js);
  console.log(`q-${SLUGS[s]}.js`, qs.length, "題", js.length, "bytes");
}

// 歷屆清單（官方連結，懶載入）
const past = JSON.parse(fs.readFileSync("src/pastpapers.json", "utf8"));
fs.writeFileSync("pastpapers.js", "window.PASTPAPERS=" + JSON.stringify(past) + ";");
console.log("pastpapers.js", past.length, "entries");


// 歷屆真題資料：src/past/{slug}.json → past-{slug}-{year}.js 分年懶載入
const PAST_SLUGS = ["chinese", "english", "math", "social", "science"];
let pastTotal = 0; const pastCounts = {};
for (const slug of PAST_SLUGS) {
  const file = `src/past/${slug}.json`;
  if (!fs.existsSync(file)) { console.log("past missing", file); continue; }
  const items = JSON.parse(fs.readFileSync(file, "utf8"));
  const byYear = {};
  for (const q of items) (byYear[q.year] = byYear[q.year] || []).push(q);
  for (const [year, qs] of Object.entries(byYear)) {
    qs.sort((a, b) => a.no - b.no);
    // 題組 passage 去重：同組文章只存一份，載入時還原（慢速網路）
    const passages = [...new Set(qs.map(q => q.passage || ""))];
    const compact = qs.map(q => ({ ...q, passage: passages.indexOf(q.passage || "") }));
    const js = "window.PASTQ=window.PASTQ||{};window.PASTQ[" + JSON.stringify(slug + "-" + year) + "]=" +
      JSON.stringify(compact) + ".map(q=>({...q,passage:" + JSON.stringify(passages) + "[q.passage]}));";
    fs.writeFileSync(`past-${slug}-${year}.js`, js);
    pastCounts[slug + "-" + year] = qs.length;
    pastTotal += qs.length;
    console.log(`past-${slug}-${year}.js`, qs.length, "題", js.length, "chars");
  }
}
console.log("past total", pastTotal);

// 國文專區（原創題，懶載入；不進首載）
const gzData = JSON.parse(fs.readFileSync("src/chinese-zone.json", "utf8"));
const gzCats = ["形音義", "成語", "文言詞義", "古文15", "國學常識", "諸子百家", "修辭文法", "文學流派", "現代文學", "韻文詩詞", "應用文", "閱讀推論"];
if (!Array.isArray(gzData.questions) || gzData.questions.length < 500)
  throw new Error("chinese-zone questions <500");
const gzSeen = new Set();
const gzQuestions = gzData.questions.map((a, i) => {
  const [cat, q, options, answer, explain, level, scope] = a;
  if (!gzCats.includes(cat) || !q || !Array.isArray(options) || options.length !== 4 ||
      new Set(options).size !== 4 || !(answer >= 0 && answer < 4) || !explain ||
      !["學測基本", "學測中堅", "學測挑戰"].includes(level) || scope !== "必修國文")
    throw new Error("bad gz question " + i);
  if (gzSeen.has(q)) throw new Error("duplicate gz question " + q);
  gzSeen.add(q);
  return { id: "gz-" + i, cat, q, options, answer, explain, level, scope };
});
for (const c of gzCats)
  if (!gzQuestions.some(q => q.cat === c)) throw new Error("gz cat empty " + c);
if (!Array.isArray(gzData.writing) || gzData.writing.length < 12)
  throw new Error("chinese-zone writing <12");
const gzWriting = gzData.writing.map(a => { if (a[3] !== "必修國文") throw new Error("bad gz writing scope"); return { kind: a[0], prompt: a[1], guide: a[2], scope: a[3] }; });
const gzLex = JSON.parse(fs.readFileSync("src/gz-infinite.json", "utf8"));
for (const [k, min] of [["reading", 140], ["idiom", 179], ["classical", 145], ["author", 136]]) {
  if (!Array.isArray(gzLex[k]) || gzLex[k].length < min) throw new Error("gz-infinite " + k + " <" + min);
  for (const e of gzLex[k]) if (!e.explain || e.scope !== "必修國文" || Object.values(e).some(v => !v)) throw new Error("gz-infinite bad entry " + k + " " + JSON.stringify(e));
}
const gzHash = crypto.createHash("sha256").update(JSON.stringify(gzData) + JSON.stringify(gzLex)).digest("hex").slice(0, 8);
fs.writeFileSync("gz-chinese.js",
  "window.GZBANK=" + JSON.stringify(gzQuestions) + ";window.GZWRITING=" + JSON.stringify(gzWriting) +
  ";window.GZLEX=" + JSON.stringify({ reading: gzLex.reading, idiom: gzLex.idiom, classical: gzLex.classical, author: gzLex.author }) + ";");
console.log("gz-chinese.js", gzQuestions.length, "題 + 國寫", gzWriting.length, "題 + 無限詞庫",
  gzLex.reading.length + gzLex.idiom.length + gzLex.classical.length + gzLex.author.length, "組");


// 分析猜題專區（原創練習，懶載入 guess-chinese.js）
const guessData = JSON.parse(fs.readFileSync("src/guess-chinese.json", "utf8"));
if (!Array.isArray(guessData.topics) || guessData.topics.length < 10) throw new Error("guess topics <10");
const guessSeen = new Set(); let guessQ = 0;
for (const t of guessData.topics) {
  if (!t.title || !["高","中","低"].includes(t.conf) || !t.reason || !t.practice || !Array.isArray(t.questions) || t.questions.length < 3)
    throw new Error("bad guess topic " + t.title);
  for (const q of t.questions) {
    if (!q.q || !Array.isArray(q.options) || q.options.length !== 4 || new Set(q.options).size !== 4 ||
        !(q.answer >= 0 && q.answer < 4) || !q.explain || q.explain.length < 20 || q.scope !== "必修國文" || !["學測基本", "學測中堅", "學測挑戰"].includes(q.level))
      throw new Error("bad guess question " + q.q);
    if (guessSeen.has(q.q)) throw new Error("duplicate guess question " + q.q);
    guessSeen.add(q.q); guessQ++;
  }
}
fs.writeFileSync("guess-chinese.js", "window.GUESS=" + JSON.stringify(guessData) + ";");
console.log("guess-chinese.js", guessData.topics.length, "主題", guessQ, "題");

// index.html：只內嵌 css + app（不含題庫）
const html = fs.readFileSync("src/index.html", "utf8");
const css = minCSS(fs.readFileSync("src/style.css", "utf8"));
const totals = Object.fromEntries(SUBJECTS.map(s => [s, all.filter(q => q.subject === s).length]));
const js = `window.BANK_VERSION="${bankHash}-p${pastTotal}-gz${gzHash}";window.PAST_COUNTS=${JSON.stringify(pastCounts)};window.BANK_TOTALS=${JSON.stringify(totals)};` + minJS(fs.readFileSync("src/app.js", "utf8"));
const out = minHTML(html)
  .replace('<link rel="stylesheet" href="style.css">', "<style>" + css + "</style>")
  .replace('<script src="app.js"></script>', "<script>" + js + "</script>");
if (out.includes('src="app.js"') || out.includes('style.css"') || out.includes("<script src=\"https://unpkg.com"))
  throw new Error("build: 仍有外部檔案參照");
fs.writeFileSync("index.html", out);
console.log("index.html", out.length, "bytes, bank", bankHash, "total questions", all.length);

// Service Worker：首頁 network-first（永遠先拿新版，離線才用快取）；
// 版號題庫/歷屆資料 cache-first（?v= 版號變了自然抓新檔）
const ver = crypto.createHash("sha256").update(out + bankHash).digest("hex").slice(0, 10);
fs.writeFileSync("sw.js",
`const C="xuece-king-${ver}";
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(["./","./index.html"])).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET")return;
  const u=new URL(e.request.url);
  if(u.origin!==location.origin)return;
  const isPage=e.request.mode==="navigate"||u.pathname.endsWith("/")||u.pathname.endsWith("/index.html");
  if(isPage){
    e.respondWith(fetch(e.request).then(res=>{
      if(res.ok){const copy=res.clone();caches.open(C).then(c=>c.put("./index.html",copy));}
      return res;
    }).catch(()=>caches.match("./index.html",{ignoreSearch:true})));
    return;
  }
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(res=>{
    if(res.ok){const copy=res.clone();caches.open(C).then(c=>c.put(e.request,copy));}
    return res;
  })));
});
`);
console.log("sw cache", ver);
