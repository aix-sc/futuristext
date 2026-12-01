/**
 * リンクにマウスを重ねたときの小さなプレビュー。
 *
 * - Wikipedia の記事：Wikipedia 本家の「ページプレビュー」と同じ形（代表画像・題名・冒頭の要約）。
 *   Wikipedia の公式の要約 API（REST の page/summary）をブラウザから直接呼ぶ。こちらには保存しない。
 * - ほかのサイト：サイト名とリンクの文字。LINK_SHOT が設定されていれば、外部の撮影サービスの
 *   スクショの画像を重ねて出す（画像は撮影サービスから直接表示し、こちらには保存しない）。
 * - マウスで操作するときだけ出す（タッチの端末では出さない）。要約は閲覧者のブラウザに7日間だけ置き、次回はすぐ出す。
 */
import { LINK_SHOT } from './config';
import { L } from './i18n';
import { cacheGet, cacheSet } from './lscache';

type Summary = {
  type?: string;
  title?: string;
  extract?: string;
  thumbnail?: { source: string; width: number; height: number };
  content_urls?: { desktop?: { page?: string } };
};
const memo = new Map<string, Promise<Summary | null>>();

function wikiOf(u: URL): { lang: string; title: string } | null {
  const h = u.hostname.match(/^([a-z-]+)\.(?:m\.)?wikipedia\.org$/);
  const p = u.pathname.match(/^\/wiki\/([^#?]+)$/);
  if (!h || !p) return null;
  const title = decodeURIComponent(p[1]);
  // 特別ページ・ファイルなどの名前空間は対象にしない
  if (/^(Special|特別|File|ファイル|Help|ヘルプ|Wikipedia|Category|カテゴリ|Portal|Template|Talk):/i.test(title)) return null;
  return { lang: h[1], title };
}

function summary(lang: string, title: string): Promise<Summary | null> {
  const key = `${lang}:${title}`;
  if (!memo.has(key)) {
    const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}?redirect=true`;
    // 前に出した要約がブラウザに残っていれば、それをすぐ使う（7日で取り直す）
    const hit = cacheGet<Summary | null>(`wp.${key}`, 7);
    memo.set(
      key,
      hit !== undefined
        ? Promise.resolve(hit)
        : fetch(url, { headers: { Accept: 'application/json' } })
            .then(async (r) => {
              // 記事が無い（404）ときは「無い」と覚える。それ以外の失敗は覚えない
              if (r.status === 404) {
                cacheSet(`wp.${key}`, null);
                return null;
              }
              if (!r.ok) return null;
              const j = (await r.json()) as Summary;
              const v: Summary = { type: j.type, title: j.title, extract: j.extract, thumbnail: j.thumbnail };
              cacheSet(`wp.${key}`, v);
              return v;
            })
            .catch(() => null),
    );
  }
  return memo.get(key)!;
}

let box: HTMLElement | null = null;
let timer = 0;
let cur: HTMLAnchorElement | null = null;
/** マウスを重ねて、まだプレビューを出していないリンク */
let pend: HTMLAnchorElement | null = null;

function ensureBox(): HTMLElement {
  if (box) return box;
  box = document.createElement('div');
  box.id = 'ftLinkPv';
  box.className = 'ft-lpv';
  box.setAttribute('role', 'tooltip');
  box.hidden = true;
  // ボックスの上にマウスがある間は閉じない
  box.addEventListener('mouseenter', () => window.clearTimeout(timer));
  box.addEventListener('mouseleave', () => hideSoon());
  document.body.appendChild(box);
  return box;
}

function place(a: HTMLElement): void {
  const b = ensureBox();
  const r = a.getBoundingClientRect();
  const w = Math.min(340, innerWidth - 24);
  b.style.width = `${w}px`;
  b.style.left = `${Math.round(Math.min(Math.max(12, r.left), innerWidth - w - 12))}px`;
  b.hidden = false;
  const h = b.getBoundingClientRect().height;
  const below = r.bottom + 8;
  b.style.top = `${Math.round(below + h > innerHeight - 8 ? Math.max(8, r.top - h - 8) : below)}px`;
}

function hideSoon(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (box) box.hidden = true;
    cur = null;
  }, 180);
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

async function showWiki(a: HTMLAnchorElement, w: { lang: string; title: string }): Promise<void> {
  const s = await summary(w.lang, w.title);
  if (cur !== a) return;
  const b = ensureBox();
  b.replaceChildren();
  if (!s || s.type === 'disambiguation' || !s.extract) {
    showSite(a);
    return;
  }
  b.className = 'ft-lpv ft-lpv-wiki';
  const t = s.thumbnail;
  const portrait = !!t && t.height > t.width;
  if (t) {
    const img = el('img', portrait ? 'ft-lpv-img ft-lpv-side' : 'ft-lpv-img ft-lpv-top');
    img.src = t.source;
    img.width = t.width;
    img.height = t.height;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.onload = () => cur === a && place(a);
    b.append(img);
  }
  b.append(el('strong', 'ft-lpv-title', s.title ?? w.title));
  const ex = s.extract.length > 280 ? `${s.extract.slice(0, 280).replace(/\s+\S*$/, '')}…` : s.extract;
  b.append(el('p', 'ft-lpv-text', ex));
  b.append(el('span', 'ft-lpv-foot', `Wikipedia（${w.lang}）・CC BY-SA 4.0`));
  place(a);
}

function showSite(a: HTMLAnchorElement): void {
  const b = ensureBox();
  b.replaceChildren();
  b.className = 'ft-lpv ft-lpv-site';
  let u: URL;
  try {
    u = new URL(a.href);
  } catch {
    return;
  }
  if (LINK_SHOT) {
    const img = el('img', 'ft-lpv-shot');
    img.src = LINK_SHOT.replace('{url}', u.href);
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.onload = () => cur === a && place(a);
    b.append(img);
  }
  const label = (a.textContent ?? '').replace(/\s+/g, ' ').replace(/↗/g, '').trim();
  if (label) b.append(el('strong', 'ft-lpv-title', label));
  b.append(el('span', 'ft-lpv-foot', `${u.hostname.replace(/^www\./, '')} ・ ${L('新しいタブで開きます', 'Opens in a new tab')}`));
  place(a);
}

/** 対象にするリンク：このサイトの外へのリンク。検索結果のページなど、プレビューに向かないものは除く */
function target(t: EventTarget | null): HTMLAnchorElement | null {
  const a = (t as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || a.closest('#ftLinkPv, #ftMenuBar, .v2bar, #ft-layer')) return null;
  let u: URL;
  try {
    u = new URL(a.href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || u.origin === location.origin) return null;
  if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && /\/(search|images)/.test(u.pathname)) return null;
  if (/youtube\.com$/.test(u.hostname) && u.pathname === '/results') return null;
  return a;
}

export function initLinkPreview(): void {
  if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
  document.addEventListener('mouseover', (e) => {
    const a = target(e.target);
    if (!a) return;
    if (a === cur) {
      window.clearTimeout(timer);
      return;
    }
    window.clearTimeout(timer);
    pend = a;
    timer = window.setTimeout(() => {
      pend = null;
      cur = a;
      const w = wikiOf(new URL(a.href));
      if (w) void showWiki(a, w);
      else showSite(a);
    }, 350);
  });
  document.addEventListener('mouseout', (e) => {
    const a = target(e.target);
    if (a && !a.contains(e.relatedTarget as Node | null)) hideSoon();
  });
  // スクロールやクリックで閉じる
  const hide = () => {
    window.clearTimeout(timer);
    if (box) box.hidden = true;
    cur = null;
    pend = null;
  };
  // リンクを含む部分がスクロールしたときだけ閉じる（地図や見出しの帯の自動スクロールでは閉じない）
  document.addEventListener(
    'scroll',
    (e) => {
      const t = e.target;
      const a = cur ?? pend;
      if (a && (t === document || (t instanceof Node && t.contains(a)))) hide();
    },
    true,
  );
  document.addEventListener('mousedown', (e) => {
    if (!box?.contains(e.target as Node)) hide();
  });
}
