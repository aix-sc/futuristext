import { reactive } from 'vue';
import {
  EmailAuthProvider,
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthCredential,
  type User,
  isSignInWithEmailLink,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  sendSignInLinkToEmail,
  signInWithCredential,
  signInWithEmailLink,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, fns, track } from './firebase';
import { ADULT_AGE, ageOn } from './age';
import { L } from './i18n';

export type View = 'none' | 'cta' | 'phone' | 'onboard' | 'emailWait' | 'signin' | 'account' | 'upgrade' | 'notice';

export interface Profile {
  attribute?: string;
  affiliation?: string;
  birthdate?: string;
  source?: string;
  sourceNote?: string;
  email?: string;
  emailMethod?: 'email' | 'google';
  parentalConsent?: boolean;
  onboardStage?: string;
  onboardedAt?: unknown;
  plan?: 'free' | 'paid';
  roles?: string[];
  githubLogin?: string | null;
}

export const state = reactive({
  ready: false,
  user: null as User | null,
  profile: null as Profile | null,
  view: 'none' as View,
  upgradeReason: '' as '' | 'tools' | 'ai' | 'nopr',
  notice: '',
  busy: false,
  error: '',
  /** サインアップを求める時間（最初の1分）が過ぎたか。過ぎたら、サインアップするまで画面を閉じられない */
  gate: false,
  /** 管理者か（サーバーが付けるカスタムクレーム admin） */
  admin: false,
  /** 本体の言語が切り替わるたびに増やす（画面を描き直すため） */
  langTick: 0,
});

export const isAdmin = (): boolean => !!state.user && state.admin;

/**
 * 管理者の一覧と招待の権限を、自分のアカウントに反映してもらい（access の sync）、
 * 付け外しされたカスタムクレームを読み直す。サインインのたび・オンボーディングの完了時に呼ぶ。
 */
export async function syncAccess(): Promise<void> {
  const u = auth.currentUser;
  if (!u) {
    state.admin = false;
    return;
  }
  try {
    state.admin = (await u.getIdTokenResult()).claims.admin === true;
    if (u.email && u.emailVerified) {
      await httpsCallable(fns, 'access')({ action: 'sync' });
      state.admin = (await u.getIdTokenResult(true)).claims.admin === true;
    }
  } catch {
    /* つながらないときは、いまのクレームのまま */
  }
}
export const isOnboarded = (): boolean => !!state.profile?.onboardedAt;
export const isPaid = (): boolean => isAdmin() || state.profile?.plan === 'paid';
export const isMinor = (): boolean => {
  const a = ageOn(state.profile?.birthdate);
  return a === null || a < ADULT_AGE;
};
export const partnerRoles = (): string[] => state.profile?.roles ?? [];

const EMAIL_KEY = 'ft.emailForSignIn';
const MODE_KEY = 'ft.emailLinkMode';
/** メールのリンクでサインインしたあとに結びつける、Google の資格情報（同じメールアドレスの Google でサインインしようとしたとき） */
const PENDING_GOOGLE_KEY = 'ft.pendingGoogle';
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* プライベートウィンドウなど */
    }
  },
  del: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* 同上 */
    }
  },
};

export function open(view: View): void {
  state.error = '';
  state.view = view;
  if (view === 'cta') track('cta_view');
  if (view === 'upgrade') track('upgrade_view', { reason: state.upgradeReason || 'none' });
}
/**
 * 画面を閉じる。サインアップ（オンボーディング）が終わるまでは教科書を使えないので、
 * サインインしていなければサインアップの案内に、オンボーディングの途中ならその画面に戻す。
 */
export function close(): void {
  state.error = '';
  if (!state.user) {
    state.view = state.gate ? 'cta' : 'none';
    return;
  }
  if (!isOnboarded()) {
    state.view = (state.profile as Profile | null)?.onboardStage === 'email_pending' ? 'emailWait' : 'onboard';
    return;
  }
  state.view = 'none';
}

