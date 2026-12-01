# はじめての準備（Firebase・Google Cloud のコンソール）

公開版（https://textbook.aix.sc/）を初めてデプロイするまでの手順です。上から順に進めてください。
画面の名前は 2026年11月時点のものです。表示が違うときは、近い名前の項目を探してください。

所要時間の目安：1〜2時間（DNS と証明書の反映待ち、請求データの初回の反映待ちを除く）。

---

## 0. Mac の準備（1回だけ）

ターミナルで次を実行します。

```
corepack enable
npm install -g firebase-tools
firebase login
gcloud auth login
gcloud auth application-default login
```

- `gcloud` が無いときは https://cloud.google.com/sdk/docs/install から入れます。
- `corepack enable` で、リポジトリが指定する Yarn 4.5.3 が使われます。

---

## 1. プロジェクトを作る

1. https://console.firebase.google.com/ を開き、「プロジェクトを作成」。
2. プロジェクト名に `futuristext-prod` と入れる。下に表示される **プロジェクト ID** を確かめる。
   - ID が `futuristext-prod` にならなかったとき（ほかで使われているとき）は、表示された ID を控え、リポジトリの `.firebaserc` と `packages/web/.env.production`・このファイルの `futuristext-prod` を、その ID に読み替えてください。
3. 「Google アナリティクスを有効にする」をオンのまま進め、アナリティクスのアカウントを選ぶ（無ければ作る）。
   - これで GA4 のプロパティができ、あとで使う **measurementId（G-XXXXXXX）** が発行されます。
4. 「プロジェクトを作成」。

## 2. Blaze プラン（従量課金）にする

電話番号の認証（SMS）と Cloud Functions には Blaze プランが要ります。

1. コンソール左下の「Spark」→「プランをアップグレード」→「Blaze」。
2. 請求先アカウントを選ぶ（または作る）。
   - イベント用など、使い捨てのプロジェクトと同じ請求先アカウントにしないことをおすすめします。事故で決済が止まると、同じアカウントのほかのプロジェクトも止まるためです。

## 3. 予算アラートを設定し、通知が届くことを確かめる（最初に必ず）

**何かをデプロイする前に行います。**

1. https://console.cloud.google.com/billing を開き、請求先アカウントを選ぶ →「予算とアラート」→「予算を作成」。
2. 範囲：「プロジェクト」で `futuristext-prod` だけを選ぶ。
3. 金額：「指定金額」で、平常の想定の3〜5倍（たとえば ¥5,000）。
4. しきい値：実費の 50%・90%・100% に加え、「予測」の 100% を追加する。
5. 通知（「アクション」）：
   - 「請求先アカウントの管理者とユーザーにメールでアラートを送信」をオン。
   - 「Monitoring のメール通知チャネルをこの予算にリンクする」をオン →「通知チャネルを管理」で、メールのチャネルに **自分が毎日読むアドレス**（例：y@aix.sc、hey@aix.sc）を追加 → 戻ってそのチャネルを選ぶ（5つまで）。
6. 「保存」。

**届くことの確かめ方**：Google Cloud の説明では、予算の通知には「試しに送る」機能がなく、利用額がゼロのあいだはメールが送られず、最初のメールまで数時間かかることがあります。そこで、

1. いったん金額を **¥10** にして保存しておき、
2. 4章以降を進めて最初のデプロイをする（Artifact Registry の保管料など、少額の費用が出ます）、
3. 翌日までに「予算の 50% を超えました」などのメールが、手順5のアドレスに届くことを確かめ、
4. 届いたら金額を ¥5,000 などに戻す。

届かないときは、迷惑メールのフォルダ、チャネルのアドレスの綴り、手順5のオン／オフを確かめてください。届かないまま公開しないでください。

## 4. ログの取り込みと保持を絞る

費用の多くはログです。ターミナルで：

