/**
 * 教科書の本体（app/mirai.html）の上に重ねる層。
 * - 本体が claude.ai で使っていた window.claude.use(...) を、Firebase の実装に差し替える
 * - サインアップの案内・電話番号認証・オンボーディング・サインイン・アカウント
 * - 「ツール」「AIに質問する」「PRを含めない」を有償版に限る。「申請」タブを提携先のダッシュボードにする
 * - 共有データベースは Firestore（appdb.ts）。claude.ai から移した出来事・評価・アイディアなどを読み書きする
 */
import { createApp, watch } from 'vue';
import { httpsCallable } from 'firebase/functions';
import Overlay from './components/Overlay.vue';
import Dashboard from './components/Dashboard.vue';
import AccountPanel from './components/AccountPanel.vue';
import { auth, fns, track } from './firebase';
import { appDb } from './appdb';
import { assetsShim, mcpShim } from './services';
import { CTA_DELAY_MS, LINKS } from './config';
import { initAuth, isAdmin, isOnboarded, isPaid, open, partnerRoles, photoURL, state, whenReady } from './store';
import { L, appLang, lang, setOverlayLang } from './i18n';
import { type Detail, watchDetail } from './preview';
import { initLinkPreview } from './linkpreview';
import { ensureLayerSettings } from './settings';
import { initDeepLink } from './deeplink';
import { renderDoc } from './doc';
import './styles/layer.scss';

type Resolver = (name: string, value: unknown) => void;
/** 本体が公開版の層のために出している窓口（scripts/assemble.mjs で本体に足している） */
type AppBridge = {
  lang: () => string;
  unlockAdmin: () => void;
  resetNoPr: () => void;
  showPanelTab: (t: string) => void;
  rebuildChrono: () => void;
  detail: () => Detail | null;
};
const w = window as unknown as {
  __ftChDesc?: () => boolean;
  __ftChPaint?: () => void;
  __ftResolve?: Resolver;
  __ftApp?: AppBridge;
  __ftOpenLegal?: (doc: string) => void;
};
const resolve: Resolver = (n, v) => w.__ftResolve?.(n, v);

/* ───────── window.claude の差し替え ───────── */

// 共有データベースは Firestore に置き換える。コネクタ（Google Sheets・Gmail・アプリ内ブラウザ）と
// アセットは claude.ai だけの機能なので、公開版では使わない（本体は null を受けて機能を隠す）
resolve('db', appDb);
resolve('mcp', mcpShim);
resolve('assets', assetsShim);

// レポートの保存：ブラウザのダウンロードで代替
resolve('downloads', {
  save: async ({ filename, data }: { filename: string; data: Blob | string }) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
    return { ok: true };
  },
});

type SampleOpts = { onText?: (x: { text: string; delta: string }) => void; signal?: AbortSignal };
const mapError = (e: unknown) => {
  const code = (e as { code?: string })?.code ?? '';
  const msg = (e as { message?: string })?.message ?? '';
  if (code.endsWith('failed-precondition')) return { code: 'upgrade_required' };
  if (code.endsWith('permission-denied')) return { code: 'age_restricted' };
  if (code.endsWith('resource-exhausted')) return { code: 'rate_limited' };
  if (code.endsWith('unauthenticated')) return { code: 'session_expired' };
  if (msg.includes('prompt_too_large')) return { code: 'prompt_too_large' };
  if (msg.includes('empty_completion')) return { code: 'empty_completion' };
  return { code: 'network', message: msg };
};
const AI_NOTICE_KEY = 'ft.aiNoticeSeen';
function gate(): void {
  if (!state.user || !isOnboarded() || !isPaid()) {
    state.upgradeReason = 'ai';
    open('upgrade');
    throw { code: 'upgrade_required' };
  }
  // AI と話していることを、はじめて使うときに必ず知らせる（Anthropic の利用ポリシーの条件）
  let seen = false;
  try {
    seen = localStorage.getItem(AI_NOTICE_KEY) === '1';
    localStorage.setItem(AI_NOTICE_KEY, '1');
  } catch {
    /* 保存できない環境では毎回知らせる */
  }
  if (!seen) {
    state.notice = L(
      'これから答えるのは AI（Anthropic 社の Claude）です。人ではありません。AI の答えには誤りが含まれることがあるので、大切なことは出典で確かめてください。',
      'The answers come from an AI (Claude by Anthropic), not a person. AI answers can contain mistakes, so check important points against the sources.',
    );
    open('notice');
  }
}
async function ask(input: unknown, json: boolean): Promise<string> {
  track('ask_ai', { json });
  try {
    const r = await httpsCallable<{ input: unknown; json: boolean }, { text: string }>(fns, 'ask', { timeout: 70000 })({ input, json });
    return r.data.text;
  } catch (e) {
    const m = mapError(e);
    if (m.code === 'upgrade_required' || m.code === 'age_restricted') {
      state.upgradeReason = 'ai';
      open('upgrade');
    }
    throw m;
  }
}
const sample = Object.assign(
  async (input: unknown, opts: SampleOpts = {}) => {
    gate();
    const text = await ask(input, false);
    opts.onText?.({ text, delta: text });
    return { text, truncated: false };
  },
  {
    json: async (input: unknown) => {
      gate();
      const text = await ask(input, true);
      try {
        return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      } catch {
        throw { code: 'invalid_json' };
      }
    },
    limits: async () => ({ images: false }),
  },
);
resolve('sample', sample);

