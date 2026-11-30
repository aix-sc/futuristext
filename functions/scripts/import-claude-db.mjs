#!/usr/bin/env node
/**
 * claude.ai の「未来の教科書」の共有データベースから書き出した JSON を、Firestore（app_*）へ移す。
 *
 * 使い方（Mac のターミナル。リポジトリの直下で）：
 *   gcloud auth application-default login
 *   node functions/scripts/import-claude-db.mjs <書き出したフォルダ> --project futuristext-prod --dry-run
 *   node functions/scripts/import-claude-db.mjs <書き出したフォルダ> --project futuristext-prod
 *
 * フォルダの形：<フォルダ>/<collection>/<doc_id>.json（中身は文書の値そのもの）
 * 書き込み先：app_<collection>/<doc_id>。同じ id があれば上書きする（何度実行しても同じ結果になる）。
 * 書き出したデータには個人情報（contacts のメールアドレスなど）が含まれるため、リポジトリには入れないこと。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const dry = args.includes('--dry-run');
const pi = args.indexOf('--project');
const projectId = pi >= 0 ? args[pi + 1] : process.env.GOOGLE_CLOUD_PROJECT;
const ALLOWED = ['added', 'collreq', 'contacts', 'feedback', 'notices', 'presets', 'requests', 'reviews', 'stories'];

if (!dir || !projectId) {
  console.error('使い方：node functions/scripts/import-claude-db.mjs <フォルダ> --project <プロジェクトID> [--dry-run]');
  process.exit(1);
}

initializeApp({ projectId });
const db = getFirestore();
let total = 0;
for (const coll of readdirSync(dir)) {
  const p = join(dir, coll);
  if (!statSync(p).isDirectory()) continue;
  if (!ALLOWED.includes(coll)) {
    console.log(`- ${coll}：対象外のため飛ばします`);
    continue;
  }
  const files = readdirSync(p).filter((f) => f.endsWith('.json'));
  let batch = db.batch();
  let n = 0;
  for (const f of files) {
    const id = f.replace(/\.json$/, '');
    const data = JSON.parse(readFileSync(join(p, f), 'utf8'));
    batch.set(db.doc(`app_${coll}/${id}`), { ...data, _migratedFrom: 'claude.ai' });
    n++;
    if (n % 400 === 0 && !dry) {
      await batch.commit();
      batch = db.batch();
    }
  }
  if (!dry && n % 400 !== 0) await batch.commit();
  total += n;
  console.log(`${dry ? '（試し）' : ''}app_${coll}：${n} 件`);
}
console.log(`${dry ? '試しに数えました' : '移しました'}：合計 ${total} 件（${projectId}）`);
