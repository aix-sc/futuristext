#!/usr/bin/env node
/**
 * サインインのアカウント（Firebase Authentication）と、そのプロフィール（users）・AI の利用回数（usage）を、すべて削除する。
 * 公開前の試験で作ったアカウントを片付けるためのもの。教科書のデータ（app_*）・費用（costs）・お問い合わせ（contacts）は消さない。
 *
 * 使い方（Mac のターミナルで、リポジトリの直下で）：
 *   node functions/scripts/reset-users.mjs --project futuristext-prod          … 削除するものを一覧にするだけ
 *   node functions/scripts/reset-users.mjs --project futuristext-prod --yes    … 実際に削除する（元に戻せない）
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const pi = args.indexOf('--project');
const projectId = pi >= 0 ? args[pi + 1] : process.env.GOOGLE_CLOUD_PROJECT;
const yes = args.includes('--yes');
if (!projectId) {
  console.error('使い方：node functions/scripts/reset-users.mjs --project <プロジェクトID> [--yes]');
  process.exit(1);
}

initializeApp({ projectId });
const auth = getAuth();
const db = getFirestore();

const users = [];
let token;
do {
  const page = await auth.listUsers(1000, token);
  users.push(...page.users);
  token = page.pageToken;
} while (token);

console.log(`アカウント：${users.length} 件（${projectId}）`);
for (const u of users) {
  const providers = u.providerData.map((p) => p.providerId).join(', ') || '-';
  console.log(`- ${u.uid}  ${u.phoneNumber ?? ''}  ${u.email ?? ''}  [${providers}]  作成 ${u.metadata.creationTime}`);
}
const profiles = (await db.collection('users').listDocuments()).length;
const usage = (await db.collection('usage').listDocuments()).length;
console.log(`プロフィール（users）：${profiles} 件、AI の利用回数（usage）：${usage} 件`);

if (!yes) {
  console.log('\n一覧だけを出しました。削除するときは、最後に --yes を付けて実行してください（元に戻せません）。');
  process.exit(0);
}

if (users.length) {
  const r = await auth.deleteUsers(users.map((u) => u.uid));
  console.log(`アカウントを削除しました：${r.successCount} 件（失敗 ${r.failureCount} 件）`);
  r.errors.forEach((e) => console.log(`  失敗：${users[e.index].uid} ${e.error.message}`));
}
for (const name of ['users', 'usage']) {
  await db.recursiveDelete(db.collection(name));
  console.log(`${name} を削除しました`);
}