```
gcloud logging sinks update _Default --log-filter='severity >= WARNING' --project=futuristext-prod
gcloud logging buckets update _Default --location=global --retention-days=7 --project=futuristext-prod
```

## 5. Firestore を作る

1. Firebase コンソール →「構築」→「Firestore Database」→「データベースを作成」。
2. エディションを選ぶ画面が出たら「Standard」。
3. ロケーション：**`asia-northeast1`（東京）**。あとから変えられません。
4. 「本番環境モード」で作成（ルールは、あとでリポジトリの `firestore.rules` をデプロイします）。

## 5.5 Storage（コレクションの申請に添付するファイル）

1. Firebase コンソール →「構築」→「Storage」→「始める」。
2. ロケーションは **`asia-northeast1`（東京）**、「本番環境モード」で作成。
3. ルールは、リポジトリの `storage.rules` をデプロイして入れます（`firebase deploy --only storage`）。

## 6. Authentication（サインインの方法）

Firebase コンソール →「構築」→「Authentication」→「始める」→「ログイン方法」で、次の4つを有効にします。

| 方法 | 設定 |
|---|---|
| 電話番号 | 有効にする。開発中は「テスト用の電話番号」に番号と確認コードを登録しておくと、SMS を送らずに試せます |
| メール／パスワード | 有効にし、**「メールリンク（パスワードなしでログイン）」もオン**にする |
| Google | 有効にし、プロジェクトのサポートメール（例：hey@aix.sc）を選ぶ |
| GitHub | 下の手順で GitHub の OAuth App を作り、Client ID と Client Secret を入れる |

### GitHub の OAuth App

1. GitHub の「GitHub を有効にする」画面に表示される **コールバック URL**（`https://futuristext-prod.firebaseapp.com/__/auth/handler`）をコピー。
2. https://github.com/settings/developers →「OAuth Apps」→「New OAuth App」。
   - Application name：`FuturisText`
   - Homepage URL：`https://textbook.aix.sc`
   - 「Redirect URIs」の「Redirect URI」：手順1の URL（以前の画面では「Authorization callback URL」という名前でした）
   - 「Allow wildcard matching」と「Enable Device Flow」はオフのまま。「Expire user access tokens」はオンのままでかまいません
3. 「Register application」→「Generate a new client secret」。
4. Client ID と Client Secret を Firebase の GitHub の画面に貼って保存。

### SMS を送る国を絞る

不正な SMS 送信（料金の発生）を防ぐため、送り先の国を限ります。

1. Authentication →「設定」→「SMS region policy」（SMS のリージョンポリシー）。
2. 「Allow」（許可リスト）を選び、**日本・インドネシア・タイ・米国** だけを選んで保存。
   - この一覧は `packages/web/src/config.ts` の `PHONE_COUNTRIES` と必ず一致させます。国を増やすときは両方を直します。
3. SMS は1通ごとに料金がかかります（Identity Platform の料金表）。

### 承認済みドメイン

Authentication →「設定」→「承認済みドメイン」→「ドメインの追加」で `textbook.aix.sc` を足します。

## 7. ウェブアプリを登録し、設定を `.env.production` に書く

1. コンソールの歯車 →「プロジェクトの設定」→「全般」→「マイアプリ」→ ウェブ（`</>`）。
2. ニックネーム `futuristext-web` で登録（Hosting の設定はここではしなくてかまいません）。
3. 表示された `firebaseConfig` の値を、`packages/web/.env.production` に書きます（ファイルは `.env.example` をコピーして作る）：

```
VITE_FIREBASE_API_KEY=（apiKey）
VITE_FIREBASE_AUTH_DOMAIN=futuristext-prod.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=futuristext-prod
VITE_FIREBASE_STORAGE_BUCKET=（storageBucket）
VITE_FIREBASE_MESSAGING_SENDER_ID=（messagingSenderId）
VITE_FIREBASE_APP_ID=（appId）
VITE_FIREBASE_MEASUREMENT_ID=（measurementId：G- で始まる値）
```

