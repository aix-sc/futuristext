/**
 * 詳細カードのプレビュー（埋め込み）。
 *
 * - 映画・音楽・古典・文学：Wikidata に登録された公式の識別子（YouTube の動画 ID・Spotify の曲／アルバム ID・
 *   Internet Archive の ID）があれば、その提供元のプレーヤーを埋め込む。動画や音声はこのサイトに保存しない。
 *   プレーヤーは詳細カードを開いたときに表示する（自動では再生しない。YouTube は Cookie を使わない埋め込み）。
 * - そのほかの出来事：日本語版（なければ英語版）Wikipedia に同じ題名の記事があり、その Wikidata の項目に
 *   画像（P18。Wikimedia Commons の自由なライセンスの画像だけが入る）があれば、Commons から直接表示する。
 *   作者とライセンスが取れないときは出さない。
 * - 調べた結果（識別子・画像の URL・作者とライセンス）は、閲覧者のブラウザに7日間だけ置き、次回はすぐ出す。
 *   動画・音声・画像そのものは保存しない（画像はブラウザの通常のキャッシュに任せる）。
 */
import { L } from './i18n';
import { cacheGet, cacheSet } from './lscache';

type Meta = { type?: string; wiki?: string } | null;
export type Detail = { id: string; title: string; titleEn: string | null; t: number; subs: string[]; meta: Meta };
type Snak = { datavalue?: { value: unknown } };
type Claim = { rank?: string; mainsnak: Snak; qualifiers?: Record<string, Snak[]> };
type Entity = { id: string; claims?: Record<string, Claim[]>; missing?: string };
type Player = { kind: 'youtube' | 'spotify-track' | 'spotify-album' | 'archive'; id: string; trailer?: boolean };
type Image = { thumb: string; page: string; artist: string; license: string; w: number; h: number };
type Found = { qid: string; players: Player[]; image: Image | null } | null;

const WD = 'https://www.wikidata.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const memo = new Map<string, Promise<Found>>();

/** Wikidata の値（非推奨の値は除き、優先の値を先に） */
function values(e: Entity, p: string): { v: string; c: Claim }[] {
  const list = (e.claims?.[p] ?? []).filter((c) => c.rank !== 'deprecated');
  list.sort((a, b) => (b.rank === 'preferred' ? 1 : 0) - (a.rank === 'preferred' ? 1 : 0));
  return list
    .map((c) => ({ v: c.mainsnak.datavalue?.value, c }))
    .filter((x): x is { v: string; c: Claim } => typeof x.v === 'string' && !!x.v);
}
const itemIds = (e: Entity, p: string): string[] =>
  (e.claims?.[p] ?? [])
    .map((c) => (c.mainsnak.datavalue?.value as { id?: string } | undefined)?.id)
    .filter((x): x is string => !!x);

