/**
 * 未来の教科書（FuturisText）公開版の Cloud Functions。
 *
 * 課金事故を防ぐため、すべての関数に maxInstances / concurrency / timeoutSeconds を書く。
 * 自分自身のホストへ HTTP リクエストを送らない。
 * Firestore トリガーは contacts の作成（お問い合わせのメール通知）だけ。トリガーが書くのは mailLog だけで、
 * mailLog を監視する関数は無いので循環しない。
 * 外部への呼び出しは、AI の提供元（Anthropic または Google）、GitHub の API、メールの送信（SMTP）、
 * 請求データを読む BigQuery だけ。
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { defineSecret, defineString } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { BigQuery } from '@google-cloud/bigquery';
import { createTransport } from 'nodemailer';
import { setGlobalOptions } from 'firebase-functions/v2';

initializeApp();
setGlobalOptions({ region: 'asia-northeast1' });

const db = getFirestore();

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const GITHUB_SPONSORS_TOKEN = defineSecret('GITHUB_SPONSORS_TOKEN');
/** メールの送信に使う SMTP の接続先（例：smtps://ユーザー:アプリパスワード@smtp.gmail.com:465） */
const SMTP_URL = defineSecret('SMTP_URL');

/** AI の提供元。Gemini API の規約は 18 歳未満が利用しうるサービスでの利用を禁じているため、既定は anthropic。 */
const AI_PROVIDER = defineString('AI_PROVIDER', { default: 'anthropic' });
const ANTHROPIC_MODEL = defineString('ANTHROPIC_MODEL', { default: 'claude-sonnet-5-5' });
const GEMINI_MODEL = defineString('GEMINI_MODEL', { default: 'gemini-2.5-flash' });
/** 1人1日あたりの AI 呼び出しの上限 */
const AI_DAILY_LIMIT = defineString('AI_DAILY_LIMIT', { default: '100' });
/** 管理者のメールアドレス（確認済みのもの） */
/**
 * 最初の管理者。管理者の一覧（Firestore の admins）が空のときだけ、このアドレスの人が sync したときに一覧へ加える。
 * 一覧ができたあとは使わない（管理者は画面から追加・削除する）。
 */
const ADMIN_EMAIL = defineString('ADMIN_EMAIL', { default: 'y@aix.sc' });
/** 公開版の URL（招待メールに書く） */
const SITE_URL = defineString('SITE_URL', { default: 'https://textbook.aix.sc' });
/** 支援を受ける GitHub アカウント */
const SPONSORABLE_LOGIN = defineString('SPONSORABLE_LOGIN', { default: 'aerodynamics' });

/**
 * AI の料金（米ドル／100万トークン）。Claude Sonnet 5.5 の入力 $2・出力 $10 は
 * https://platform.claude.com/docs/en/about-claude/pricing で 2026-11-30 に確認した値。
 * モデルを変えたときや改定のときは、ここを書き換えずに .env の値で上書きする。
 * Gemini の料金は確認していないため 0（未設定）にしている。Gemini に切り替える場合は必ず設定する。
 */
const ANTHROPIC_USD_IN = defineString('ANTHROPIC_USD_PER_MTOK_IN', { default: '2' });
const ANTHROPIC_USD_OUT = defineString('ANTHROPIC_USD_PER_MTOK_OUT', { default: '10' });
const GEMINI_USD_IN = defineString('GEMINI_USD_PER_MTOK_IN', { default: '0' });
const GEMINI_USD_OUT = defineString('GEMINI_USD_PER_MTOK_OUT', { default: '0' });

/** 請求データの BigQuery テーブル（例：futuristext-prod.billing.gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX）。空なら読まない */
const BILLING_TABLE = defineString('BILLING_TABLE', { default: '' });
/** お問い合わせの通知先と差出人 */
const NOTIFY_TO = defineString('NOTIFY_TO', { default: 'hey@aix.sc' });
const MAIL_FROM = defineString('MAIL_FROM', { default: 'FuturisText <hey@aix.sc>' });
/** お問い合わせメールの1日の上限（いたずらで大量に届くのを防ぐ） */
const MAIL_DAILY_LIMIT = 50;

const PAID_RECHECK_MS = 24 * 3600 * 1000;
const MAX_INPUT_CHARS = 120000;

