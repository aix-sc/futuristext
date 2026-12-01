// dist/layer.html から層のスクリプトとスタイルを取り出し、教科書の本体（app/mirai.html）に差し込んで dist/index.html を作る。
// 本体より先に window.claude の受け口（shim）を置く。層は後から読み込まれ、受け口に実装を渡す。
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '..');
const dist = join(web, 'dist');
const fail = (m) => { console.error('assemble: ' + m); process.exit(1); };

const layerHtml = readFileSync(join(dist, 'layer.html'), 'utf8');
const tags = [...layerHtml.matchAll(/<(script|link)\b[^>]*>(<\/script>)?/g)]
  .map((m) => m[0])
  .filter((t) => /type="module"|rel="stylesheet"|rel="modulepreload"/.test(t));
if (!tags.some((t) => t.startsWith('<script'))) fail('layer script not found in dist/layer.html');

const shim =
  '<script>(function(){var q={},r={};window.claude={use:function(n){if(!q[n]){q[n]=new Promise(function(res){r[n]=res;});}return q[n];}};' +
  'window.__ftResolve=function(n,v){if(!q[n]){q[n]=Promise.resolve(v);}else if(r[n]){r[n](v);delete r[n];}};})();</script>';
const meta =
  '<meta name="description" content="未来の教科書（FuturisText）— 歴史上の出来事と、歴史を描いた映画・絵画・音楽・古典を、描かれた時代と場所で同じ地図と年表に並べて学ぶ、研究プロジェクトの教科書です。">' +
  '<meta property="og:title" content="未来の教科書 / FuturisText"><meta property="og:type" content="website"><meta property="og:url" content="https://textbook.aix.sc/">' +
  '<link rel="icon" href="/favicon.svg">';

let app = readFileSync(join(web, 'app', 'mirai.html'), 'utf8');
if (/PW_HASH="[0-9a-f]{64}"/.test(app)) fail('app/mirai.html still has the password hash. Run scripts/sanitize-app.mjs first.');
const head = app.indexOf('<head>');
const firstScript = app.indexOf('<script');
if (head < 0 || firstScript < 0 || firstScript < head) fail('unexpected app/mirai.html structure');
// 公開版は v2 だけにする（v1 は使わない）。以前 v1 を選んでいた人も v2 で開く
const uiInit = 'let UI="v2"; try{ if(localStorage.getItem("mirai.ui")==="v1") UI="v1"; }catch(e){}';
const uiApply = 'function apply(ui){ UI=ui;';
if (app.split(uiInit).length !== 2 || app.split(uiApply).length !== 2) fail('the v1/v2 switch was not found exactly once');
app = app.replace(uiInit, 'let UI="v2";').replace(uiApply, 'function apply(ui){ ui="v2"; UI=ui;');
// 設定の画面の「バージョン（v1／v2）」の欄と、その説明の言葉も外す
const uiSetting = '<section class="set-row"><h2>${L("バージョン","Version")}</h2>${seg("ui",[["v1","v1"],["v2","v2"]],document.body.classList.contains("v2")?"v2":"v1")}</section>';
const uiNoteJa = '表示の言語・バージョン・明るさ';
const uiNoteEn = 'display language, version and appearance';
for (const t of [uiSetting, uiNoteJa, uiNoteEn]) {
  if (app.split(t).length !== 2) fail(`the version setting text was not found exactly once: ${t.slice(0, 40)}`);
}
app = app.replace(uiSetting, '').replace(uiNoteJa, '表示の言語・明るさ').replace(uiNoteEn, 'display language and appearance');

// 読み込み中に旧レイアウトが一瞬見えないよう、v2 の配置が済むまで本体を隠す。
// 隠しているあいだは、ヘッダーと同じ AIx のロゴ（32px）を中央に小さく出す。
// 万一 v2 の処理が動かなくても、ページの読み込みが終わったら表示する（時間で表示すると、読み込みが遅いときに旧レイアウトが見えてしまうため）。
const logoStart = app.indexOf('<svg class="logo"');
const logoEnd = logoStart < 0 ? -1 : app.indexOf('</svg>', logoStart);
if (logoStart < 0 || logoEnd < 0) fail('the AIx logo (svg.logo) was not found');
const logoUri = 'data:image/svg+xml,' + encodeURIComponent(app.slice(logoStart, logoEnd + 6).replace(/\s+/g, ' '));
const boot =
  '<style>html.ft-boot body{opacity:0}html.ft-boot{background:#fbfcfb}' +
  'html.ft-boot::after{content:"";position:fixed;left:50%;top:50%;width:32px;height:32px;transform:translate(-50%,-50%);' +
  `border-radius:8px;background:url("${logoUri}") center/contain no-repeat}</style>` +
  '<script>(function(){var d=document.documentElement;d.classList.add("ft-boot");' +
  'addEventListener("load",function(){setTimeout(function(){d.classList.remove("ft-boot");},0);});})();</script>';
