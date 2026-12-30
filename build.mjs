// 建置：把 src/ 的原始碼壓縮內嵌成單一 index.html（慢速網路只要抓一個檔）
// 用法：node build.mjs
import fs from "fs";
import crypto from "crypto";

// JS 壓縮：去註解、壓空白（字串內容原封不動）。本專案無 template literal / regex literal。
function minJS(src) {
  let out = "", i = 0, prev = "";
  const word = /[\w$]/;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '"' || c === "'") { // 字串
      let j = i + 1;
      while (j < src.length && src[j] !== c) { if (src[j] === "\\") j++; j++; }
      const str = src.slice(i, j + 1);
      if (word.test(prev)) out += " ";
      out += str; prev = c; i = j + 1; continue;
    }
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { i = src.indexOf("*/", i) + 2; continue; }
    if (/\s/.test(c)) { // 空白：只在兩邊都是字詞或 ++/-- 歧義時留一格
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
function minCSS(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ").replace(/\s*([{}:;,>])\s*/g, "$1")
    .replace(/;}/g, "}").trim();
}
function minHTML(src) {
  return src.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/>\s+</g, "><").replace(/\s+/g, " ").trim();
}

const html = fs.readFileSync("src/index.html", "utf8");
const css = minCSS(fs.readFileSync("src/style.css", "utf8"));
// 題庫壓縮：科目/範圍改字典編號、欄位改陣列，載入時還原成原物件格式
const QUESTIONS = eval(fs.readFileSync("src/questions.js", "utf8") + ";QUESTIONS");
const subjects = [...new Set(QUESTIONS.map(q => q.subject))];
const scopes = [...new Set(QUESTIONS.map(q => q.scope))];
const compact = QUESTIONS.map(q => [subjects.indexOf(q.subject), scopes.indexOf(q.scope),
  q.q, q.options, q.answer, q.explain]);
const questionsJS = "const QUESTIONS=" + JSON.stringify(compact) +
  ".map(a=>({subject:" + JSON.stringify(subjects) + "[a[0]],scope:" +
  JSON.stringify(scopes) + "[a[1]],q:a[2],options:a[3],answer:a[4],explain:a[5]}));";
const js = questionsJS + minJS(fs.readFileSync("src/app.js", "utf8"));
const out = minHTML(html)
  .replace('<link rel="stylesheet" href="style.css">', "<style>" + css + "</style>")
  .replace('<script src="questions.js"></script><script src="app.js"></script>',
           "<script>" + js + "</script>");
if (out.includes("src=\"questions.js\"") || out.includes("style.css") || out.includes("<script src=\"https://unpkg.com/peerjs"))
  throw new Error("build: 仍有外部檔案參照，檢查 src/index.html");
fs.writeFileSync("index.html", out);

// Service Worker：快取 index.html，第二次開啟離線秒開。版本隨內容變。
const ver = crypto.createHash("sha256").update(out).digest("hex").slice(0, 10);
fs.writeFileSync("sw.js",
`const C="xuece-king-${ver}";
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(["./","./index.html"])).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||fetch(e.request)))});
`);
console.log("index.html", out.length, "bytes, sw cache", ver);