export function authErrorText(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  const m: Record<string, [string, string]> = {
    'auth/invalid-phone-number': ['電話番号の形式が正しくありません。', 'The phone number is not valid.'],
    'auth/invalid-verification-code': ['確認コードが正しくありません。', 'The verification code is not correct.'],
    'auth/code-expired': ['確認コードの有効期限が切れました。もう一度お試しください。', 'The code expired. Please try again.'],
    'auth/too-many-requests': ['試行回数が多すぎます。しばらくしてからお試しください。', 'Too many attempts. Please try again later.'],
    'auth/credential-already-in-use': [
      'この Google アカウントは、すでに別の未来の教科書のアカウントに結びついています。',
      'This Google account is already linked to another FuturisText account.',
    ],
    'auth/email-already-in-use': [
      'このメールアドレスは、すでに別の未来の教科書のアカウントで使われています。サインインの画面の「メール」から、そのアカウントでサインインしてください。',
      'This email is already used by another FuturisText account. Sign in to that account with “Email” on the sign-in screen.',
    ],
    'auth/popup-closed-by-user': ['画面が閉じられました。もう一度お試しください。', 'The window was closed. Please try again.'],
    'auth/operation-not-allowed': ['このサインイン方法は、まだ有効になっていません。', 'This sign-in method is not enabled yet.'],
    'auth/quota-exceeded': ['いまSMSを送れません。しばらくしてからお試しください。', 'SMS cannot be sent right now. Please try later.'],
  };
  const t = m[code];
  return t ? L(t[0], t[1]) : L('うまくいきませんでした。もう一度お試しください。', 'Something went wrong. Please try again.') + (code ? ` (${code})` : '');
}

let unsubProfile: (() => void) | null = null;
const readyWaiters: (() => void)[] = [];
export const whenReady = (): Promise<void> =>
  state.ready ? Promise.resolve() : new Promise((r) => readyWaiters.push(r));

/** サインアップの途中で送ったメールのリンク、またはサインインのメールのリンクから戻ったとき */
async function completeEmailLink(): Promise<void> {
  const href = location.href;
  if (!isSignInWithEmailLink(auth, href)) return;
  const email = store.get(EMAIL_KEY);
  const mode = store.get(MODE_KEY) ?? 'signin';
  const clean = () => {
    const u = new URL(location.href);
    ['apiKey', 'oobCode', 'mode', 'lang', 'continueUrl', 'ft'].forEach((k) => u.searchParams.delete(k));
    history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
  };
  if (!email) {
    clean();
    state.notice = L(
      'メールのリンクは、手続きを始めた端末・ブラウザで開いてください。',
      'Please open the email link on the same device and browser where you started.',
    );
    state.view = 'notice';
    return;
  }
  try {
    // サインインの状態は、ページを開いた直後にはまだ復元されていない。復元を待ってから、電話番号のアカウントに結びつける
    await auth.authStateReady();
    if (mode === 'link' && auth.currentUser) {
      await linkWithCredential(auth.currentUser, EmailAuthProvider.credentialWithLink(email, href));
      await auth.currentUser.reload();
      await setDoc(
        doc(db, 'users', auth.currentUser.uid),
        { email, emailMethod: 'email', onboardStage: 'done', onboardedAt: serverTimestamp(), updatedAt: serverTimestamp() },
        { merge: true },
      );
      track('onboarding_complete', { method: 'email' });
      await syncAccess();
      state.notice = L('メールアドレスを確認しました。サインアップが完了しました。', 'Your email is confirmed. Sign-up is complete.');
      state.view = 'notice';
    } else if (mode === 'link') {
      state.notice = L(
        'サインアップを始めた端末・ブラウザで、電話番号でサインインしてから、もう一度メールのリンクを開いてください。',
        'Sign in with your phone on the device where you started, then open the email link again.',
      );
      state.view = 'notice';
    } else {
      const r = await signInWithEmailLink(auth, email, href);
      track('login', { method: 'email_link' });
      // Google でサインインしようとして、このメールアドレスのアカウントが見つかったときは、ここで Google も結びつける
      const pending = store.get(PENDING_GOOGLE_KEY);
      if (pending) {
        store.del(PENDING_GOOGLE_KEY);
        try {
          await linkWithCredential(r.user, OAuthCredential.fromJSON(JSON.parse(pending)) as OAuthCredential);
          state.notice = L(
            'サインインしました。次からは Google でもサインインできます。',
            'You are signed in. Next time you can also sign in with Google.',
          );
          state.view = 'notice';
        } catch {
          /* すでに結びついているなど。サインインはできている */
        }
      }
    }
  } catch (e) {
    state.notice = authErrorText(e);
    state.view = 'notice';
  } finally {
    store.del(EMAIL_KEY);
    store.del(MODE_KEY);
    clean();
  }
}

