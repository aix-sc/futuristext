import { marked } from 'marked';
import { LEGAL_RAW_BASE } from '../config';
import { lang } from '../i18n';
import '../styles/pages.scss';

/** /terms /privacy /tokushoho を、GitHub で版管理している Markdown から表示する。読めないときは同梱の写しを使う */
const DOCS: Record<string, string> = { terms: 'TERMS', privacy: 'PRIVACY', tokushoho: 'TOKUSHOHO' };
const path = location.pathname.replace(/^\/|\.html$/g, '');
const key = path in DOCS ? path : new URLSearchParams(location.search).get('doc') || 'terms';
const base = DOCS[key] ?? 'TERMS';
const file = `${base}${lang() === 'en' ? '.en' : ''}.md`;
const el = document.getElementById('doc') as HTMLElement;
document.documentElement.lang = lang();

async function load(url: string): Promise<string> {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(String(r.status));
  return r.text();
}

(async () => {
  let md = '';
  try {
    md = await load(LEGAL_RAW_BASE + file);
  } catch {
    md = await load('/legal/' + file).catch(() => '# Not found');
  }
  const html = await marked.parse(md);
  const other = lang() === 'en' ? '日本語' : 'English';
  const otherLang = lang() === 'en' ? 'ja' : 'en';
  el.innerHTML =
    `<p class="ft-back"><a href="/">← ${lang() === 'en' ? 'FuturisText' : '未来の教科書'}</a> ・ <a href="?lang=${otherLang}">${other}</a></p>` +
    html +
    `<p class="ft-small"><a href="https://github.com/aix-sc/futuristext/commits/main/legal/${file}" target="_blank" rel="noopener">${lang() === 'en' ? 'Revision history (GitHub)' : '改定の履歴（GitHub）'}</a></p>`;
  const h1 = el.querySelector('h1');
  if (h1) document.title = `${h1.textContent} ・ ${lang() === 'en' ? 'FuturisText' : '未来の教科書'}`;
})();