// 利用者：本体は読み込み時に一度だけ canEdit() を見るので、サインインの状態が分かってから渡す
const userApi = {
  isOwner: () => isAdmin(),
  canEdit: async () => isAdmin(),
  can: (name: string) => (isAdmin() ? true : name === 'data.write' ? false : null),
  id: async () => auth.currentUser?.uid ?? null,
  me: async () => ({ id: auth.currentUser?.uid ?? 'anon', name: '', guest: !auth.currentUser }),
  profiles: async () => ({}),
  search: async () => [],
};

/* ───────── 本体のメニューへの手当て ───────── */

const $ = (id: string) => document.getElementById(id);

function applyClasses(): void {
  const root = document.documentElement;
  root.classList.toggle('ft-admin', isAdmin());
  root.classList.toggle('ft-partner', partnerRoles().length > 0);
  root.classList.toggle('ft-paid', isPaid());
  root.classList.toggle('ft-signed', !!state.user);
  paintAccountButtons();
  paintMenuBar();
  if (isAdmin()) w.__ftApp?.unlockAdmin();
  if (!isPaid()) w.__ftApp?.resetNoPr();
}

/**
 * アカウントと設定：本体の「設定」の画面を開き、そのいちばん上にアカウントを置く。
 * 本体は設定を変えるたびに画面を描き直すので、アカウントの部分が消えたら差し直す。
 */
let accHost: HTMLElement | null = null;
function ensureAccountPanel(): void {
  const body = $('setBody');
  if (!body || body.hidden) return;
  if (!accHost) {
    accHost = document.createElement('div');
    accHost.id = 'ftAccPanel';
    createApp(AccountPanel).mount(accHost);
  }
  // 見出し「アカウントと設定」のすぐ下に置く（見出しが無いときは先頭）
  const head = body.querySelector(':scope > header, :scope > h1');
  const want = head ? head.nextElementSibling : body.firstElementChild;
  if (want !== accHost) {
    if (head) head.after(accHost);
    else body.prepend(accHost);
  }
}
function openAccount(): void {
  w.__ftApp?.showPanelTab('set');
  ensureAccountPanel();
  ensureLayerSettings();
}
function watchSettings(): void {
  const body = $('setBody');
  if (!body) return;
  new MutationObserver(() => {
    ensureAccountPanel();
    ensureLayerSettings();
  }).observe(body, { childList: true, attributes: true, attributeFilter: ['hidden'] });
}

let dashApp: ReturnType<typeof createApp> | null = null;
function showDashboard(): void {
  w.__ftApp?.showPanelTab('add');
  const body = $('addBody');
  if (!body) return;
  dashApp?.unmount();
  body.innerHTML = '';
  const host = document.createElement('div');
  body.appendChild(host);
  dashApp = createApp(Dashboard);
  dashApp.mount(host);
}

/** 最初の1分が過ぎたら、サインインしていない人にサインアップを求める（ほかの画面を出していても切り替える） */
function requireSignup(): void {
  state.gate = true;
  if (state.user) return;
  if (state.view === 'none' || state.view === 'upgrade' || state.view === 'notice') open('cta');
}