type Msg = { role: 'user' | 'assistant'; content: string };
type Completion = { text: string; inTok: number; outTok: number; model: string; provider: 'anthropic' | 'gemini' };

const jstDay = (ms = Date.now()): string => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

function ageOn(birthdate: string | undefined, now = new Date()): number | null {
  if (!birthdate || !/^\d{4}-\d{2}-\d{2}$/.test(birthdate)) return null;
  const [y, m, d] = birthdate.split('-').map(Number);
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

/**
 * 管理者向けの関数で、想定外のエラーを「INTERNAL」だけで返さず、理由（エラーの種類と文）を画面に出せるようにする。
 * 管理者だけが呼べる関数にだけ使う（一般の利用者には内部の情報を見せない）。
 */
function explain(e: unknown): never {
  if (e instanceof HttpsError) throw e;
  const err = e as { code?: string | number; message?: string };
  console.error(e);
  throw new HttpsError('internal', `${err.code ? `[${err.code}] ` : ''}${String(err.message ?? e)}`.slice(0, 500));
}

/** 管理者かどうかは、カスタムクレーム admin で決める（access 関数の sync が admins の一覧に合わせて付け外しする） */
function isAdminToken(token: { admin?: boolean } | undefined): boolean {
  return !!token && token.admin === true;
}

function normalizeInput(input: unknown): Msg[] {
  if (typeof input === 'string') return [{ role: 'user', content: input }];
  if (Array.isArray(input)) {
    const msgs = input
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role as Msg['role'], content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '') }));
    if (msgs.length && msgs[msgs.length - 1].role === 'user') return msgs;
  }
  throw new HttpsError('invalid-argument', 'input must be a string or messages ending with a user turn');
}

/**
 * 18歳未満の利用者に向けた指示。Anthropic の「未成年が使うサービス」の指針で推奨されている、年齢に合った応答のための指示（system prompt）。
 * https://support.claude.com/en/articles/9307344
 */
const MINOR_SYSTEM =
  'The person you are helping may be under 18 (a school student). Keep every answer suitable for that age: ' +
  'factual, educational and kind. Do not produce sexual content, graphic violence, instructions for dangerous or illegal acts, ' +
  'or content about self-harm beyond pointing to trusted adults and support services. Discuss difficult historical topics ' +
  '(wars, disasters, discrimination) honestly and without gratuitous detail.';

async function callAnthropic(msgs: Msg[], json: boolean, minor: boolean): Promise<Completion> {
  const parts = [minor ? MINOR_SYSTEM : '', json ? 'Reply with JSON only. No prose, no code fences.' : ''].filter(Boolean);
  const system = parts.length ? parts.join('\n\n') : undefined;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY.value(),
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model: ANTHROPIC_MODEL.value(), max_tokens: 4096, system, messages: msgs }),
  });
  if (res.status === 429) throw new HttpsError('resource-exhausted', 'rate_limited');
  if (!res.ok) throw new HttpsError('internal', `anthropic ${res.status}`);
  const body = (await res.json()) as {
    content?: { type: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  return {
    text: (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join(''),
    inTok: body.usage?.input_tokens ?? 0,
    outTok: body.usage?.output_tokens ?? 0,
    model: ANTHROPIC_MODEL.value(),
    provider: 'anthropic',
  };
}

async function callGemini(msgs: Msg[], json: boolean): Promise<Completion> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL.value())}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY.value() },
    body: JSON.stringify({
      contents: msgs.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: json ? { responseMimeType: 'application/json' } : undefined,
    }),
  });
  if (res.status === 429) throw new HttpsError('resource-exhausted', 'rate_limited');
  if (!res.ok) throw new HttpsError('internal', `gemini ${res.status}`);
  const body = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  return {
    text: (body.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join(''),
    inTok: body.usageMetadata?.promptTokenCount ?? 0,
    outTok: body.usageMetadata?.candidatesTokenCount ?? 0,
    model: GEMINI_MODEL.value(),
    provider: 'gemini',
  };
}

