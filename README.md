# 未来の教科書 / FuturisText（公開版）

https://textbook.aix.sc/ で公開する「未来の教科書」のリポジトリです。運営：個人事業主 高橋雄介（屋号：AERODYNAMIC）。

## 構成

| 場所 | 内容 |
|---|---|
| `packages/web/app/mirai.html` | 教科書の本体（claude.ai のアーティファクト版を `scripts/sanitize-app.mjs` で公開用に変換したもの） |
| `packages/web/src/layer.ts` | 本体に重ねる層：サインアップ・サインイン・オンボーディング・有償版の判定・ダッシュボード（Vue 3 + TypeScript） |
| `packages/web/src/pages/` | `/contact`（お問い合わせ）と `/terms` `/privacy` `/tokushoho`（規約など） |
| `legal/` | 利用規約・個人情報保護方針・特定商取引法に基づく表示（Markdown、日英）。公開ページは GitHub のこのファイルを読み込んで表示する |
| `packages/web/src/appdb.ts` | 本体の共有データベース（claude.ai の `db`）を Firestore の `app_*` に置き換える |
| `functions/` | Cloud Functions：`ask`（AI・利用量と費用の記録）、`checkSponsor`（GitHub Sponsors の確認）、`access`（管理者・招待・提携先の権限）、`mail`（採点結果・依頼への返信・読み物の紹介のメール）、`adminCosts`（管理画面の費用）、`notifyContact`（お問い合わせをメールで通知） |
| `functions/scripts/import-claude-db.mjs` | claude.ai のデータベースから書き出した JSON を Firestore に移す |
| （管理者） | 管理者の一覧は Firestore の `admins`。管理者には `access` がカスタムクレーム `admin` を付ける。最初の管理者だけは `ADMIN_EMAIL`（関数の設定）で、一覧が空のときに一度だけ入る。追加・削除・招待はダッシュボードの画面で行う |
| `firestore.rules` | 利用者は自分のプロフィールだけを読み書き。有償版・権限・費用はサーバーだけが書く |
| `docs/SETUP.md` | はじめての準備（コンソールでの設定）の詳しい手順 |

UI は Vuetify を使わず、Vue 3 + SCSS で書いています。Vuetify の全体リセットの CSS が、教科書の本体のデザインを崩すためです。

## アーティファクト版の更新を取り込む

```
node packages/web/scripts/sanitize-app.mjs <アーティファクトからダウンロードした mirai.html>
```

管理用タブのパスワードのハッシュと非公開のスプレッドシート ID を消し、有償版のエラーメッセージを足します。画像（`public/img`）と古典の本文（`public/texts`）も、変わったときは差し替えます。

## はじめての準備（Firebase コンソール）

手順の詳細は [docs/SETUP.md](docs/SETUP.md) にあります。順番は次のとおりです。

1. プロジェクト `futuristext-prod` を作る（Google アナリティクスもオン）
2. Blaze プランにする
3. **予算アラートを設定し、通知が届くことを確かめる（最初に必ず）**
4. ログの取り込みと保持を絞る
5. Firestore を東京（`asia-northeast1`）に作る
6. Authentication：電話番号・メールリンク・Google・GitHub、SMS を送る国の絞り込み、承認済みドメイン
7. ウェブアプリを登録し、`packages/web/.env.production` を書く
8. Google アナリティクス（GA4）の設定
9. シークレット：`ANTHROPIC_API_KEY`・`GEMINI_API_KEY`・`GITHUB_SPONSORS_TOKEN`・`SMTP_URL`
10. 関数の設定値：`functions/.env.futuristext-prod`
11. 請求データを BigQuery へ（管理画面の費用）
12. カスタムドメイン `textbook.aix.sc`（ムームーDNS）
13. claude.ai のデータを移す（任意）

## 開発とデプロイ

```
yarn install
yarn dev
yarn build
firebase deploy --only firestore:rules,hosting --project futuristext-prod
firebase deploy --only functions --project futuristext-prod
```

`firebase deploy` は範囲を指定して実行します。関数はすべて `maxInstances` を指定済みです。

## AI の提供元について

既定は Anthropic（`AI_PROVIDER=anthropic`）です。Gemini API の追加利用規約は、18歳未満が利用しうるサービスの一部として API を使うことを禁じているためです。AI 機能はさらに、18歳以上・有償版の利用者に限っています。