function onClickCapture(ev: MouseEvent): void {
  const t = ev.target as Element | null;
  if (!t || t.closest('#ft-layer')) return;
  if (t.closest('.pr-opt') && !isPaid()) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    state.upgradeReason = 'nopr';
    open('upgrade');
    return;
  }
  if (t.closest('.pr-opt')) track('exclude_pr_toggle');
  if (t.closest('#ptTools')) track('doc_open', { paid: isPaid() });
  if ((t.closest('#ftDash') || t.closest('#ptAdd')) && (isAdmin() || partnerRoles().length)) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    showDashboard();
    return;
  }
  if (t.closest('#ftAccount')) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    openAccount();
    return;
  }
}

const PERSON_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z"/></svg>';
// ダッシュボード：4つのパネル（計器盤）の印。調整のつまみの印は、本体の「条件を指定する」と設定（歯車）に近く、紛らわしいため使わない
const DASH_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M3 3h8v10H3V3Zm10 0h8v6h-8V3ZM3 15h8v6H3v-6Zm10-4h8v10h-8V11Z"/></svg>';

/**
 * 右上の印を3つに分ける：ダッシュボード（提携先・管理者だけ）・設定（歯車：本体の個人の設定）・アカウント（自分の写真）
 * 並びは「ダッシュボード → 設定 → アカウント」。アカウントは一番右に置く。
 */
function addAccountButton(): void {
  const prefs = document.querySelector('.menu-prefs');
  if (!prefs || $('ftAccount')) return;
  const dash = document.createElement('button');
  dash.type = 'button';
  dash.id = 'ftDash';
  dash.className = 'langbtn setbtn';
  dash.innerHTML = DASH_SVG;
  prefs.prepend(dash);
  const acc = document.createElement('button');
  acc.type = 'button';
  acc.id = 'ftAccount';
  acc.className = 'langbtn setbtn';
  acc.innerHTML = PERSON_SVG;
  ($('mSet') ?? dash).after(acc);
  paintAccountButtons();
}

/** アカウントの印を自分の写真にし、ラベルを今の言語にする */
function paintAccountButtons(): void {
  const acc = $('ftAccount');
  const dash = $('ftDash');
  if (dash) {
    dash.setAttribute('aria-label', L('ダッシュボード', 'Dashboard'));
    dash.dataset.tip = L('ダッシュボード', 'Dashboard');
  }
  if (!acc) return;
  acc.setAttribute('aria-label', L('アカウントと設定', 'Account and settings'));
  acc.dataset.tip = L('アカウントと設定', 'Account and settings');
  const url = photoURL();
  const img = acc.querySelector('img');
  if (url) {
    if (!img || img.getAttribute('src') !== url) {
      acc.innerHTML = '';
      const i = document.createElement('img');
      i.className = 'ft-avatar';
      i.alt = '';
      i.referrerPolicy = 'no-referrer';
      i.src = url;
      i.onerror = () => {
        acc.innerHTML = PERSON_SVG;
      };
      acc.appendChild(i);
    }
  } else if (img) {
    acc.innerHTML = PERSON_SVG;
  }
}

/* ───────── 再生のときの年表の並べ替え（古い順／新しい順） ───────── */
const CH_KEY = 'mirai.chronoDesc';
let chDesc = false;
try {
  chDesc = localStorage.getItem(CH_KEY) === '1';
} catch {
  /* 保存できない環境 */
}
// 上向き：古い順（上が古い）。下向き：新しい順（上が新しい）
const SORT_ASC_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 19V5M3.5 8.5 7 5l3.5 3.5"/><path d="M13 7h7M13 12h5M13 17h3"/></svg>';
const SORT_DESC_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 5v14M3.5 15.5 7 19l3.5-3.5"/><path d="M13 7h3M13 12h5M13 17h7"/></svg>';
function paintChronoSort(): void {
  const b = $('ssChSort');
  if (!b) return;
  const want = chDesc ? 'desc' : 'asc';
  if (b.dataset.ord !== want) {
    b.dataset.ord = want;
    b.innerHTML = chDesc ? SORT_DESC_SVG : SORT_ASC_SVG;
  }
  const t = chDesc
    ? L('新しい順（押すと古い順）', 'Newest first (press for oldest first)')
    : L('古い順（押すと新しい順）', 'Oldest first (press for newest first)');
  b.dataset.tip = t;
  b.setAttribute('aria-label', t);
}
w.__ftChDesc = () => chDesc;
w.__ftChPaint = paintChronoSort;
document.addEventListener('click', (e) => {
  if (!(e.target as Element | null)?.closest?.('#ssChSort')) return;
  chDesc = !chDesc;
  try {
    localStorage.setItem(CH_KEY, chDesc ? '1' : '0');
  } catch {
    /* 保存できない環境 */
  }
  w.__ftApp?.rebuildChrono();
  paintChronoSort();
});
window.addEventListener('langchange', paintChronoSort);

