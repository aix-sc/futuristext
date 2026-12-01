/**
 * URL で表示を指定する（ダイレクトリンク）と、今の表示を URL に書く。
 *
 * 書き方（クエリ ?…、ハッシュ #…、短いパスのどれでもよい。キーは長い名前と1文字の略記のどちらでもよい）
 *   view  | v : play（見る・再生）／filter（絞る）／read（読む）／stories（読み物）／ask（訊く）／map（地図だけ）
 *   event | e : 出来事・作品の ID（例 w001、v2001）
 *   topic | t : プリセット。英語名から作る名前（例 history-of-ai）、または p0 のようなキー。
 *               単語の一部でも、1つに決まれば使える（例 beer-ipa、beer_and_ipa）
 *   coll  | c : データコレクション。1文字の記号（大文字・小文字を区別。例 B、J,W）か英語名（例 beer-ipa、japan）。ad は広告（PR）だけ
 *   years | y : 年の範囲（例 1940~1950、-3000~500。紀元前は負の数。区切りは ~ か ,）
 *   story | s : 読み物の ID（例 b-sakoku）
 *   tab       : 読むのタブ（ov 概説／table 年表／fig 図／qa／calc／export／eval）
 * 短いパス：/e/<出来事>、/t/<プリセット>、/c/<コレクション>、/s/<読み物>
 * view を書かないときは play（再生）。ただし読み物を指定したときは stories。何も指定しなければ、いつもの画面。
 *
 * 例：/?event=w001（その出来事で再生）、/e/w001、/#e=w001、/?view=read&topic=history-of-ai&tab=table、/?c=B&y=1990~2026
 */

type Preset = { key: string; ja: string; en: string };
type Coll = { k: string; ja: string; en: string };
type Current = {
  sel: string | null;
  preset: string | null;
  ss: boolean;
  story: string | null;
  chat: boolean;
  q: boolean;
  v: boolean;
  tab: string | null;
  subs: string[];
  t0: number;
  t1: number;
  def: { subs: string[]; t0: number; t1: number };
  ad: boolean;
};
type App = {
  presets: () => Preset[];
  collections: () => Coll[];
  applyTopic: (k: string) => void;
  setFilter: (o: { subs?: string[]; t0?: number; t1?: number; ad?: boolean }) => void;
  select: (id: string) => boolean;
  play: (id?: string) => void;
  panel: (k: 'q' | 'v') => void;
  stories: (id?: string) => void;
  ask: () => void;
  tab: (t: string) => void;
  current: () => Current;
  events: () => { id: string }[];
};
const w = window as unknown as { __ftApp?: Partial<App>; __ftOnState?: () => void };

const VIEWS = ['play', 'filter', 'read', 'stories', 'ask', 'map'] as const;
type View = (typeof VIEWS)[number];
const VIEW_ALIAS: Record<string, View> = { watch: 'play', see: 'play', q: 'filter', list: 'read', story: 'stories', chat: 'ask' };
const KEYS: Record<string, string> = { v: 'view', e: 'event', t: 'topic', c: 'coll', y: 'years', s: 'story' };
const OURS = ['view', 'event', 'topic', 'coll', 'years', 'story', 'tab', ...Object.keys(KEYS)];

export const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
const STOP = new Set(['history', 'of', 'the', 'and', 'a', 'in', 'on']);
const words = (s: string) => slug(s.replace(/_/g, '-')).split('-').filter((x) => x && !STOP.has(x));

/** URL から指定を読む（パス → クエリ → ハッシュの順に重ねる） */
function readParams(): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v: string) => {
    const key = KEYS[k] ?? k;
    if (v !== '') out[key] = v;
  };
  const m = location.pathname.match(/^\/([etcs])\/([^/]+)\/?$/);
  if (m) put(m[1], decodeURIComponent(m[2]));
  new URLSearchParams(location.search).forEach((v, k) => put(k, v));
  if (location.hash.includes('=')) new URLSearchParams(location.hash.slice(1)).forEach((v, k) => put(k, v));
  return out;
}

function findTopic(q: string, list: Preset[]): Preset | undefined {
  const exact = list.find((p) => p.key === q || slug(p.en) === slug(q) || p.ja === q);
  if (exact) return exact;
  const want = words(q);
  if (!want.length) return undefined;
  const hits = list.filter((p) => {
    const have = new Set(words(p.en));
    return want.every((x) => have.has(x));
  });
  return hits.length === 1 ? hits[0] : undefined;
}

function findColls(q: string, list: Coll[]): string[] {
  const out: string[] = [];
  for (const part of q.split(/[,+\s]+/).filter(Boolean)) {
    const byKey = list.find((c) => c.k === part);
    const bySlug = byKey ?? list.find((c) => slug(c.en) === slug(part) || c.ja === part);
    const c =
      bySlug ??
      (() => {
        const want = words(part);
        const hits = list.filter((x) => {
          const have = new Set(words(x.en));
          return want.length && want.every((y) => have.has(y));
        });
        return hits.length === 1 ? hits[0] : undefined;
      })();
    if (c) out.push(c.k);
  }
  return out;
}