/** メールやGoogleでサインインしたのに、電話番号で作ったアカウントが無い（＝新しい空のアカウント）ときは取り消す */
async function rejectOrphan(u: User): Promise<boolean> {
  const hasPhone = u.providerData.some((p) => p.providerId === 'phone');
  if (hasPhone) return false;
  const snap = await getDoc(doc(db, 'users', u.uid));
  if (snap.exists() && snap.get('onboardedAt')) return false;
  try {
    await u.delete();
  } catch {
    await signOut(auth);
  }
  state.notice = L(
    'このメールアドレス（またはGoogleアカウント）に結びついたアカウントは見つかりませんでした。はじめての方は、電話番号でサインアップしてください。',
    'No account is linked to this email (or Google account). If you are new, please sign up with your phone number.',
  );
  state.view = 'notice';
  return true;
}

export function initAuth(): void {
  completeEmailLink().finally(() => {
    onAuthStateChanged(auth, async (u) => {
      unsubProfile?.();
      unsubProfile = null;
      state.user = u;
      state.profile = null;
      if (u) {
        if (await rejectOrphan(u)) return;
        await new Promise<void>((resolve) => {
          let first = true;
          unsubProfile = onSnapshot(
            doc(db, 'users', u.uid),
            (snap) => {
              state.profile = (snap.exists() ? snap.data() : {}) as Profile;
              if (first) {
                first = false;
                resolve();
              }
            },
            () => resolve(),
          );
        });
        if (!isOnboarded() && state.view !== 'notice') {
          state.view = (state.profile as Profile | null)?.onboardStage === 'email_pending' ? 'emailWait' : 'onboard';
        }
        // サインアップ済みのアカウントに切り替わったときは、オンボーディングの画面を閉じる
        else if (isOnboarded() && (state.view === 'onboard' || state.view === 'emailWait')) {
          state.notice = L('サインインしました。', 'You are signed in.');
          state.view = 'notice';
        }
        refreshPlanIfStale();
        // 管理者のクレームは、まず手元のトークンで決め、sync の結果で更新する（画面の表示は待たせない）
        state.admin = (await u.getIdTokenResult().catch(() => null))?.claims.admin === true;
        void syncAccess();
      } else {
        state.admin = false;
      }
      if (!state.ready) {
        state.ready = true;
        readyWaiters.splice(0).forEach((r) => r());
      }
    });
  });
}

function refreshPlanIfStale(): void {
  const gh = state.user?.providerData.some((p) => p.providerId === 'github.com');
  if (!gh) return;
  const p = state.profile as { planCheckedAt?: { toMillis?: () => number } } | null;
  const checked = p?.planCheckedAt?.toMillis?.() ?? 0;
  if (Date.now() - checked > 24 * 3600 * 1000) httpsCallable(fns, 'checkSponsor')().catch(() => undefined);
}

export async function saveProfile(data: Record<string, unknown>): Promise<void> {
  if (!state.user) throw new Error('not signed in');
  const exists = (await getDoc(doc(db, 'users', state.user.uid))).exists();
  await setDoc(
    doc(db, 'users', state.user.uid),
    { ...data, updatedAt: serverTimestamp(), ...(exists ? {} : { createdAt: serverTimestamp() }) },
    { merge: true },
  );
}

export async function sendEmailLink(email: string, mode: 'link' | 'signin'): Promise<void> {
  const url = new URL(location.origin + '/');
  url.searchParams.set('ft', mode);
  await sendSignInLinkToEmail(auth, email, { url: url.toString(), handleCodeInApp: true });
  store.set(EMAIL_KEY, email);
  store.set(MODE_KEY, mode);
}