const reveal = /\n  apply\(UI\);\n\}\)\(\);/g;
if ((app.match(reveal) ?? []).length !== 1) fail('the v2 layout hook (apply(UI)) was not found exactly once');
app = app.replace(reveal, '\n  apply(UI); document.documentElement.classList.remove("ft-boot");\n})();');
// 言語の既定：URL の ?lang、前に選んだ言語、ブラウザの言語（日本語以外は英語）の順に決める
const langInit = 'let LANG="ja"; try{ if(localStorage.getItem("mirai.lang")==="en") LANG="en"; }catch(e){}';
if (app.split(langInit).length !== 2) fail('the LANG initialisation was not found exactly once');
app = app.replace(
  langInit,
  'let LANG=(function(){try{var q=new URLSearchParams(location.search).get("lang");if(q==="en"||q==="ja")return q;' +
    'var v=localStorage.getItem("mirai.lang");if(v==="en"||v==="ja")return v;}catch(e){}' +
    'return /^ja(\\b|-|_)/i.test(navigator.language||"ja")?"ja":"en";})();' +
    // 本体は即時関数の中にあり、外から変数や関数を見られない。公開版の層が使うものだけを窓口（__ftApp）にして渡す
    'window.__ftApp={lang:function(){return LANG;},' +
    'unlockAdmin:function(){PW_OK=true;if(typeof paintLocks==="function")paintLocks();},' +
    'resetNoPr:function(){if(!NO_PR)return;NO_PR=false;try{localStorage.setItem("mirai.noPR","0");}catch(e){}' +
    'document.querySelectorAll("input.noPR").forEach(function(x){x.checked=false;});update();},' +
    'showPanelTab:function(t){showPanelTab(t);},' +
    // 詳細カードに出している出来事・作品（埋め込みのプレビューに使う）
    'detail:function(){var e=S.sel&&BYID[S.sel];if(!e)return null;var m=mediaMeta(e);' +
    'return {id:e.id,title:e.ja.title,titleEn:e.en?e.en.title:null,t:e.t,subs:e.subs.slice(),' +
    'meta:m?JSON.parse(JSON.stringify(m)):null,sources:(e.sources||[]).map(function(x){return {title:x.title,url:x.url};})};},' +
    'rebuildChrono:function(){if(typeof SS_ON!=="undefined"&&SS_ON&&SS.plan){ssChronoBuild();ssChronoSync();}},' +
    // URL での指定（src/deeplink.ts）：プリセット・コレクション・年・出来事・画面
    'presets:function(){return allPresets().filter(function(x){return x.kind==="curated"||x.kind==="custom";})' +
    '.map(function(x){return {key:x.key,ja:x.p.ja||"",en:x.p.en||""};});},' +
    'collections:function(){return SUBJ.map(function(x){return {k:x.k,ja:x.ja,en:x.en};});},' +
    'applyTopic:function(k){applyPresetKey(k);},' +
    'setFilter:function(o){if(o.subs&&o.subs.length)S.subs=new Set(o.subs);' +
    'if(o.ad){S.pin=new Set(Object.keys(PR_EVENTS).filter(function(id){return BYID[id];}));S.pinOnly=true;}' +
    'if(o.t0!=null)S.t0=o.t0;if(o.t1!=null)S.t1=o.t1;' +
    'document.querySelectorAll("#presets .preset").forEach(function(y){y.classList.remove("on");});update();try{fitVisible();}catch(e){}},' +
    'select:function(id){if(!BYID[id])return false;select(id,{zoom:true});return true;},' +
    'play:function(id){try{ssStart("cur");}catch(e){return;}if(id&&BYID[id])setTimeout(function(){try{ssPick(id);}catch(e){}},600);},' +
    'panel:function(k){if(window.v2Panel)window.v2Panel(k,true);},' +
    'stories:function(id){openStories();if(id)openStory(id);},' +
    'ask:function(){openChat();},' +
    'tab:function(t){var b=document.querySelector(\'.tabs button[data-tab="\'+t+\'"]\');if(b)b.click();},' +
    'current:function(){var on=document.querySelector("#presets .preset.on"),b=document.body.classList,f=fresh(),' +
    'pre=SS_ON?(SS.key||(SS.saved&&SS.saved.on)||null):(on?on.dataset.k:null),src=SS_ON&&SS.saved?SS.saved.s:null;' +
    'var subs=[...((src&&src.subs)||S.subs)],t0=src?src.t0:S.t0,t1=src?src.t1:S.t1;' +
    'return {sel:S.sel||null,preset:pre,ss:!!SS_ON,story:$("storyPanel").hidden?null:(STORY_OPEN||""),' +
    'chat:!$("chat").hidden,q:b.contains("v2-q"),v:b.contains("v2-v"),tab:S.tab||null,' +
    'subs:subs,t0:t0,t1:t1,def:{subs:[...f.subs],t0:f.t0,t1:f.t1},' +
    'ad:!!(S.pinOnly&&S.pin&&S.pin.size&&[...S.pin].every(function(id){return !!PR_EVENTS[id];}))};},' +
    'openEvent:function(id){if(!BYID[id])return false;S.sel=id;renderDetail();return true;},' +
    'events:function(){return EV.map(function(e){var m=mediaMeta(e);return {id:e.id,subs:e.subs.join(""),type:m?m.type:null,' +
    'wiki:m&&m.wiki||null,src:(e.sources||[]).map(function(x){return x.url;}).filter(function(u){return /wikipedia\.org/.test(u);})[0]||null};});}};',
);
// 読み上げ：Chrome は、話している途中の発話オブジェクトをどこからも参照していないと片付けてしまい、
// 終わりの合図（onend）が来ずに1文目で止まる。発話を TTS に持たせて、最後まで続くようにする。
// 再生の概説は、一時停止中に声のアイコンを押したときも読み上げる（押した人は聞きたいので）
const ttsPatches = [
  ['const ut=new SpeechSynthesisUtterance(u.text);', 'const ut=TTS.ut=new SpeechSynthesisUtterance(u.text);'],
  ['  if(SS.paused) ttsPause();\n', '\n'],
  [
    'if(SS.voice&&TTS.on&&TTS.src==="ss"&&TTS.paused&&!SS.paused){ ttsResume(); return; }',
    'if(SS.voice&&TTS.on&&TTS.src==="ss"&&TTS.paused){ ttsResume(); return; }',
  ],
];
// 読み上げのプレーヤーに「何を読んでいるか」を出す。ページ（読むのタブ・読み物）を切り替えたときの動きは、
// 設定（mirai.ttsPage：follow＝ページに応じて変える／continue＝続ける（既定）／stop＝止める）に従う。設定の画面は層（src/settings.ts）
ttsPatches.push(
  [
    '<div class="tts-top"><span class="tts-sec" id="ttsSec"></span>',
    '<div class="tts-what" id="ttsWhat"></div><div class="tts-top"><span class="tts-sec" id="ttsSec"></span>',
  ],
  ['$("ttsSec").textContent=', 'if($("ttsWhat")) $("ttsWhat").textContent=TTS.what||""; $("ttsSec").textContent='],
  ['TTS.ui=0; TTS.sub=!!o.sub;', 'TTS.ui=0; TTS.sub=!!o.sub; TTS.what=ttsWhat(o);'],
  [
    'if(u.el&&!u.el.isConnected){ ttsStop(); return; }',
    'if(u.el&&!u.el.isConnected){ const pm=ttsPageMode(); if(pm==="stop"){ ttsStop(); return; } ' +
      'if(pm==="follow"&&$("pane-"+TTS.src)){ const t=TTS.src; setTimeout(()=>ttsReadTab(t),120); return; } ' +
      'TTS.units.forEach(x=>{ if(x.el&&!x.el.isConnected) x.el=null; }); }',
  ],
  [
    'if(b&&TTS.on&&!TTS.nav&&TTS.src!=="ss") ttsStop();',
    'if(b&&TTS.on&&!TTS.nav&&TTS.src!=="ss"){ const pm=ttsPageMode(); if(pm==="stop") ttsStop(); ' +
      'else if(pm==="follow"&&b.dataset.tab&&b.dataset.tab!==TTS.src){ const t=b.dataset.tab; setTimeout(()=>ttsReadTab(t),120); } }',
  ],
  [
    'if(window.__ttsReady&&TTS.on&&/^stor/.test(TTS.src||"")) ttsStop();',
    'if(window.__ttsReady&&TTS.on&&/^stor/.test(TTS.src||"")&&ttsPageMode()!=="continue") ttsStop();',
  ],
  [
    'function ttsHalt(){',
    'function ttsPageMode(){ try{ const v=localStorage.getItem("mirai.ttsPage"); if(v==="follow"||v==="stop") return v; }catch(e){} return "continue"; }\n' +
      'function ttsWhat(o){ const src=o.src||""; let q="";\n' +
      '  if(src==="ss") return L("再生の概説","Play overview")+(SS.label?L("：",": ")+SS.label:"");\n' +
      '  if(src==="story") return L("読み物","Story")+L("：",": ")+((o.secs&&o.secs[0])||"");\n' +
      '  if(src==="stories") return L("読み物（すべて）","All stories");\n' +
      '  const tb=ttsTabs().find(b=>b.dataset.tab===src), tn=tb?tb.textContent.trim().replace(/\\s*\\d+$/,""):src;\n' +
      '  try{ q=shortQuery({label:conditionLabel(),s:{...S}}); }catch(e){}\n' +
      '  return tn+(q?L("：",": ")+q:""); }\n' +
      'function ttsHalt(){',
  ],
);
for (const [from, to] of ttsPatches) {
  if (app.split(from).length !== 2) fail(`the read-aloud hook was not found exactly once: ${from.slice(0, 40)}`);
  app = app.replace(from, to);
}
// URL を今の表示に合わせる（src/deeplink.ts）。詳細カードを描き直すたびに知らせる
{
  const from = 'function renderDetail(){';
  if (app.split(from).length !== 2) fail('renderDetail was not found exactly once');
  app = app.replace(from, 'function renderDetail(){ if(window.__ftOnState) setTimeout(window.__ftOnState,0);');
}
// メニューの「ツール」タブは「文書（Docs）」にする（層の src/doc.ts が、本体のツールの説明を章に分けて組み直す。誰でも読める）
{
  const docPatches = [
    ['toolsTitle:["ツール","Tools"]', 'toolsTitle:["文書","Docs"]'],
    // メニューの「更新」は「更新履歴」と呼ぶ
    ['logTitle:["更新","Versions"]', 'logTitle:["更新履歴","Version history"]'],
    ['log:{h:["更新","Updates"]', 'log:{h:["更新履歴","Version history"]'],
    ['else if(t==="tools") renderTools();', 'else if(t==="tools"){ renderTools(); if(window.__ftRenderDoc) window.__ftRenderDoc($("toolsBody"),$("toolsBody").innerHTML); }'],
  ];
  for (const [from, to] of docPatches) {
    if (app.split(from).length !== 2) fail(`the Doc hook was not found exactly once: ${from.slice(0, 40)}`);
    app = app.replace(from, to);
  }
}
// 再生のときの右側の年表：件数の左に並べ替え（古い順／新しい順）のボタンを置く。押したときの処理は層（src/layer.ts）
const chronoPatches = [
  ['<span class="mono" id="ssChN"></span>', '<button type="button" class="ss-ch-sort hovertip" id="ssChSort"></button><span class="mono" id="ssChN"></span>'],
  [
    'const rows=P.pool.slice().sort((a,b)=>P.eff(a)-P.eff(b)||a.t-b.t);',
    'const rows=P.pool.slice().sort((a,b)=>P.eff(a)-P.eff(b)||a.t-b.t); if(window.__ftChDesc&&window.__ftChDesc()) rows.reverse(); if(window.__ftChPaint) window.__ftChPaint();',
  ],
];
for (const [from, to] of chronoPatches) {
  if (app.split(from).length !== 2) fail(`the chronology hook was not found exactly once: ${from.slice(0, 40)}`);
  app = app.replace(from, to);
}
// 依頼の一覧の「Google Sheets に保存」は、公開版では CSV のダウンロードにする（mcp の代わりは src/services.ts）。
// 判定のたびの自動保存は、毎回ファイルが落ちてしまうので行わず、ボタンを押したときだけ書き出す
const sheetPatches = [
  ['async function syncSheet(manual){', 'async function syncSheet(manual){ if(!manual) return;'],
  ['L("Google Sheetsに保存","Save to Google Sheets")', 'L("CSVでダウンロード","Download CSV")'],
  ['msg(L("Google Sheets に保存しています…","Saving to Google Sheets…"));', 'msg(L("CSV を書き出しています…","Writing the CSV…"));'],
  ['L(`Google Sheets に ${rows.length-1} 件を保存しました。`,`Saved ${rows.length-1} requests to Google Sheets.`)', 'L(`${rows.length-1} 件を CSV で書き出しました。`,`Wrote ${rows.length-1} requests to a CSV file.`)'],
  ['判定のたびに Google Sheets の顧客要望データへ保存します。', '「CSVでダウンロード」で、依頼の一覧をファイルに書き出せます。'],
  ['Each decision is saved to the customer-request sheet in Google Sheets.', 'Use “Download CSV” to export the list of requests.'],
];
for (const [from, to] of sheetPatches) {
  if (app.split(from).length !== 2) fail(`the Sheets text was not found exactly once: ${from.slice(0, 40)}`);
  app = app.replace(from, to);
}

