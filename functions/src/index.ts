/**
 * 未来の教科書（FuturisText）公開版の Cloud Functions。
 *
 * 課金事故を防ぐため、すべての関数に maxInstances / concurrency / timeoutSeconds を書く。
 * 自分自身のホストへ HTTP リクエストを送らない。Firestore トリガーは使わない（循環を作らない）。
 * 外部への呼び出しは、AI の提供元（Anthropic または Google）と GitHub の API だけ。
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { defineSecret, defineString } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { setGlobalOptions } from 'firebase-functions/v2';

initializeApp();
setGlobalOptions({ region: 'asia-northeast1' });

const db = getFirestore();

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const GITHUB_SPONSORS_TOKEN = defineSecret('GITHUB_SPONSORS_TOKEN');

/** AI の提供元。Gemini API の規約は 18 歳未満が利用しうるサービスでの利用を禁じているため、既定は anthropic。 */
const AI_PROVIDER = defineString('AI_PROVIDER', { default: 'anthropic' });
const ANTHROPIC_MODEL = defineString('ANTHROPIC_MODEL', { default: 'claude-sonnet-5-5' });
const GEMINI_MODEL = defineString('GEMINI_MODEL', { default: 'gemini-2.5-flash' });
/** 1人1日あたりの AI 呼び出しの上限 */
const AI_DAILY_LIMIT = defineString('AI_DAILY_LIMIT', { default: '100' });
/** 管理者のメールアドレス（確認済みのもの） */
const ADMIN_EMAIL = defineString('ADMIN_EMAIL', { default: 'y@aix.sc' });
/** 支援を受ける GitHub アカウント */
const SPONSORABLE_LOGIN = defineString('SPONSORABLE_LOGIN', { default: 'aerodynamics' });

const PAID_RECHECK_MS = 24 * 3600 * 1000;
const MAX_INPUT_CHARS = 120000;

type Msg = { role: 'user' | 'assistant'; content: string };

function ageOn(birthdate: string | undefined, now = new Date()): number | null {
  if (!birthdate || !/^\d{4}-\d{2}-\d{2}$/.test(birthdate)) return null;
  const [y, m, d] = birthdate.split('-').map(Number);
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

function isAdminToken(token: { email?: string; email_verified?: boolean } | undefined): boolean {
  return !!token && token.email_verified === true && token.email === ADMIN_EMAIL.value();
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

async function callAnthropic(msgs: Msg[], json: boolean): Promise<string> {
  const system = json ? 'Reply with JSON only. No prose, no code fences.' : undefined;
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
  const body = (await res.json()) as { content?: { type: string; text?: string }[] };
  return (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
}

async function callGemini(msgs: Msg[], json: boolean): Promise<string> {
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
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return (body.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
}

/** 1日の回数を数え、上限を超えていれば止める（トランザクション） */
async function countUsage(uid: string): Promise<void> {
  const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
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

/** AI に質問する（有償版・18歳以上） */
export const ask = onCall(
  { maxInstances: 5, concurrency: 10, timeoutSeconds: 60, secrets: [ANTHROPIC_API_KEY, GEMINI_API_KEY, GITHUB_SPONSORS_TOKEN] },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'sign in');
    const uid = req.auth.uid;
    const admin = isAdminToken(req.auth.token as { email?: string; email_verified?: boolean });
    const snap = await db.doc(`users/${uid}`).get();
    const prof = snap.data() ?? {};
    if (!admin) {
      const age = ageOn(prof.birthdate as string | undefined);
      if (age === null || age < 18) throw new HttpsError('permission-denied', 'age_restricted');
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
    const text = AI_PROVIDER.value() === 'gemini' ? await callGemini(msgs, json) : await callAnthropic(msgs, json);
    if (!text) throw new HttpsError('internal', 'empty_completion');
    return { text };
  },
);

/** 提携先アカウントに A〜D の権限を付ける（管理者のみ） */
export const setPartnerRoles = onCall(
  { maxInstances: 2, concurrency: 5, timeoutSeconds: 20 },
  async (req) => {
    if (!isAdminToken(req.auth?.token as { email?: string; email_verified?: boolean } | undefined)) {
      throw new HttpsError('permission-denied', 'admin only');
    }
    const { email, phone, roles } = (req.data ?? {}) as { email?: string; phone?: string; roles?: string[] };
    const valid = (roles ?? []).filter((r) => ['A', 'B', 'C', 'D'].includes(r));
    let target;
    try {
      target = email ? await getAuth().getUserByEmail(email) : phone ? await getAuth().getUserByPhoneNumber(phone) : null;
    } catch {
      target = null;
    }
    if (!target) throw new HttpsError('not-found', 'user not found');
    await db.doc(`users/${target.uid}`).set({ roles: valid }, { merge: true });
    return { uid: target.uid, roles: valid };
  },
);