/** 通信に失敗したときは例外にする（失敗した結果をブラウザのキャッシュに残さないため） */
async function getJSON<T>(url: string): Promise<T | null> {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** Wikipedia の記事（言語と題名）から、Wikidata の項目を引く。記事が無ければ null */
async function entityFor(site: string, title: string): Promise<Entity | null> {
  const q = new URLSearchParams({
    action: 'wbgetentities',
    sites: site,
    titles: title,
    props: 'claims',
    redirects: 'yes',
    format: 'json',
    origin: '*',
  });
  const d = await getJSON<{ entities?: Record<string, Entity> }>(`${WD}?${q}`);
  const e = Object.values(d?.entities ?? {})[0];
  return e && !('missing' in e) && /^Q\d+$/.test(e.id) ? e : null;
}

function wikiTitle(url: string): { site: string; title: string } | null {
  try {
    const u = new URL(url);
    const m = u.hostname.match(/^([a-z-]+)\.(m\.)?wikipedia\.org$/);
    const p = u.pathname.match(/^\/wiki\/(.+)$/);
    if (!m || !p) return null;
    return { site: `${m[1].replace(/-/g, '_')}wiki`, title: decodeURIComponent(p[1]).replace(/_/g, ' ') };
  } catch {
    return null;
  }
}

const stripTags = (h: string) => {
  const d = document.createElement('div');
  d.innerHTML = h;
  return (d.textContent ?? '').replace(/\s+/g, ' ').trim();
};

/** Commons の画像の縮小版と、作者・ライセンス */
async function commonsImage(file: string): Promise<Image | null> {
  const q = new URLSearchParams({
    action: 'query',
    titles: `File:${file}`,
    prop: 'imageinfo',
    iiprop: 'url|size|extmetadata',
    iiurlwidth: '640',
    format: 'json',
    origin: '*',
  });
  type II = {
    thumburl?: string;
    thumbwidth?: number;
    thumbheight?: number;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string }>;
  };
  const d = await getJSON<{ query?: { pages?: Record<string, { imageinfo?: II[] }> } }>(`${COMMONS}?${q}`);
  const ii = Object.values(d?.query?.pages ?? {})[0]?.imageinfo?.[0];
  const md = ii?.extmetadata ?? {};
  const license = stripTags(md.LicenseShortName?.value ?? '');
  const artist = stripTags(md.Artist?.value ?? '') || stripTags(md.Credit?.value ?? '');
  if (!ii?.thumburl || !ii.descriptionurl || !license) return null;
  return {
    thumb: ii.thumburl,
    page: ii.descriptionurl,
    artist,
    license,
    w: ii.thumbwidth ?? 640,
    h: ii.thumbheight ?? 480,
  };
}

const TRAILER = 'Q622550';
const DISAMBIG = ['Q4167410', 'Q13406463', 'Q22808320']; // 曖昧さ回避・一覧

async function lookup(d: Detail): Promise<Found> {
  const type = d.meta?.type ?? null;
  let e: Entity | null = null;
  const w = d.meta?.wiki ? wikiTitle(d.meta.wiki) : null;
  if (w) e = await entityFor(w.site, w.title);
  else if (!type) {
    // 出来事：題名がそのまま記事名になっているときだけ（似た題名の別の記事は使わない）
    const ja = d.title.replace(/[『』「」《》]/g, '').trim();
    e = ja ? await entityFor('jawiki', ja) : null;
    if (!e && d.titleEn) e = await entityFor('enwiki', d.titleEn.trim());
    if (e && itemIds(e, 'P31').some((x) => DISAMBIG.includes(x))) e = null;
  }
  if (!e) return null;

  const players: Player[] = [];
  if (type === 'music') {
    values(e, 'P2207').slice(0, 1).forEach((x) => players.push({ kind: 'spotify-track', id: x.v }));
    if (!players.length) values(e, 'P2205').slice(0, 1).forEach((x) => players.push({ kind: 'spotify-album', id: x.v }));
  }
  if (type === 'film' || type === 'music' || type === 'lit') {
    const yt = values(e, 'P1651');
    // 映画は予告編を先に
    yt.sort((a, b) => Number(isTrailer(b.c)) - Number(isTrailer(a.c)));
    yt.slice(0, 1).forEach((x) => players.push({ kind: 'youtube', id: x.v, trailer: isTrailer(x.c) }));
    values(e, 'P724').slice(0, 1).forEach((x) => players.push({ kind: 'archive', id: x.v }));
  }
  // 絵画は収録済みの画像を出しているので、画像は足さない
  let image: Image | null = null;
  if (type !== 'painting' && !players.length) {
    const f = values(e, 'P18')[0]?.v;
    if (f) image = await commonsImage(f);
  }
  return players.length || image ? { qid: e.id, players, image } : null;
}
const isTrailer = (c: Claim) =>
  (c.qualifiers?.P3831 ?? []).some((q) => (q.datavalue?.value as { id?: string } | undefined)?.id === TRAILER);

/* ───────── 表示 ───────── */

