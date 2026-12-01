/**
 * メニューの「文書（Docs）」タブ（本体の「ツール」タブを置き換える）。
 * 目次：1. Getting Started／2. Cross-fictional Spatio-Temporal Coding（MCP・CLI）／3. Direct URL／4. Dataset
 * 2 は、本体の「ツール」に書いてあった説明（renderTools の出力）を章に分けて入れる。1・4 はまだ書いていない（TBD）。
 */
import { L } from './i18n';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

type Sec = { id: string; title: string; sub?: { id: string; title: string }[] };
const SECS = (): Sec[] => [
  { id: 'doc-start', title: 'Getting Started' },
  {
    id: 'doc-coding',
    title: 'Cross-fictional Spatio-Temporal Coding',
    sub: [
      { id: 'doc-mcp', title: 'MCP' },
      { id: 'doc-cli', title: 'CLI' },
    ],
  },
  { id: 'doc-url', title: 'Direct URL' },
  { id: 'doc-data', title: 'Dataset' },
];

const TBD = () => `<p class="note">TBD</p>`;

function urlSection(): string {
  const o = location.origin;
  const link = (path: string) => `<a href="${esc(o + path)}" target="_blank" rel="noopener"><code>${esc(o.replace(/^https?:\/\//, '') + path)}</code></a>`;
  const rows: [string, string, string][] = [
    [
      '<code>view</code>（<code>v</code>）',
      L(
        '<code>play</code> 見る（再生）／<code>filter</code> 絞る／<code>read</code> 読む／<code>stories</code> 読み物／<code>ask</code> 訊く／<code>map</code> 地図だけ',
        '<code>play</code> watch / <code>filter</code> filter / <code>read</code> read / <code>stories</code> stories / <code>ask</code> ask / <code>map</code> map only',
      ),
      '<code>view=read</code>',
    ],
    ['<code>event</code>（<code>e</code>）', L('出来事・作品の ID', 'ID of an event or work'), '<code>event=w001</code>'],
    [
      '<code>topic</code>（<code>t</code>）',
      L(
        'プリセット。英語名から作った名前（一部でも1つに決まればよい）か、<code>p0</code> のようなキー',
        'A preset: its English name as a slug (a unique part is enough), or a key such as <code>p0</code>',
      ),
      '<code>topic=beer-and-ipa</code>',
    ],
    [
      '<code>coll</code>（<code>c</code>）',
      L(
        'データコレクション。1文字の記号（大文字・小文字を区別）か英語名。複数は <code>,</code> で区切る。<code>ad</code> は広告（PR）だけ',
        'Data collections: a one-letter code (case-sensitive) or the English name; separate several with <code>,</code>. <code>ad</code> shows ads (PR) only',
      ),
      '<code>coll=B</code>, <code>c=japan,world</code>, <code>coll=ad</code>',
    ],
    ['<code>years</code>（<code>y</code>）', L('年の範囲。紀元前は負の数', 'A range of years; BCE as negative numbers'), '<code>y=1940~1950</code>'],
    ['<code>story</code>（<code>s</code>）', L('読み物の ID', 'ID of a story'), '<code>story=b-sakoku</code>'],
    [
      '<code>tab</code>',
      L('読むのタブ：<code>ov</code> 概説／<code>table</code> 年表／<code>fig</code>／<code>qa</code>／<code>calc</code>／<code>export</code>／<code>eval</code>', 'Tab in Read: <code>ov</code> overview / <code>table</code> chronology / <code>fig</code> / <code>qa</code> / <code>calc</code> / <code>export</code> / <code>eval</code>'),
      '<code>tab=ov</code>',
    ],
    ['<code>lang</code>', L('表示の言語（<code>ja</code>／<code>en</code>）', 'Display language (<code>ja</code> / <code>en</code>)'), '<code>lang=en</code>'],
  ];
  return `
    <p>${L(
      '画面の状態は URL に書かれます。アドレスバーの URL をコピーすれば、そのまま共有できます。手で書くときは、次のキーを使います。',
      'What is on screen is written to the URL, so you can share it by copying the address bar. To write one by hand, use these keys.',
    )}</p>
    <div class="tablewrap"><table class="srctable doc-url-table"><thead><tr><th>${L('キー（略記）', 'Key (short)')}</th><th>${L('値', 'Value')}</th><th>${L('例', 'Example')}</th></tr></thead><tbody>
      ${rows.map(([k, v, e]) => `<tr><td>${k}</td><td>${v}</td><td>${e}</td></tr>`).join('')}
    </tbody></table></div>
    <ul>
      <li>${L(
        '<code>view</code> を書かないときは <code>play</code>（再生）になります。読み物を指定したときは <code>stories</code> です。何も指定しなければ、いつもの画面で開きます。',
        'Without <code>view</code>, the link opens in <code>play</code> (or <code>stories</code> for a story). With nothing specified, the usual screen opens.',
      )}</li>
      <li>${L(
        'クエリ（<code>?e=w001</code>）のほか、ハッシュ（<code>#e=w001</code>）や短いパス（<code>/e/w001</code>、<code>/t/…</code>、<code>/c/…</code>、<code>/s/…</code>）でも書けます。',
        'Besides the query (<code>?e=w001</code>), you can use the hash (<code>#e=w001</code>) or short paths (<code>/e/w001</code>, <code>/t/…</code>, <code>/c/…</code>, <code>/s/…</code>).',
      )}</li>
      <li>${L('出来事の ID は、その出来事を開いたときのアドレスバーに出ます。', 'An event’s ID appears in the address bar when you open it.')}</li>
    </ul>
    <h3>${L('例', 'Examples')}</h3>
    <ul class="doc-examples">
      <li>${link('/?topic=beer-and-ipa')} — ${L('「ビールとIPAの歴史」を再生', 'Play “Beer and IPA”')}</li>
      <li>${link('/?topic=history-of-football')} — ${L('「フットボールの歴史」を再生', 'Play “History of football”')}</li>
      <li>${link('/?topic=trade-history-of-indonesia')} — ${L('「インドネシアの交易史」を再生', 'Play “Trade history of Indonesia”')}</li>
      <li>${link('/?event=bpr01')} — ${L('KANPAI STAND（広告）の出来事を出して再生', 'Play, starting from the KANPAI STAND ad')}</li>
      <li>${link('/e/bpr01')} — ${L('同じ（短いパス）', 'The same, as a short path')}</li>
      <li>${link('/?view=map&coll=ad')} — ${L('広告だけを地図に表示', 'Show only ads on the map')}</li>
      <li>${link('/?view=read&topic=history-of-ai&tab=table')} — ${L('AIの歴史を、読むの年表で', 'History of AI in Read, chronology tab')}</li>
      <li>${link('/?view=filter&c=B&y=1990~2026')} — ${L('ビール・IPA史の1990〜2026年で絞る', 'Filter Beer & IPA to 1990–2026')}</li>
      <li>${link('/?view=stories&story=b-sakoku')} — ${L('読み物を開く', 'Open a story')}</li>
    </ul>`;
}