/** AI の利用量と概算の費用を、日ごとの集計（costs/ai_YYYY-MM-DD）に足す。管理者だけが管理画面から読む */
async function recordAiCost(c: Completion): Promise<void> {
  const [pin, pout] =
    c.provider === 'anthropic'
      ? [Number(ANTHROPIC_USD_IN.value()), Number(ANTHROPIC_USD_OUT.value())]
      : [Number(GEMINI_USD_IN.value()), Number(GEMINI_USD_OUT.value())];
  const usd = (c.inTok * (pin || 0) + c.outTok * (pout || 0)) / 1e6;
  const inc = FieldValue.increment;
  const day = jstDay();
  await db.doc(`costs/ai_${day}`).set(
    {
      day,
      calls: inc(1),
      inTok: inc(c.inTok),
      outTok: inc(c.outTok),
      usd: inc(usd),
      models: { [c.model.replace(/[.\/]/g, '_')]: { calls: inc(1), inTok: inc(c.inTok), outTok: inc(c.outTok), usd: inc(usd) } },
      priced: pin > 0 || pout > 0,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

/** 1日の回数を数え、上限を超えていれば止める（トランザクション） */
async function countUsage(uid: string): Promise<void> {
  const day = jstDay();
  const ref = db.doc(`usage/${uid}_${day}`);
  const limit = Number(AI_DAILY_LIMIT.value()) || 100;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const n = (snap.exists ? (snap.get('n') as number) : 0) + 1;
    if (n > limit) throw new HttpsError('resource-exhausted', 'daily_limit');
    tx.set(ref, { uid, day, n, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}

/** GitHub の数値 ID から、その人が SPONSORABLE_LOGIN を支援中かを確かめる */
async function isSponsor(githubId: string): Promise<{ active: boolean; login: string | null }> {
  const token = GITHUB_SPONSORS_TOKEN.value();
  const u = await fetch(`https://api.github.com/user/${encodeURIComponent(githubId)}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'futuristext' },
  });
  if (!u.ok) return { active: false, login: null };
  const login = ((await u.json()) as { login?: string }).login ?? null;
  if (!login) return { active: false, login: null };
  // トークンは SPONSORABLE_LOGIN 本人のもの。isSponsoringViewer は「この人が viewer を支援中か」
  const q = 'query($login:String!){ user(login:$login){ isSponsoringViewer } }';
  const g = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'futuristext' },
    body: JSON.stringify({ query: q, variables: { login } }),
  });
  if (!g.ok) return { active: false, login };
  const body = (await g.json()) as { data?: { user?: { isSponsoringViewer?: boolean } } };
  return { active: body.data?.user?.isSponsoringViewer === true, login };
}

async function refreshPlan(uid: string): Promise<{ plan: 'free' | 'paid'; githubLogin: string | null }> {
  const user = await getAuth().getUser(uid);
  const gh = user.providerData.find((p) => p.providerId === 'github.com');
  if (!gh) {
    await db.doc(`users/${uid}`).set({ plan: 'free', planCheckedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { plan: 'free', githubLogin: null };
  }
  const { active, login } = await isSponsor(gh.uid);
  const plan = active ? 'paid' : 'free';
  await db.doc(`users/${uid}`).set({ plan, githubLogin: login, planCheckedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { plan, githubLogin: login };
}

/** 有償版の確認（GitHub を連携した後、またはサインインのたびに呼ぶ） */
export const checkSponsor = onCall(
  { maxInstances: 3, concurrency: 10, timeoutSeconds: 20, secrets: [GITHUB_SPONSORS_TOKEN] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'sign in');
    return refreshPlan(req.auth.uid);
  },
);

/**
 * AI に質問する（有償版）。18歳未満の人も使える（保護者の同意は利用規約とサインアップで確認している）。
 * 18歳未満（または生年月日が分からない人）には、年齢に合った応答の指示を付ける。
 * Gemini の規約は18歳未満が使うサービスでの利用を認めていないため、Gemini に切り替えているときは18歳未満には提供しない。
 */
export const ask = onCall(
  { maxInstances: 5, concurrency: 10, timeoutSeconds: 60, secrets: [ANTHROPIC_API_KEY, GEMINI_API_KEY, GITHUB_SPONSORS_TOKEN] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'sign in');
    const uid = req.auth.uid;
    const admin = isAdminToken(req.auth.token as { admin?: boolean });
    const snap = await db.doc(`users/${uid}`).get();
    const prof = snap.data() ?? {};
    const age = ageOn(prof.birthdate as string | undefined);
    const minor = age === null || age < 18;
    if (minor && AI_PROVIDER.value() === 'gemini') throw new HttpsError('permission-denied', 'age_restricted');
    if (!admin) {
      let plan = prof.plan as string | undefined;
      const checked = (prof.planCheckedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      if (plan === 'paid' && Date.now() - checked > PAID_RECHECK_MS) plan = (await refreshPlan(uid)).plan;
      if (plan !== 'paid') throw new HttpsError('failed-precondition', 'upgrade_required');
    }
    const data = (req.data ?? {}) as { input?: unknown; json?: boolean };
    const msgs = normalizeInput(data.input);
    const size = msgs.reduce((s, m) => s + m.content.length, 0);
    if (size > MAX_INPUT_CHARS) throw new HttpsError('invalid-argument', 'prompt_too_large');
    await countUsage(uid);
    const json = data.json === true;
    const c = AI_PROVIDER.value() === 'gemini' ? await callGemini(msgs, json) : await callAnthropic(msgs, json, minor);
    await recordAiCost(c).catch(() => undefined);
    if (!c.text) throw new HttpsError('internal', 'empty_completion');
    return { text: c.text };
  },
);

/** 提携先アカウントに A〜D の権限を付ける（管理者のみ） */
/* ───────── 管理者・招待・提携先の権限（access） ───────── */

const ROLE_SET = ['A', 'B', 'C', 'D'];
const normEmail = (e: unknown): string => String(e ?? '').trim().toLowerCase();
const validEmail = (e: string): boolean => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200;

async function userByEmail(email: string) {
  try {
    return await getAuth().getUserByEmail(email);
  } catch {
    return null;
  }
}

/** その人のカスタムクレーム admin を、管理者の一覧に合わせる */
async function applyAdminClaim(uid: string, admin: boolean): Promise<void> {
  const u = await getAuth().getUser(uid);
  const claims = { ...(u.customClaims ?? {}) } as Record<string, unknown>;
  if (!!claims.admin === admin) return;
  if (admin) claims.admin = true;
  else delete claims.admin;
  await getAuth().setCustomUserClaims(uid, claims);
}

/** 管理者・招待の権限をその利用者に反映する（確認済みのメールアドレスで照合する） */
async function syncUser(uid: string, email: string): Promise<{ admin: boolean; roles: string[] }> {
  const admins = db.collection('admins');
  // 一覧が空なら、最初の管理者（ADMIN_EMAIL）を入れる
  if (email && email === normEmail(ADMIN_EMAIL.value()) && (await admins.limit(1).get()).empty) {
    await admins.doc(email).set({ email, addedBy: 'bootstrap', addedAt: FieldValue.serverTimestamp() });
  }
  const admin = !!email && (await admins.doc(email).get()).exists;
  await applyAdminClaim(uid, admin);

  const userRef = db.doc(`users/${uid}`);
  let roles = (((await userRef.get()).get('roles') as string[] | undefined) ?? []).filter((r) => ROLE_SET.includes(r));
  if (email) {
    const pending = await db.collection('invites').where('email', '==', email).where('status', '==', 'pending').get();
    for (const d of pending.docs) {
      const add = ((d.get('roles') as string[] | undefined) ?? []).filter((r) => ROLE_SET.includes(r));
      roles = [...new Set([...roles, ...add])].sort();
      await d.ref.update({ status: 'accepted', uid, acceptedAt: FieldValue.serverTimestamp() });
    }
    if (!pending.empty) await userRef.set({ roles }, { merge: true });
  }
  return { admin, roles };
}

async function sendMail(to: string, subject: string, text: string): Promise<void> {
  const day = jstDay();
  const logRef = db.doc(`mailLog/${day}`);
  const ok = await db.runTransaction(async (tx) => {
    const n = ((await tx.get(logRef)).get('invites') as number | undefined) ?? 0;
    if (n >= MAIL_DAILY_LIMIT) return false;
    tx.set(logRef, { day, invites: n + 1 }, { merge: true });
    return true;
  });
  if (!ok) throw new HttpsError('resource-exhausted', 'mail_daily_limit');
  await createTransport(SMTP_URL.value()).sendMail({ from: MAIL_FROM.value(), to, replyTo: NOTIFY_TO.value(), subject, text });
}

function inviteMail(lang: string, roles: string[], admin: boolean): { subject: string; text: string } {
  const url = `${SITE_URL.value()}/?lang=${lang === 'en' ? 'en' : 'ja'}`;
  const names: Record<string, [string, string]> = {
    A: ['A リンク・紹介', 'A Links and referrals'],
    B: ['B コンテンツの提供', 'B Content provision'],
    C: ['C 企業様との共同研究', 'C Joint research with companies'],
    D: ['D 地域版の制作', 'D Regional editions'],
  };
  const list = [...(admin ? [['管理者', 'Administrator'] as [string, string]] : []), ...roles.map((r) => names[r])];
  if (lang === 'en') {
    return {
      subject: 'Your invitation to FuturisText',
      text: [
        'You have been invited to FuturisText (未来の教科書).',
        '',
        `Access: ${list.map((x) => x[1]).join(', ')}`,
        '',
        `1. Open ${url}`,
        '2. Sign up with your phone number.',
        '3. In the last step, register this email address (by email link or with Google).',
        'The access above is added automatically when you finish.',
        '',
        'If you did not expect this email, you can ignore it.',
        '— FuturisText (operated by AERODYNAMIC)',
      ].join('\n'),
    };
  }
  return {
    subject: '【未来の教科書】ご招待',
    text: [
      '未来の教科書（FuturisText）にご招待します。',
      '',
      `付与される権限：${list.map((x) => x[0]).join('・')}`,
      '',
      `1. ${url} を開きます。`,
      '2. 電話番号でサインアップします。',
      '3. 最後の手順で、このメールアドレスを登録します（メールのリンク、または Google）。',
      '完了すると、上の権限が自動で付きます。',
      '',
      'お心当たりのない場合は、このメールは破棄してください。',
      '— 未来の教科書（運営：AERODYNAMIC）',
    ].join('\n'),
  };
}

/**
 * 管理者・招待・提携先の権限をまとめて扱う。
 *   sync（サインインした人なら誰でも）… 自分の管理者の権限と、招待の権限を反映する
 *   list / addAdmin / removeAdmin / invite / revokeInvite / setRoles（管理者だけ）
 */
export const access = onCall(
  { maxInstances: 3, concurrency: 10, timeoutSeconds: 30, secrets: [SMTP_URL] },
  (req) => accessImpl(req).catch(explain),
);
async function accessImpl(req: { auth?: { uid: string; token: unknown }; data: unknown }) {
  {
    if (!req.auth) throw new HttpsError('unauthenticated', 'sign in');
    const token = req.auth.token as { email?: string; email_verified?: boolean; admin?: boolean };
    const data = (req.data ?? {}) as { action?: string; email?: string; phone?: string; roles?: string[]; admin?: boolean; lang?: string; id?: string };
    const myEmail = token.email_verified ? normEmail(token.email) : '';

    if (data.action === 'sync') return syncUser(req.auth.uid, myEmail);

    if (!isAdminToken(token)) throw new HttpsError('permission-denied', 'admin only');

    if (data.action === 'list') {
      const [admins, invites, partners] = await Promise.all([
        db.collection('admins').orderBy('email').get(),
        db.collection('invites').orderBy('createdAt', 'desc').limit(200).get(),
        db.collection('users').where('roles', 'array-contains-any', ROLE_SET).limit(500).get(),
      ]);
      const ms = (v: unknown) => (v as { toMillis?: () => number } | undefined)?.toMillis?.() ?? null;
      const partnerRows = await Promise.all(
        partners.docs.map(async (d) => {
          let phone = '';
          try {
            phone = (await getAuth().getUser(d.id)).phoneNumber ?? '';
          } catch {
            /* 消えたアカウント */
          }
          return { uid: d.id, email: (d.get('email') as string) ?? '', phone, roles: (d.get('roles') as string[]) ?? [] };
        }),
      );
      return {
        me: myEmail,
        admins: admins.docs.map((d) => ({ email: d.get('email') as string, addedBy: d.get('addedBy') as string, addedAt: ms(d.get('addedAt')) })),
        invites: invites.docs.map((d) => ({
          id: d.id,
          email: d.get('email') as string,
          roles: (d.get('roles') as string[]) ?? [],
          admin: !!d.get('admin'),
          status: d.get('status') as string,
          invitedBy: d.get('invitedBy') as string,
          createdAt: ms(d.get('createdAt')),
          acceptedAt: ms(d.get('acceptedAt')),
        })),
        partners: partnerRows,
      };
    }

    if (data.action === 'addAdmin' || data.action === 'removeAdmin') {
      const email = normEmail(data.email);
      if (!validEmail(email)) throw new HttpsError('invalid-argument', 'email');
      const ref = db.collection('admins').doc(email);
      if (data.action === 'addAdmin') {
        await ref.set({ email, addedBy: myEmail, addedAt: FieldValue.serverTimestamp() });
      } else {
        if (email === myEmail) throw new HttpsError('failed-precondition', 'cannot_remove_self');
        const count = (await db.collection('admins').count().get()).data().count;
        if (count <= 1) throw new HttpsError('failed-precondition', 'last_admin');
        await ref.delete();
      }
      const u = await userByEmail(email);
      if (u) await applyAdminClaim(u.uid, data.action === 'addAdmin');
      return { ok: true, registered: !!u };
    }

    if (data.action === 'invite') {
      const email = normEmail(data.email);
      if (!validEmail(email)) throw new HttpsError('invalid-argument', 'email');
      const roles = [...new Set((data.roles ?? []).filter((r) => ROLE_SET.includes(r)))].sort();
      const admin = data.admin === true;
      if (!roles.length && !admin) throw new HttpsError('invalid-argument', 'roles');
      if (admin) await db.collection('admins').doc(email).set({ email, addedBy: myEmail, addedAt: FieldValue.serverTimestamp() });
      const ref = await db.collection('invites').add({
        email,
        roles,
        admin,
        status: 'pending',
        invitedBy: myEmail,
        lang: data.lang === 'en' ? 'en' : 'ja',
        createdAt: FieldValue.serverTimestamp(),
      });
      // すでに登録済みの人には、その場で権限を付ける
      const u = await userByEmail(email);
      if (u && u.emailVerified) await syncUser(u.uid, email);
      const m = inviteMail(data.lang ?? 'ja', roles, admin);
      await sendMail(email, m.subject, m.text);
      return { ok: true, id: ref.id, registered: !!u };
    }

    if (data.action === 'revokeInvite') {
      const ref = db.collection('invites').doc(String(data.id ?? ''));
      const snap = await ref.get();
      if (!snap.exists) throw new HttpsError('not-found', 'invite');
      if (snap.get('status') !== 'pending') throw new HttpsError('failed-precondition', 'not_pending');
      await ref.update({ status: 'revoked', revokedBy: myEmail, revokedAt: FieldValue.serverTimestamp() });
      return { ok: true };
    }

    if (data.action === 'setRoles') {
      const roles = [...new Set((data.roles ?? []).filter((r) => ROLE_SET.includes(r)))].sort();
      const email = normEmail(data.email);
      let target = email ? await userByEmail(email) : null;
      if (!target && data.phone) {
        try {
          target = await getAuth().getUserByPhoneNumber(String(data.phone).trim());
        } catch {
          target = null;
        }
      }
      if (!target) throw new HttpsError('not-found', 'user not found');
      await db.doc(`users/${target.uid}`).set({ roles }, { merge: true });
      return { uid: target.uid, roles };
    }

    throw new HttpsError('invalid-argument', 'action');
  }
}

/**
 * 本体の「Gmail で送る」（採点結果・依頼への返信・読み物の紹介）を、運営のアドレス（MAIL_FROM）からのメールで代わりに送る。
 *   管理者：宛先は自由（5件まで）
 *   それ以外のサインインした人：自分の確認済みのメールアドレスにだけ送れる（いたずらの送信を防ぐ）
 *   mode='draft'：下書きの代わりに、本人のメールアドレスへ「下書き」として送る（宛先と本文を確かめてから転送できる）
 * 1人1日 20 通まで、全体の上限は MAIL_DAILY_LIMIT。
 */
export const mail = onCall(
  { maxInstances: 2, concurrency: 5, timeoutSeconds: 30, secrets: [SMTP_URL] },
  (req) => mailImpl(req).catch(explain),
);
async function mailImpl(req: { auth?: { uid: string; token: unknown }; data: unknown }) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign in');
  const token = req.auth.token as { email?: string; email_verified?: boolean; admin?: boolean };
  const me = token.email_verified ? normEmail(token.email) : '';
  const admin = isAdminToken(token);
  const d = (req.data ?? {}) as { mode?: string; to?: string[]; subject?: string; body?: string };
  const to = [...new Set((d.to ?? []).map(normEmail).filter(validEmail))].slice(0, 5);
  const subject = String(d.subject ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200);
  const body = String(d.body ?? '').slice(0, 20000);
  if (!to.length || !subject) throw new HttpsError('invalid-argument', 'to_subject');
  if (!me) throw new HttpsError('failed-precondition', 'no_verified_email');
  const draft = d.mode === 'draft';
  if (!admin && !draft && to.some((t) => t !== me)) throw new HttpsError('permission-denied', 'only_to_self');

  const day = jstDay();
  const userRef = db.doc(`mailLog/${day}_${req.auth.uid}`);
  const allowed = await db.runTransaction(async (tx) => {
    const n = ((await tx.get(userRef)).get('n') as number | undefined) ?? 0;
    if (n >= 20) return false;
    tx.set(userRef, { day, n: n + 1 }, { merge: true });
    return true;
  });
  if (!allowed) throw new HttpsError('resource-exhausted', 'mail_daily_limit');

  if (draft) {
    await sendMail(me, `[下書き / Draft] ${subject}`, [`宛先 / To: ${to.join(', ')}`, `件名 / Subject: ${subject}`, '', body].join('\n'));
  } else {
    for (const t of to) await sendMail(t, subject, body);
  }
  return { ok: true, mode: draft ? 'draft' : 'send', to: draft ? [me] : to };
}

/**
 * 退会：本人のアカウントと、本人のデータ（プロフィール・AI の利用回数・添付ファイル・お知らせの宛先・申請）を削除する。
 * 管理者は、ほかの管理者に管理者の一覧から外してもらってから退会する（誰も管理できなくなるのを防ぐ）。
 * GitHub Sponsors の支援は GitHub 側の契約なので、ここでは止められない（画面で案内する）。
 */
export const deleteAccount = onCall({ maxInstances: 2, concurrency: 5, timeoutSeconds: 60 }, (req) => deleteAccountImpl(req).catch(explain));
async function deleteAccountImpl(req: { auth?: { uid: string; token: unknown } }) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign in');
  const uid = req.auth.uid;
  if (isAdminToken(req.auth.token as { admin?: boolean })) throw new HttpsError('failed-precondition', 'admin_cannot_delete');
  await db.recursiveDelete(db.doc(`users/${uid}`));
  const usage = await db.collection('usage').where(FieldPath.documentId(), '>=', `${uid}_`).where(FieldPath.documentId(), '<', `${uid}_\uf8ff`).get();
  await Promise.all(usage.docs.map((d) => d.ref.delete()));
  await Promise.all([db.doc(`app_contacts/${uid}`).delete(), db.doc(`app_collreq/${uid}`).delete()]);
  try {
    await getStorage().bucket().deleteFiles({ prefix: `attachments/${uid}/` });
  } catch {
    /* Storage を使っていない、またはファイルが無い */
  }
  await getAuth().deleteUser(uid);
  return { ok: true };
}

/**
 * 管理画面の「費用」。AI の利用料（自前の集計）と、Google Cloud の請求（BigQuery への請求データのエクスポート）を返す。
 * BigQuery の読み取りは1回あたり最大 1GB に制限する。
 */
export const adminCosts = onCall({ maxInstances: 1, concurrency: 5, timeoutSeconds: 60 }, (req) => adminCostsImpl(req).catch(explain));
async function adminCostsImpl(req: { auth?: { token: unknown }; data: unknown }) {
  if (!isAdminToken(req.auth?.token as { admin?: boolean } | undefined)) {
    throw new HttpsError('permission-denied', 'admin only');
  }
  const days = Math.min(Math.max(Number((req.data as { days?: number } | null)?.days) || 30, 1), 92);
  const from = jstDay(Date.now() - (days - 1) * 86400e3);
  const aiSnap = await db.collection('costs').where('day', '>=', from).orderBy('day', 'desc').get();
  const ai = aiSnap.docs.map((d) => {
    const v = d.data();
    return { day: v.day as string, calls: v.calls ?? 0, inTok: v.inTok ?? 0, outTok: v.outTok ?? 0, usd: v.usd ?? 0, priced: v.priced !== false };
  });

  const table = BILLING_TABLE.value().trim();
  let gcp: { configured: boolean; error?: string; byService: unknown[]; byDay: unknown[] } = { configured: false, byService: [], byDay: [] };
  if (table) {
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_]+\.[A-Za-z0-9_]+$/.test(table)) {
      gcp = { configured: true, error: 'BILLING_TABLE の形式が正しくありません', byService: [], byDay: [] };
    } else {
      const bq = new BigQuery();
      const net = 'SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0))';
      const where = 'usage_start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @days DAY) AND project.id = @project';
      const opts = { params: { days, project: process.env.GCLOUD_PROJECT ?? '' }, maximumBytesBilled: String(1e9) };
      try {
        const [byService] = await bq.query({
          query: `SELECT service.description AS service, currency, ROUND(${net}, 2) AS cost FROM \`${table}\` WHERE ${where} GROUP BY service, currency ORDER BY cost DESC`,
          ...opts,
        });
        const [byDay] = await bq.query({
          query: `SELECT FORMAT_TIMESTAMP('%F', usage_start_time, 'Asia/Tokyo') AS day, currency, ROUND(${net}, 2) AS cost FROM \`${table}\` WHERE ${where} GROUP BY day, currency ORDER BY day DESC`,
          ...opts,
        });
        gcp = { configured: true, byService, byDay };
      } catch (e) {
        gcp = { configured: true, error: String((e as Error).message ?? e).slice(0, 300), byService: [], byDay: [] };
      }
    }
  }
  return { days, from, ai, gcp };
}

/** お問い合わせが届いたら、NOTIFY_TO にメールで知らせる。書き込むのは mailLog だけ（循環しない） */
export const notifyContact = onDocumentCreated(
  { document: 'contacts/{id}', maxInstances: 2, concurrency: 1, timeoutSeconds: 30, secrets: [SMTP_URL], retry: false },
  async (event) => {
    const v = event.data?.data();
    if (!v) return;
    const day = jstDay();
    const logRef = db.doc(`mailLog/${day}`);
    const ok = await db.runTransaction(async (tx) => {
      const n = ((await tx.get(logRef)).get('n') as number | undefined) ?? 0;
      if (n >= MAIL_DAILY_LIMIT) return false;
      tx.set(logRef, { day, n: n + 1 }, { merge: true });
      return true;
    });
    if (!ok) return;
    const purpose: Record<string, string> = {
      collaboration: 'コラボレーションを希望',
      correction: '内容の訂正・削除の依頼',
      bug: '不具合の報告',
      press: '取材・報道',
      other: 'そのほか',
    };
    const clip = (x: unknown, n: number) => String(x ?? '').replace(/[\r\n]+/g, ' ').slice(0, n);
    const text = [
      `種類：${purpose[v.purpose as string] ?? v.purpose}`,
      `お名前：${clip(v.name, 100)}`,
      `メール：${clip(v.email, 200)}`,
      `所属：${clip(v.affiliation, 200)}`,
      `言語：${clip(v.lang, 5)}`,
      `利用者ID：${clip(v.uid ?? '（サインインなし）', 60)}`,
      '',
      String(v.message ?? '').slice(0, 4000),
      '',
      `Firestore：contacts/${event.params.id}`,
    ].join('\n');
    const replyTo = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v.email ?? '')) ? String(v.email) : undefined;
    await createTransport(SMTP_URL.value()).sendMail({
      from: MAIL_FROM.value(),
      to: NOTIFY_TO.value(),
      replyTo,
      subject: `【未来の教科書】お問い合わせ：${purpose[v.purpose as string] ?? v.purpose}（${clip(v.name, 40)}）`,
      text,
    });
  },
);