// 公開版では「申請」タブの画面をダッシュボードとして使うので、見出しと説明を差し替える
const addHead = /add:\{h:\["申請","Apply"\],p:\["[^"]*","[^"]*"\]\}/g;
if ((app.match(addHead) ?? []).length !== 1) fail('the add tab heading was not found exactly once');
app = app.replace(
  addHead,
  'add:{h:["ダッシュボード","Dashboard"],p:["提携の状況と、管理者のための機能（費用・管理者・招待・提携先の権限）です。","Partnership status and tools for administrators (costs, administrators, invitations and partner roles)."]}',
);

// 設定の画面は、アカウントと統合して「アカウントと設定」にする（アカウントの部分は層が画面のいちばん上に差す）
const setHead = 'set:{h:["設定","Settings"]';
if (app.split(setHead).length !== 2) fail('the settings heading was not found exactly once');
app = app.replace(setHead, 'set:{h:["アカウントと設定","Account and settings"]');

// プロジェクトの画面の下の規約のリンクに「特定商取引法に基づく表示」を足す
const privacyLink = '<a href="#" class="legal-open" data-doc="privacy">${L("個人情報保護方針","Privacy Policy")}</a>';
if (app.split(privacyLink).length !== 2) fail('the privacy link was not found exactly once');
app = app.replace(
  privacyLink,
  privacyLink + '<span aria-hidden="true">・</span><a href="#" class="legal-open" data-doc="tokushoho">${L("特定商取引法に基づく表示","Commercial Disclosure")}</a>',
);