/** メニューのタブの印（24×24、線で描く。最下部の操作の印にそろえる） */
const TAB_ICONS: Record<string, string> = {
  ptAbout: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.1"/>',
  // 情報源（References）：引用符
  ptSrc:
    '<path fill="currentColor" stroke="none" d="M4.5 7h6v6l-2.2 4.5H5.6L7.5 13h-3zM13.5 7h6v6l-2.2 4.5h-2.7l1.9-4.5h-3z"/>',
  ptLog: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>',
  ptAdd: '<path d="M12 5v14M5 12h14"/>',
  ptIdea: '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.1V16h5v-.1c0-.8.4-1.6 1.1-2.1A6 6 0 0 0 12 3z"/>',
  // Docs：文書
  ptTools: '<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4M9 12h6M9 16h6"/>',
  ptRes: '<path d="M9.5 3.5h5M10.5 3.5v6L5 19a1.2 1.2 0 0 0 1 1.5h12a1.2 1.2 0 0 0 1-1.5l-5.5-9.5v-6"/><path d="M7.5 15h9"/>',
  ptHist: '<path d="M4 6h10M4 11h7M4 16h5"/><circle cx="16" cy="15" r="3.5"/><path d="M18.6 17.6 21 20"/>',
  ptCost: '<circle cx="12" cy="12" r="8.5"/><path d="M9 7.5l3 4.5 3-4.5M12 12v5M9.5 13.5h5"/>',
  ptReq: '<path d="M3.5 13.5 6 5.5h12l2.5 8v5h-17z"/><path d="M3.5 13.5h5l1 2h5l1-2h5"/>',
  ptDesign: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.6-.9 1.2-1.8-.5-1 .1-2.2 1.3-2.2h2.2a3.3 3.3 0 0 0 3.3-3.3c0-5.4-3.6-9.7-8-9.7z"/><path d="M8 11h.1M11 7.5h.1M15.5 8.5h.1"/>',
};

/**
 * メニュー（右側の画面）のタブとアカウントの印を、画面の最下部に右寄せで並べる。
 * タブは印にし、ラベルはマウスを重ねたときに出す（最下部の操作と同じ）。
 */
