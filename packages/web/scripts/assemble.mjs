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
app = app.slice(0, head + 6) + shim + meta + app.slice(head + 6);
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