- Web の `apiKey` は、ブラウザに渡す前提の値で、秘密ではありません（守りは `firestore.rules` と承認済みドメインで行います）。
- `measurementId` が無いときは「プロジェクトの設定」→「統合」→「Google Analytics」で有効にすると表示されます。

## 8. Google アナリティクス（GA4）

`measurementId` を書くと、次の出来事が GA4 に記録されます（電話番号・メール・名前・問い合わせの本文は送りません）。

| 出来事 | いつ |
|---|---|
| `cta_view` | サインアップの案内を表示した |
| `sign_up` / `login` | 電話番号で登録・サインインした（`method`：phone・google・email_link） |
| `onboarding_complete` | オンボーディングを終えた（`method`、`attribute`） |
| `upgrade_view` | 有償版の案内を表示した（`reason`：tools・ai・nopr） |
| `sponsor_check` | GitHub Sponsors の支援を確かめた（`plan`） |
| `tools_open` | 「ツール」を開こうとした（`paid`） |
| `ask_ai` | AI に質問した |
| `exclude_pr_toggle` | 有償版の人が「PRを含めない」を切り替えた |
| `contact_submit` | お問い合わせを送った（`purpose`） |

GA4 の管理画面でのおすすめの設定：

1. https://analytics.google.com/ →「管理」→「データの収集と修正」→「データ保持」を 14 か月にする。
2. 同じく「データの収集」で「Google シグナル」はオフのまま（個人情報保護方針の範囲を超えないため）。
3. `reason` や `purpose` で集計したいときは「管理」→「カスタム定義」→「カスタム ディメンションを作成」（範囲：イベント）で、パラメータ名を登録します。

## 9. シークレット（秘密の値）を登録する

リポジトリの直下で：

```
firebase use futuristext-prod
firebase functions:secrets:set ANTHROPIC_API_KEY
firebase functions:secrets:set GEMINI_API_KEY
firebase functions:secrets:set GITHUB_SPONSORS_TOKEN
firebase functions:secrets:set SMTP_URL
```

それぞれ、入力を求められたら値を貼ります（画面には表示されません）。

| 名前 | 値 |
|---|---|
| `ANTHROPIC_API_KEY` | https://console.anthropic.com/ →「API Keys」で作ったキー。あわせて「Limits」で **月の利用上限** を設定してください |
| `GEMINI_API_KEY` | Gemini に切り替えないあいだは使いません。`unused` などの文字を入れておきます（関数が参照するため、未登録だとデプロイが止まります） |
| `GITHUB_SPONSORS_TOKEN` | 支援を受ける GitHub アカウント（aerodynamics）**本人** の Personal access token（classic）。スコープは `read:user`（必要なら `read:org`）。⚠️ 必要なスコープは GitHub の公式文書では確かめられていません（第三者の解説による）。デプロイ後、支援者のアカウントで「GitHub を連携して支援を確認」が有償版になることを必ず確かめてください |
| `SMTP_URL` | お問い合わせの通知メールを送るための接続先。下の説明を参照 |

### `SMTP_URL`（お問い合わせをメールで受け取る）

お問い合わせフォームに送信があると、`notifyContact` 関数が **hey@aix.sc** にメールを送ります（1日 50 通まで）。

hey@aix.sc が Google Workspace（Gmail）のアカウントの場合：

1. そのアカウントで 2 段階認証をオンにする。
2. https://myaccount.google.com/apppasswords で「アプリ パスワード」を作る（16文字）。
   - Workspace の管理者がアプリ パスワードを禁止している場合は作れません。管理コンソールで許可するか、別の SMTP サービスを使います。
3. 値は次の形です（`@` は `%40` に置き換え、アプリ パスワードの空白は詰める）：

```
smtps://hey%40aix.sc:アプリパスワード@smtp.gmail.com:465
```

