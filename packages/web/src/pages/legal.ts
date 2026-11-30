import { marked } from 'marked';
import { LEGAL_RAW_BASE } from '../config';
import { lang } from '../i18n';
import '../styles/pages.scss';

/**
 * /terms /privacy /tokushoho を、GitHub で版管理している Markdown（legal/）から毎回読んで表示する。
 * GitHub から読めないときは、デプロイ時に同梱した写し（/legal/）を使う。
 */
const DOCS = {
  terms: { file: 'TERMS', ja: '利用規約', en: 'Terms of Service' },
  privacy: { file: 'PRIVACY', ja: '個人情報保護方針', en: 'Privacy Policy' },
  tokushoho: { file: 'TOKUSHOHO', ja: '特定商取引法に基づく表示', en: 'Commercial Disclosure' },
} as const;
type Key = keyof typeof DOCS;

const en = lang() === 'en';
const T = (ja: string, e: string) => (en ? e : ja);
const path = location.pathname.replace(/^\/|\.html$/g, '');
const key: Key = (path in DOCS ? path : new URLSearchParams(location.search).get('doc') || 'terms') as Key;
const meta = DOCS[key] ?? DOCS.terms;
const file = `${meta.file}${en ? '.en' : ''}.md`;
const $ = (id: string) => document.getElementById(id) as HTMLElement;
document.documentElement.lang = en ? 'en' : 'ja';

async function load(url: string): Promise<string> {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(String(r.status));
  return r.text();
}

/** 見出しの id（日本語の見出しでも安定するよう、番号を付ける） */
const slug = (i: number) => `s${i + 1}`;

function chrome(): void {
  $('brand').textContent = T('未来の教科書', 'FuturisText');
  $('nav').setAttribute('aria-label', T('文書', 'Documents'));
  $('toc').setAttribute('aria-label', T('目次', 'Contents'));
  $('nav').innerHTML = (Object.keys(DOCS) as Key[])
    .map((k) => `<a href="/${k}${en ? '?lang=en' : ''}"${k === key ? ' aria-current="page"' : ''}>${en ? DOCS[k].en : DOCS[k].ja}</a>`)
    .join('');
  const sw = $('langSw') as HTMLAnchorElement;
  sw.textContent = en ? '日本語' : 'English';
  sw.href = `/${key}?lang=${en ? 'ja' : 'en'}`;
  $('foot').innerHTML =
    `<span>${T('運営：個人事業主 高橋雄介（屋号：AERODYNAMIC）', 'Operated by Yusuke Takahashi (AERODYNAMIC)')}</span>` +
    `<a href="/contact${en ? '?lang=en' : ''}">${T('お問い合わせ', 'Contact')}</a>` +
    `<a href="https://github.com/aix-sc/futuristext/commits/main/legal/${file}" target="_blank" rel="noopener">${T('改定の履歴（GitHub）', 'Revision history (GitHub)')}</a>`;
}

/** 最後に改定した日（GitHub のコミット）。取れないときは表示しない */
async function lastUpdated(): Promise<string | null> {
  try {
    const r = await fetch(`https://api.github.com/repos/aix-sc/futuristext/commits?path=legal/${file}&per_page=1`);
    if (!r.ok) return null;
    const c = (await r.json()) as { commit?: { committer?: { date?: string } } }[];
    const d = c[0]?.commit?.committer?.date;
    return d ? new Date(d).toLocaleDateString(en ? 'en-US' : 'ja-JP', { year: 'numeric', month: 'long', day: 'numeric' }) : null;
  } catch {
    return null;
  }
}

(async () => {
  chrome();
  let md = '';
  let fromGithub = true;
  try {
    md = await load(LEGAL_RAW_BASE + file);
  } catch {
    fromGithub = false;
    md = await load('/legal/' + file).catch(() => `# ${T('見つかりません', 'Not found')}`);
  }
  const el = $('doc');
  el.innerHTML = await marked.parse(md, { gfm: true });

  // 表は横にはみ出さないよう包む。外部リンクは別タブで開く
  el.querySelectorAll('table').forEach((t) => {
    const w = document.createElement('div');
    w.className = 'lg-table';
    t.replaceWith(w);
    w.appendChild(t);
  });
  el.querySelectorAll<HTMLAnchorElement>('a[href^="http"]').forEach((a) => {
    a.target = '_blank';
    a.rel = 'noopener';
  });

  // 目次と見出しのリンク
  const hs = [...el.querySelectorAll('h2')];
  hs.forEach((h, i) => {
    h.id = slug(i);
    const a = document.createElement('a');
    a.className = 'lg-anchor';
    a.href = '#' + h.id;
    a.setAttribute('aria-label', T('この見出しへのリンク', 'Link to this section'));
    a.textContent = '#';
    h.appendChild(a);
  });
  $('toc').innerHTML = hs.length
    ? `<p class="lg-toc-h">${T('目次', 'Contents')}</p><ol>${hs
        .map((h) => `<li><a href="#${h.id}">${(h.firstChild?.textContent ?? '').trim()}</a></li>`)
        .join('')}</ol>`
    : '';
  $('toc').hidden = !hs.length;

  // 題名の下に、版の情報
  const h1 = el.querySelector('h1');
  if (h1) {
    document.title = `${h1.textContent} ・ ${T('未来の教科書', 'FuturisText')}`;
    const p = document.createElement('p');
    p.className = 'lg-meta';
    p.textContent = fromGithub ? T('GitHub で版を管理している最新の文面です。', 'The latest text, version-controlled on GitHub.') : T('同梱の写しを表示しています。', 'Showing the bundled copy.');
    h1.after(p);
    lastUpdated().then((d) => {
      if (d) p.textContent = `${T('最終改定：', 'Last revised: ')}${d} ・ ${p.textContent}`;
    });
  }
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
})();