// 規約の表示は、層が用意したもの（GitHub で版管理しているページ）があればそちらを使う
const legalHook = 'function openLegal(doc){';
if (app.split(legalHook).length !== 2) fail('openLegal was not found exactly once');
app = app.replace(legalHook, legalHook + ' if(window.__ftOpenLegal) return window.__ftOpenLegal(doc);');
// 結果へのフィードバックのポップアップ（一定時間後に自動で出るもの）は、層が止めたいときに止められるようにする
const fbHook = 'if(!$("fbPop").hidden||SS_ON||S.tab==="eval") return; openFeedback(h);';
if (app.split(fbHook).length !== 2) fail('the feedback popup hook was not found exactly once');
app = app.replace(fbHook, fbHook.replace('return; openFeedback(h);', 'return; if(window.__ftNoFeedback&&window.__ftNoFeedback()) return; openFeedback(h);'));
app = app.slice(0, head + 6) + shim + boot + meta + app.slice(head + 6);
const close = app.indexOf('</head>');
if (close < 0) fail('</head> not found');
app = app.slice(0, close) + tags.join('') + app.slice(close);
writeFileSync(join(dist, 'index.html'), app);
rmSync(join(dist, 'layer.html'));

// 規約などの Markdown の写し（GitHub から読めないときの予備）
const legalSrc = resolve(web, '..', '..', 'legal');
const legalOut = join(dist, 'legal');
if (existsSync(legalSrc)) {
  mkdirSync(legalOut, { recursive: true });
  for (const f of readdirSync(legalSrc)) if (f.endsWith('.md')) copyFileSync(join(legalSrc, f), join(legalOut, f));
}
console.log(`assemble: dist/index.html (${(app.length / 1e6).toFixed(1)} MB) with ${tags.length} layer tags`);
