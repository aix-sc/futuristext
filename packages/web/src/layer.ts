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
import './styles/layer.scss';

type Resolver = (name: string, value: unknown) => void;
/** 本体が公開版の層のために出している窓口（scripts/assemble.mjs で本体に足している） */
type AppBridge = { lang: () => string; unlockAdmin: () => void; resetNoPr: () => void; showPanelTab: (t: string) => void };
const w = window as unknown as {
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
}
function watchSettings(): void {
  const body = $('setBody');
  if (!body) return;
  new MutationObserver(() => ensureAccountPanel()).observe(body, { childList: true, attributes: true, attributeFilter: ['hidden'] });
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
  if (t.closest('#ptTools')) track('tools_open', { paid: isPaid() });
  if (t.closest('#ptTools') && !isPaid()) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    state.upgradeReason = 'tools';
    open('upgrade');
    return;
  }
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
    dash.title = L('ダッシュボード', 'Dashboard');
  }
  if (!acc) return;
  acc.setAttribute('aria-label', L('アカウント', 'Account'));
  acc.title = L('アカウント', 'Account');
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
  watchSettings();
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