- hey@aix.sc が別名（エイリアス）やグループで、ログインできるアカウントではない場合は、ログインできるアカウント（例：y@aix.sc）で上の手順を行い、`functions/.env.futuristext-prod` の `MAIL_FROM` をそのアカウントのアドレスにします。送り先は `NOTIFY_TO=hey@aix.sc` のままで届きます。

## 10. 関数の設定値（`functions/.env.futuristext-prod`）

`functions/.env.example` をコピーして `functions/.env.futuristext-prod` を作ります（Git には入りません）。

```
cp functions/.env.example functions/.env.futuristext-prod
```

`BILLING_TABLE` は次の 11 章で決まります。最初は空のままでかまいません（費用の画面で「まだ読み込んでいません」と表示されます）。

AI の料金（`ANTHROPIC_USD_PER_MTOK_IN` = 2、`…_OUT` = 10）は、Claude Sonnet 5.5 の料金表（https://platform.claude.com/docs/en/about-claude/pricing 、2026年11月30日に確認）の値です。モデルや料金が変わったら、ここを書き換えます。

## 11. 請求データを BigQuery へ（管理画面の「Google Cloud の請求」）

管理画面のダッシュボードに Google Cloud の費用を出すための設定です。

1. https://console.cloud.google.com/apis/library/bigquery.googleapis.com?project=futuristext-prod で BigQuery API を「有効にする」。
2. https://console.cloud.google.com/bigquery?project=futuristext-prod で、プロジェクト名の「︙」→「データセットを作成」。
   - データセット ID：`billing`
   - ロケーション：`asia-northeast1`（東京）
3. https://console.cloud.google.com/billing →請求先アカウント →「課金データのエクスポート」→「BigQuery エクスポート」タブ →「標準の使用料金」の「設定を編集」。
   - プロジェクト：`futuristext-prod`、データセット：`billing` → 保存。
4. 数時間〜1日後、データセット `billing` に `gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX` という表ができます。
5. その名前を `functions/.env.futuristext-prod` に書きます：

```
BILLING_TABLE=futuristext-prod.billing.gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX
```

6. 関数が BigQuery を読めるように、関数の実行アカウントに権限を付けます。プロジェクト番号は「プロジェクトの設定」→「全般」に表示されます。

```
gcloud projects add-iam-policy-binding futuristext-prod --member="serviceAccount:プロジェクト番号-compute@developer.gserviceaccount.com" --role="roles/bigquery.jobUser"
gcloud projects add-iam-policy-binding futuristext-prod --member="serviceAccount:プロジェクト番号-compute@developer.gserviceaccount.com" --role="roles/bigquery.dataViewer"
```

- 請求データは、エクスポートを始めた後のものから入ります。
- 管理画面からの読み取りは、1回あたり最大 1GB に制限しています（この規模の表では 1 回あたり数 MB 程度の見込みです）。

## 12. カスタムドメイン（textbook.aix.sc）とムームーDNS

1. Firebase コンソール →「構築」→「Hosting」→「始める」（説明は飛ばしてかまいません）→「カスタムドメインを追加」→ `textbook.aix.sc`。
2. 表示される DNS レコード（種類・ホスト名・値。多くは **TXT** と **A**、または **CNAME**）を控える。
3. ムームードメインにログイン →「ドメイン管理」→「ムームーDNS」→ `aix.sc` の「変更」→「カスタム設定」。
4. 「設定2」に、手順2のレコードを1行ずつ追加：
   - サブドメイン：`textbook`
   - 種別：表示された種類（TXT / A / CNAME）
   - 内容：表示された値
5. 「セットアップ情報変更」で保存。**`aix.sc` のほかの行（aix.sc 本体やメールの MX など）は消さないでください。**
6. Firebase の画面で「確認」。反映と証明書の発行に、数十分〜24時間ほどかかります。

## 13. claude.ai のデータを移す（任意）

claude.ai の「未来の教科書」に貯まっている、再検索で追加した出来事・評価・アイディア・依頼などを Firestore に移します。
書き出したデータ（`futuristext-migration/dbexport`）には個人情報が含まれるため、リポジトリの外に置いてあります。

