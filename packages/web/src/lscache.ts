/**
 * 閲覧者のブラウザの中だけに置く、小さなキャッシュ（localStorage）。
 * 一度調べた結果（Wikidata の識別子・Wikipedia の要約など）を次回すぐ出すために使う。サーバーには何も送らない。
 * 画像そのものは置かない（画像はブラウザの通常のキャッシュに任せる）。期限が過ぎたものと、古いものから消す。
 */
const PREFIX = 'ft.c.';
const MAX = 400;
const DAY = 24 * 60 * 60 * 1000;

type Entry<T> = { t: number; v: T };

export function cacheGet<T>(key: string, maxAgeDays: number): T | undefined {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return undefined;
    const e = JSON.parse(raw) as Entry<T>;
    if (Date.now() - e.t > maxAgeDays * DAY) {
      localStorage.removeItem(PREFIX + key);
      return undefined;
    }
    return e.v;
  } catch {
    return undefined;
  }
}

export function cacheSet<T>(key: string, v: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ t: Date.now(), v }));
    prune();
  } catch {
    // いっぱいのときは古いものを半分消して、もう一度だけ試す
    try {
      prune(MAX / 2);
      localStorage.setItem(PREFIX + key, JSON.stringify({ t: Date.now(), v }));
    } catch {
      /* 保存できない環境 */
    }
  }
}

function prune(keep = MAX): void {
  const keys: [string, number][] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith(PREFIX)) continue;
    try {
      keys.push([k, (JSON.parse(localStorage.getItem(k) ?? '{}') as Entry<unknown>).t ?? 0]);
    } catch {
      keys.push([k, 0]);
    }
  }
  if (keys.length <= keep) return;
  keys.sort((a, b) => a[1] - b[1]);
  keys.slice(0, keys.length - keep).forEach(([k]) => localStorage.removeItem(k));
}