const SAFE_ID = /^[A-Za-z0-9_.-]+$/;
function playerSrc(p: Player): string | null {
  if (!SAFE_ID.test(p.id)) return null;
  if (p.kind === 'youtube') return `https://www.youtube-nocookie.com/embed/${p.id}?rel=0`;
  if (p.kind === 'spotify-track') return `https://open.spotify.com/embed/track/${p.id}?utm_source=generator`;
  if (p.kind === 'spotify-album') return `https://open.spotify.com/embed/album/${p.id}?utm_source=generator`;
  return `https://archive.org/embed/${encodeURIComponent(p.id)}`;
}
function playerLabel(p: Player): string {
  if (p.kind === 'youtube') return p.trailer ? L('予告編を再生（YouTube）', 'Play the trailer (YouTube)') : L('動画を再生（YouTube）', 'Play the video (YouTube)');
  if (p.kind === 'archive') return L('Internet Archive で再生', 'Play on Internet Archive');
  return L('試聴する（Spotify）', 'Listen (Spotify)');
}

function render(box: HTMLElement, f: NonNullable<Found>, d: Detail): void {
  box.innerHTML = '';
  for (const p of f.players) {
    const src = playerSrc(p);
    if (!src) continue;
    const wrap = document.createElement('div');
    wrap.className = `ft-pv ft-pv-${p.kind}`;
    const fr = document.createElement('iframe');
    fr.src = src;
    fr.title = `${playerLabel(p)} — ${d.title}`;
    fr.loading = 'lazy';
    fr.allow = 'clipboard-write; encrypted-media; fullscreen; picture-in-picture';
    fr.allowFullscreen = true;
    fr.referrerPolicy = 'strict-origin-when-cross-origin';
    wrap.append(fr);
    box.append(wrap);
  }
  if (f.image) {
    const im = f.image;
    const fig = document.createElement('figure');
    fig.className = 'ft-pv-fig';
    const img = document.createElement('img');
    img.src = im.thumb;
    img.width = im.w;
    img.height = im.h;
    img.alt = d.title;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => {
      fig.remove();
      box.hidden = !box.childElementCount;
    };
    const cap = document.createElement('figcaption');
    const a = document.createElement('a');
    a.href = im.page;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'Wikimedia Commons';
    cap.append(
      document.createTextNode(`${L('関連画像', 'Related image')}${im.artist ? ` · ${im.artist}` : ''} · ${im.license} · `),
      a,
    );
    fig.append(img, cap);
    box.append(fig);
  }
  if (f.players.length) {
    const n = document.createElement('p');
    n.className = 'ft-pv-note';
    n.textContent = L(
      '提供元（YouTube・Spotify など）のプレーヤーを埋め込んでいます。動画や音声は、このサイトには保存していません。',
      'This is the provider’s own player (YouTube, Spotify, etc.). No video or audio is stored on this site.',
    );
    box.append(n);
  }
}

/** 詳細カードを開くたびに、プレビューを差し込む */
export function watchDetail(getDetail: () => Detail | null): void {
  const det = document.getElementById('detail');
  if (!det) return;
  let busy = false;
  const run = () => {
    if (busy || det.hidden) return;
    const d = getDetail();
    const body = det.querySelector<HTMLElement>('.body');
    if (!d || !body) return;
    const old = body.querySelector<HTMLElement>('.ft-preview');
    if (old && old.dataset.id === d.id) return;
    busy = true;
    const box = document.createElement('div');
    box.className = 'ft-preview';
    box.dataset.id = d.id;
    box.hidden = true;
    const anchor = body.querySelector('.med-yt, .med-fig, .med-lit');
    if (anchor) anchor.before(box);
    else body.prepend(box);
    busy = false;
    const key = d.id;
    if (!memo.has(key)) {
      // 前に調べた結果がブラウザに残っていれば、それをすぐ使う（7日で調べ直す）
      const hit = cacheGet<Found>(`pv.${key}`, 7);
      memo.set(
        key,
        hit !== undefined
          ? Promise.resolve(hit)
          : lookup(d)
              .then((f) => {
                cacheSet(`pv.${key}`, f);
                return f;
              })
              .catch(() => null),
      );
    }
    void memo.get(key)!.then((f) => {
      if (!f || !box.isConnected) return;
      render(box, f, d);
      box.hidden = !box.childElementCount;
    });
  };
  new MutationObserver(run).observe(det, { childList: true, attributes: true, attributeFilter: ['hidden'] });
}