function parseYears(s: string): [number | undefined, number | undefined] {
  const m = s.match(/^(-?\d+)?\s*(?:,|~|〜|\.\.|_)\s*(-?\d+)?$/) ?? s.match(/^(-?\d+)$/);
  if (!m) return [undefined, undefined];
  const a = m[1] != null ? parseInt(m[1], 10) : undefined;
  const b = m[2] != null ? parseInt(m[2], 10) : a;
  return [a, b];
}

let syncing = false;

function apply(app: App): void {
  const p = readParams();
  const has = ['event', 'topic', 'coll', 'years', 'story'].some((k) => p[k]);
  const raw = (p.view ?? '').toLowerCase();
  const view: View | null = (VIEWS as readonly string[]).includes(raw)
    ? (raw as View)
    : VIEW_ALIAS[raw] ?? (has || raw ? (p.story ? 'stories' : 'play') : null);
  if (!view) return;

  if (p.topic) {
    const t = findTopic(p.topic, app.presets());
    if (t) app.applyTopic(t.key);
  } else if (p.coll || p.years) {
    const parts = (p.coll ?? '').split(/[,+\s]+/).filter(Boolean);
    const ad = parts.some((x) => /^(ad|ads|pr)$/i.test(x));
    const rest = parts.filter((x) => !/^(ad|ads|pr)$/i.test(x)).join(',');
    const subs = rest ? findColls(rest, app.collections()) : undefined;
    const [t0, t1] = p.years ? parseYears(p.years) : [undefined, undefined];
    app.setFilter({ subs, t0, t1, ad });
  }
  const ev = p.event && app.events().some((x) => x.id === p.event) ? p.event : undefined;

  if (view === 'play') {
    app.play(ev);
    return;
  }
  if (ev) app.select(ev);
  if (view === 'filter') app.panel('q');
  else if (view === 'read') {
    app.panel('v');
    if (p.tab) setTimeout(() => app.tab(p.tab), 300);
  } else if (view === 'stories') app.stories(p.story);
  else if (view === 'ask') app.ask();
}

/** 今の表示を URL に書く（履歴は増やさない） */
function write(app: App): void {
  if (!syncing) return;
  let c: Current;
  try {
    c = app.current();
  } catch {
    return;
  }
  const u = new URL(location.href);
  OURS.forEach((k) => u.searchParams.delete(k));
  if (u.hash.includes('=')) u.hash = '';
  const view: View | null = c.ss
    ? 'play'
    : c.story !== null
      ? 'stories'
      : c.chat
        ? 'ask'
        : c.v
          ? 'read'
          : c.q
            ? 'filter'
            : c.sel ||
                (c.preset && /^p\d+$/.test(c.preset)) ||
                c.t0 !== c.def.t0 ||
                c.t1 !== c.def.t1 ||
                c.ad ||
                [...c.subs].sort().join('') !== [...c.def.subs].sort().join('')
              ? 'map'
              : null;
  if (view) {
    u.searchParams.set('view', view);
    const p = c.preset && !/^[ri]\d/.test(c.preset) ? app.presets().find((x) => x.key === c.preset) : undefined;
    if (p) u.searchParams.set('topic', p.en ? slug(p.en) : p.key);
    else {
      // プリセットでないときは、コレクションと年の範囲を既定から変えていれば書く
      const subs = [...c.subs].sort().join('');
      if (c.ad) u.searchParams.set('coll', 'ad');
      else if (subs && subs !== [...c.def.subs].sort().join('')) u.searchParams.set('coll', [...c.subs].join(','));
      if (c.t0 !== c.def.t0 || c.t1 !== c.def.t1) u.searchParams.set('years', `${c.t0}~${c.t1}`);
    }
    if (c.sel && view !== 'stories') u.searchParams.set('event', c.sel);
    if (view === 'stories' && c.story) u.searchParams.set('story', c.story);
    if (view === 'read' && c.tab) u.searchParams.set('tab', c.tab);
  }
  const next = '/' + (u.search ? u.search : '') + u.hash;
  if (next !== location.pathname + location.search + location.hash) {
    try {
      history.replaceState(history.state, '', next);
    } catch {
      /* URL を書き換えられない環境 */
    }
  }
}

export function initDeepLink(): void {
  let tries = 0;
  const ready = () => {
    const app = w.__ftApp as App | undefined;
    const ok = !!app?.presets && !!document.querySelector('#presets .preset');
    if (!ok) {
      if (++tries < 100) setTimeout(ready, 150);
      return;
    }
    try {
      apply(app);
    } catch {
      /* 指定が読めなくても、いつもの画面で開く */
    }
    // 開いた直後の書き換えが落ち着いてから、URL を表示に合わせ始める
    setTimeout(() => {
      syncing = true;
      let t = 0;
      const soon = () => {
        window.clearTimeout(t);
        t = window.setTimeout(() => write(app), 300);
      };
      w.__ftOnState = soon;
      soon();
      const mo = new MutationObserver(soon);
      mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      const pre = document.getElementById('presets');
      if (pre) mo.observe(pre, { subtree: true, attributes: true, attributeFilter: ['class'] });
      ['storyPanel', 'chat'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) mo.observe(el, { attributes: true, attributeFilter: ['hidden'] });
      });
      document.addEventListener('click', (e) => {
        if ((e.target as Element | null)?.closest?.('.tabs button, #storyBody')) soon();
      });
    }, 1500);
  };
  ready();
}
