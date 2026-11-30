# 未来の教科書 / FuturisText（公開版）

https://textbook.aix.sc/ で公開する「未来の教科書」のリポジトリです。運営：個人事業主 高橋雄介（屋号：AERODYNAMIC）。

## 構成

| 場所 | 内容 |
|---|---|
| `packages/web/app/mirai.html` | 教科書の本体（claude.ai のアーティファクト版を `scripts/sanitize-app.mjs` で公開用に変換したもの） |
| `packages/web/src/layer.ts` | 本体に重ねる層：サインアップ・サインイン・オンボーディング・有償版の判定・ダッシュボード（Vue 3 + TypeScript） |
| `packages/web/src/pages/` | `/contact`（お問い合わせ）と `/terms` `/privacy` `/tokushoho`（規約など） |
| `legal/` | 利用規約・個人情報保護方針・特定商取引法に基づく表示（Markdown、日英）。公開ページは GitHub のこのファイルを読み込んで表示する |
| `functions/` | Cloud Functions：`ask`（AI）、`checkSponsor`（GitHub Sponsors の確認）、`setPartnerRoles`（提携先の権限） |
| `firestore.rules` | 利用者は自分のプロフィールだけを読み書き。有償版・権限はサーバーだけが書く |

UI は Vuetify を使わず、Vue 3 + SCSS で書いています。Vuetify の全体リセットの CSS が、教科書の本体のデザインを崩すためです。

## アーティファクト版の更新を取り込む

```
node packages/web/scripts/sanitize-app.mjs <アーティファクトからダウンロードした mirai.html>
```

管理用タブのパスワードのハッシュと非公開のスプレッドシート ID を消し、有償版のエラーメッセージを足します。画像（`public/img`）と古典の本文（`public/texts`）も、変わったときは差し替えます。

## はじめての準備（Firebase コンソール）

1. プロジェクト `futuristext-prod` を作り、Blaze プランにする。**最初に予算アラート（予測値の通知あり）を設定し、通知が届くことを確かめる。**
2. Firestore を `asia-northeast1`（東京）で作る。
3. Authentication のログイン方法で、電話番号・メールリンク（パスワードなし）・Google・GitHub を有効にする。GitHub は GitHub の OAuth App を作って Client ID / Secret を入れる。
4. Authentication の設定 → SMS region policy を「許可」にし、`src/config.ts` の `PHONE_COUNTRIES` と同じ国（JP・ID・TH・MY・SG・US/CA）だけにする。
5. 承認済みドメインに `textbook.aix.sc` を足す。Hosting のカスタムドメインに `textbook.aix.sc` を足し、表示された DNS レコードをムームーDNS に登録する。
6. ウェブアプリを登録し、表示された設定を `packages/web/.env.production` に書く（`.env.example` を参照。Web の apiKey は公開前提の値）。Google アナリティクスを有効にする場合は measurementId も。
7. シークレットを登録する：

```
firebase functions:secrets:set ANTHROPIC_API_KEY
firebase functions:secrets:set GEMINI_API_KEY
firebase functions:secrets:set GITHUB_SPONSORS_TOKEN
```

`GEMINI_API_KEY` は Gemini に切り替えるとき以外は空の値でかまいません。`GITHUB_SPONSORS_TOKEN` は、支援を受ける GitHub アカウント（aerodynamics）本人のトークンです（`isSponsoringViewer` を使うため）。

8. ログの取り込みと保持を絞る：

```
gcloud logging sinks update _Default --log-filter='severity >= WARNING' --project=futuristext-prod
gcloud logging buckets update _Default --location=global --retention-days=7 --project=futuristext-prod
```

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