```
node functions/scripts/import-claude-db.mjs ~/firebase/futuristext-migration/dbexport --project futuristext-prod --dry-run
node functions/scripts/import-claude-db.mjs ~/firebase/futuristext-migration/dbexport --project futuristext-prod
```

1行目は件数を数えるだけです。件数を確かめてから2行目を実行します。何度実行しても同じ結果になります。

## 14. デプロイ

```
yarn install
yarn build
firebase deploy --only firestore:rules,firestore:indexes,hosting --project futuristext-prod
firebase deploy --only functions --project futuristext-prod
```

`firebase deploy` は必ず `--only` を付けます。

## 15. デプロイ後に確かめること

1. https://textbook.aix.sc/ で教科書が開き、12 秒後にサインアップの案内が出る。
2. 自分の電話番号に SMS が届き、オンボーディングが終わる。
3. y@aix.sc（確認済み）を連携してサインインすると、管理用のタブとダッシュボード、ダッシュボードの「費用（管理者）」が見える。
4. https://textbook.aix.sc/contact から送ったお問い合わせが、hey@aix.sc にメールで届く。
5. 翌日、Google Cloud の課金のダッシュボードと、Firebase コンソール →「Functions」→「ダッシュボード」で関数ごとの呼び出し回数を見る（特定の関数だけが極端に多くないか）。
   - 4章でログを WARNING 以上に絞ったため、呼び出しの回数はログではなく、この画面（Cloud Monitoring の数値）で確かめます。

## リンクのプレビュー（任意）

- Wikipedia へのリンクは、マウスを重ねると記事の要約（代表画像・題名・冒頭）を出します。設定は要りません。
- ほかのサイトへのリンクは、既定ではサイト名とリンクの文字だけを出します。
  スクショを出すときは、外部の撮影サービスの利用条件と料金を確かめたうえで、
  `packages/web/src/config.ts` の `LINK_SHOT` に画像の URL（`{url}` にリンク先が入る）を書きます。
  例（thum.io）：`https://image.thum.io/get/width/640/crop/900/{url}`

## URL での指定（ダイレクトリンク）

画面の状態は URL に書かれ、そのまま共有できます（アドレスバーの URL をコピーするだけ）。手で書くときは次のとおりです。

| キー（略記） | 値 | 例 |
|---|---|---|
| `view`（`v`） | `play` 見る・再生／`filter` 絞る／`read` 読む／`stories` 読み物／`ask` 訊く／`map` 地図だけ | `view=read` |
| `event`（`e`） | 出来事・作品の ID | `event=w001` |
| `topic`（`t`） | プリセット。英語名から作る名前（一部でも1つに決まればよい）か `p0` のようなキー | `topic=beer-and-ipa`、`t=beer_ipa` |
| `coll`（`c`） | データコレクション。1文字の記号（大文字・小文字を区別）か英語名。複数は `,`。`ad` は広告（PR）だけ | `c=B`、`coll=japan,world`、`coll=ad` |
| `years`（`y`） | 年の範囲。紀元前は負の数 | `y=1940~1950`、`y=-3000~500` |
| `story`（`s`） | 読み物の ID | `story=b-sakoku` |
| `tab` | 読むのタブ（`ov` 概説／`table` 年表／`fig`／`qa`／`calc`／`export`／`eval`） | `tab=ov` |

- `view` を書かないときは `play`（読み物を指定したときは `stories`）。何も指定しなければ、いつもの画面で開きます。
- ハッシュ（`/#e=w001`）や短いパス（`/e/w001`、`/t/history-of-ai`、`/c/B`、`/s/b-sakoku`）でも書けます。
- 例：`https://textbook.aix.sc/?event=w001`、`https://textbook.aix.sc/e/w001`、`https://textbook.aix.sc/?view=read&topic=history-of-ai&tab=table`