export async function linkGoogle(): Promise<string> {
  if (!state.user) throw new Error('not signed in');
  const googleEmail = (u: User) => u.email ?? u.providerData.find((p) => p.providerId === 'google.com')?.email ?? '';
  // 前の試行で Google はすでに結びついている（そのあと保存の前に中断した）ときは、結びつけ直さずにそのまま使う
  if (state.user.providerData.some((p) => p.providerId === 'google.com')) return googleEmail(state.user);
  try {
    const r = await linkWithPopup(state.user, new GoogleAuthProvider());
    return googleEmail(r.user);
  } catch (e) {
    if ((e as { code?: string })?.code !== 'auth/provider-already-linked') throw e;
    await state.user.reload();
    return googleEmail(auth.currentUser ?? state.user);
  }
}

/**
 * オンボーディングで選んだ Google アカウントが、別のアカウントにすでに結びついていたとき、そちらのアカウントに切り替える。
 * いまの電話番号のアカウントは、オンボーディングが済んでいなければ取り消す（同じ人の重複を残さない）。
 * 切り替えた先がサインアップを済ませていないアカウントなら、rejectOrphan が取り消して、電話番号からのやり直しを案内する。
 */
export async function switchToLinkedGoogle(e: unknown): Promise<void> {
  const cred = GoogleAuthProvider.credentialFromError(e as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]);
  if (!cred) throw e;
  const cur = auth.currentUser;
  if (cur && !isOnboarded()) {
    try {
      await cur.delete();
    } catch {
      await signOut(auth);
    }
  }
  await signInWithCredential(auth, cred);
  track('login', { method: 'google_switch' });
}

/**
 * Google でサインインする。同じメールアドレスのアカウントが、メールのリンクで登録されていたときは
 * （Firebase の「1つのメールアドレスに1つのアカウント」の設定で auth/account-exists-with-different-credential になる）、
 * そのメールアドレスにサインインのリンクを送り、リンクでサインインしたときに Google も結びつける。次からは Google でサインインできる。
 * 戻り値：'signed-in'（サインインした）または 'email-sent'（リンクを送った）
 */
export async function signInGoogle(): Promise<'signed-in' | 'email-sent'> {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    const code = (e as { code?: string })?.code ?? '';
    const email = (e as { customData?: { email?: string } })?.customData?.email ?? '';
    const cred = GoogleAuthProvider.credentialFromError(e as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]);
    if (code !== 'auth/account-exists-with-different-credential' || !email || !cred) throw e;
    store.set(PENDING_GOOGLE_KEY, JSON.stringify(cred.toJSON()));
    await sendEmailLink(email, 'signin');
    state.notice = L(
      `${email} は、メールアドレスで登録されたアカウントです。このアドレスにサインインのリンクを送りました。この端末・このブラウザでリンクを開くとサインインし、次からは Google でもサインインできるようになります。`,
      `${email} is registered with an email address. We sent a sign-in link to it. Open it on this device and browser to sign in; after that you can also sign in with Google.`,
    );
    state.view = 'notice';
    track('login_link_google', { step: 'email_sent' });
    return 'email-sent';
  }
  track('login', { method: 'google' });
  return 'signed-in';
}

export async function linkGithubAndCheck(): Promise<string> {
  if (!state.user) throw new Error('not signed in');
  const has = state.user.providerData.some((p) => p.providerId === 'github.com');
  if (!has) await linkWithPopup(state.user, new GithubAuthProvider());
  const r = await httpsCallable<unknown, { plan: string; githubLogin: string | null }>(fns, 'checkSponsor')();
  track('sponsor_check', { plan: r.data.plan });
  return r.data.plan;
}

/** 自分の写真（Google のプロフィール写真）。無ければ空 */
export const photoURL = (): string =>
  state.user?.photoURL ?? state.user?.providerData.find((p) => p.providerId === 'google.com')?.photoURL ?? '';

/** 退会：サーバーで本人のアカウントとデータを削除してから、サインアウトする */
export async function deleteMyAccount(): Promise<void> {
  await httpsCallable(fns, 'deleteAccount')();
  track('account_delete');
  try {
    await signOut(auth);
  } catch {
    /* すでに消えている */
  }
  state.notice = L('退会しました。ご利用ありがとうございました。', 'Your account has been deleted. Thank you for using FuturisText.');
  state.view = 'notice';
}

export async function doSignOut(): Promise<void> {
  await signOut(auth);
  state.view = 'cta';
}