function setupMenuBar(): void {
  const panel = $('srcPanel');
  const tabs = panel?.querySelector<HTMLElement>('.ptabs');
  const prefs = panel?.querySelector<HTMLElement>('.menu-prefs');
  if (!panel || !tabs || !prefs || $('ftMenuBar')) return;
  const bar = document.createElement('nav');
  bar.id = 'ftMenuBar';
  bar.className = 'ft-menubar';
  bar.append(tabs, prefs);
  panel.append(bar);
  tabs.querySelectorAll<HTMLButtonElement>('button[role="tab"]').forEach((b) => {
    const icon = TAB_ICONS[b.id];
    if (!icon) return;
    // ラベルは本体が言語に合わせて書き換えるので、文字は残して見えなくする
    let lbl = b.querySelector<HTMLElement>('[data-i18n]');
    if (b.dataset.i18n) {
      lbl = document.createElement('span');
      lbl.dataset.i18n = b.dataset.i18n;
      lbl.textContent = b.textContent;
      b.removeAttribute('data-i18n');
      b.textContent = '';
      b.append(lbl);
    }
    lbl?.classList.add('ft-vh');
    b.insertAdjacentHTML(
      'afterbegin',
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`,
    );
  });
  paintMenuBar();
  new MutationObserver(paintMenuBar).observe(bar, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-selected', 'title'],
  });
  new MutationObserver(paintMenuBar).observe(panel, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
}

function paintMenuBar(): void {
  const bar = $('ftMenuBar');
  if (!bar) return;
  bar.querySelectorAll<HTMLButtonElement>('button[role="tab"]').forEach((b) => {
    if (b.hasAttribute('title')) b.removeAttribute('title');
    const t = b.querySelector('.ft-vh')?.textContent?.trim() ?? '';
    if (t && b.dataset.tip !== t) {
      b.dataset.tip = t;
      b.setAttribute('aria-label', t);
    }
  });
  const set = $('setBody');
  const onSet = !!set && !set.hidden;
  const acc = $('ftAccount');
  if (acc && acc.getAttribute('aria-pressed') !== String(onSet)) acc.setAttribute('aria-pressed', String(onSet));
}

function boot(): void {
  const host = document.createElement('div');
  host.id = 'ft-layer';
  document.body.appendChild(host);
  createApp(Overlay).mount(host);

  // 規約の表示は GitHub で版管理しているページに切り替える
  w.__ftOpenLegal = (docName: string) => {
    const path = docName === 'privacy' ? LINKS.privacy : docName === 'tokushoho' ? LINKS.tokushoho : LINKS.terms;
    window.open(path + '?lang=' + lang(), '_blank', 'noopener');
  };

  // 結果へのフィードバックのポップアップ（自動で出るもの）は、サインインしていない人には出さない
  (window as unknown as { __ftNoFeedback?: () => boolean }).__ftNoFeedback = () => !state.user;

  // 本体の言語が切り替わったら（メニューの言語ボタンか、案内の画面の切り替えを押したとき）、層の画面を描き直し、
  // 選んだ言語を URL の ?lang= にも書く（そのまま共有・再読み込みしても同じ言語で開く）
  window.addEventListener('langchange', () => {
    state.langTick++;
    const l = lang();
    document.documentElement.lang = l;
    try {
      const u = new URL(location.href);
      u.searchParams.set('lang', l);
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch {
      /* URL を書き換えられない環境 */
    }
  });

  addAccountButton();
  setupMenuBar();
  watchSettings();
  watchDetail(() => w.__ftApp?.detail() ?? null);
  initLinkPreview();
  initDeepLink();
  // メニューの「Docs」タブ（本体の「ツール」を置き換える）。言語を切り替えたら、本体に描き直してもらう
  (window as unknown as { __ftRenderDoc?: (el: HTMLElement, tools: string) => void }).__ftRenderDoc = renderDoc;
  window.addEventListener('langchange', () => {
    const el = $('toolsBody');
    if (el && !el.hidden) w.__ftApp?.showPanelTab('tools');
  });
  // プレビューで使う先へ、前もって接続を開いておく（初回の表示を速くする）
  ['https://www.wikidata.org', 'https://commons.wikimedia.org', 'https://upload.wikimedia.org', 'https://ja.wikipedia.org', 'https://en.wikipedia.org'].forEach(
    (href) => {
      const l = document.createElement('link');
      l.rel = 'preconnect';
      l.href = href;
      l.crossOrigin = 'anonymous';
      document.head.appendChild(l);
    },
  );
  document.addEventListener('click', onClickCapture, true);
  setTimeout(requireSignup, CTA_DELAY_MS);

  initAuth();
  whenReady().then(() => {
    resolve('user', userApi);
    applyClasses();
  });
  watch(
    () => [state.user?.uid, state.admin, state.profile?.plan, (state.profile?.roles ?? []).join(','), state.langTick],
    applyClasses,
  );
  // 案内やサインアップの画面を出しているあいだは、後ろの教科書をクリックもキーボードも受け付けない状態にする
  watch(
    () => state.view,
    (v) => {
      for (const el of Array.from(document.body.children)) {
        if (el.id === 'ft-layer' || el.tagName === 'SCRIPT') continue;
        (el as HTMLElement).inert = v !== 'none';
      }
      // 案内の画面だけで言語を選んでいたら、案内を閉じたときに一度だけ教科書にも反映する
      if (v === 'none') {
        const chosen = lang();
        setOverlayLang(null);
        if (appLang() && appLang() !== chosen) {
          const btn = document.getElementById('langBtn') as (HTMLElement & { onclick: (() => void) | null }) | null;
          btn?.onclick?.();
        }
      }
    },
  );
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
