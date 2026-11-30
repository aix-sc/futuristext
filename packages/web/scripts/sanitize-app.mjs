// claude.ai のアーティファクト版の HTML を、公開版の本体（app/mirai.html）に変換する。
// 使い方：node scripts/sanitize-app.mjs <アーティファクト版の html>
// - 管理用タブのパスワードのハッシュと、非公開のスプレッドシート ID を消す（公開リポジトリに載せないため）
// - 有償版・年齢制限のエラーメッセージを足す
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) { console.error('usage: node scripts/sanitize-app.mjs <artifact.html>'); process.exit(1); }
let s = readFileSync(src, 'utf8');
const rep = (re, to, name) => {
  const n = (s.match(re) || []).length;
  if (n !== 1) { console.error(`sanitize: ${name} matched ${n} times`); process.exit(1); }
  s = s.replace(re, to);
};
rep(/const PW_HASH="[0-9a-f]{64}"/, 'const PW_HASH=""', 'PW_HASH');
rep(/const SHEET_ID="[A-Za-z0-9_-]+"/, 'const SHEET_ID=""', 'SHEET_ID');
rep(/const ERR=\{/, 'const ERR={upgrade_required:["この機能は有償版でご利用いただけます。","This is a paid feature."],age_restricted:["AIを使う機能は18歳以上の方に提供しています。","AI features are for people aged 18 or older."],', 'ERR');
const out = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'app', 'mirai.html');
writeFileSync(out, s);
console.log('sanitize: wrote ' + out);