/** MCP・CLI は有償版の機能で、アカウントのトークンを使う */
const accessNote = () =>
  `<p class="note doc-access">${L(
    'MCP と CLI は有償版（GitHub Sponsors でのご支援）の機能です。使うときは、「アカウントと設定」に表示されるトークン（シークレット）を設定します。いまは準備中で、公開したらこのページからダウンロードできるようにします。',
    'MCP and CLI are paid features (supporting us on GitHub Sponsors). To use them, you set the token (secret) shown in Account and settings. They are in preparation; once released, you will be able to download them from this page.',
  )}</p>`;

/** 本体の「ツール」の説明を、章ごとに分ける（並びは本体の renderTools の順：とは／提供のかたち／道具／進め方／違い／運用） */
function splitTools(html: string): Record<string, string> {
  const out: Record<string, string> = { 'doc-coding': '', 'doc-mcp': '', 'doc-cli': '' };
  if (!html) return out;
  const box = document.createElement('div');
  box.innerHTML = html;
  const secs = [...box.querySelectorAll(':scope > section')];
  const inner = (sec: Element | undefined) => {
    if (!sec) return '';
    const c = sec.cloneNode(true) as Element;
    c.querySelector('h2')?.replaceWith(Object.assign(document.createElement('h3'), { textContent: c.querySelector('h2')?.textContent ?? '' }));
    return c.innerHTML;
  };
  const [about, offer, tools, roadmap, diff, ops] = secs;
  // 2：考え方・先行データとの違い・進め方・運用
  out['doc-coding'] = [about, diff, roadmap, ops].map(inner).join('');
  // MCP・CLI：「提供のかたち」の該当の項目と、道具の表・CLI の例
  const li = (name: string) =>
    [...(offer?.querySelectorAll('li') ?? [])].find((x) => x.querySelector('b')?.textContent?.trim() === name)?.innerHTML ?? '';
  const mcp = li('MCP');
  const cli = li('CLI');
  const toolsCopy = tools?.cloneNode(true) as Element | undefined;
  const cliNote = toolsCopy?.querySelector('p.note');
  const cliNoteHTML = cliNote?.outerHTML ?? '';
  cliNote?.remove();
  toolsCopy?.querySelector('h2')?.replaceWith(
    Object.assign(document.createElement('h4'), { textContent: tools?.querySelector('h2')?.textContent ?? '' }),
  );
  out['doc-mcp'] = (mcp ? `<p>${mcp}</p>` : '') + (toolsCopy?.innerHTML ?? '') + accessNote();
  out['doc-cli'] = (cli ? `<p>${cli}</p>` : '') + cliNoteHTML + accessNote();
  return out;
}

let parts: Record<string, string> = {};
function body(id: string): string {
  if (id === 'doc-url') return urlSection();
  return parts[id] || TBD();
}

export function renderDoc(el: HTMLElement, tools = ''): void {
  parts = splitTools(tools);
  const secs = SECS();
  const toc = secs
    .map(
      (s, i) =>
        `<li><a href="#" data-go="${s.id}">${i + 1}. ${esc(s.title)}</a>${
          s.sub ? `<ul>${s.sub.map((x) => `<li><a href="#" data-go="${x.id}">${esc(x.title)}</a></li>`).join('')}</ul>` : ''
        }</li>`,
    )
    .join('');
  const main = secs
    .map(
      (s, i) =>
        `<section class="doc-sec" id="${s.id}"><h2 class="pt-sub">${i + 1}. ${esc(s.title)}</h2>${
          s.sub
            ? body(s.id) + s.sub.map((x) => `<section class="doc-sec" id="${x.id}"><h3>${esc(x.title)}</h3>${body(x.id)}</section>`).join('')
            : body(s.id)
        }</section>`,
    )
    .join('');
  el.innerHTML = `<header class="pt-head"><h1>${L('文書', 'Docs')}</h1><p class="pt-lead">${L(
    '未来の教科書の使い方と、データ・道具の説明です。',
    'How to use FuturisText, and notes on its data and tools.',
  )}</p></header>
  <nav class="doc-toc" aria-label="${L('目次', 'Contents')}"><ol>${toc}</ol></nav>${main}`;
  el.querySelectorAll<HTMLAnchorElement>('a[data-go]').forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault();
      el.querySelector(`#${a.dataset.go}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
}
