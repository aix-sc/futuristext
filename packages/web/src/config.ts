/**
 * 公開版の設定。リンク先や国番号を変えるときはここだけを直す。
 *
 * 規約・個人情報保護方針・サインインのリンク先：
 * ご指示では cpm.ozu-inc.com のURLでしたが、運営者を AERODYNAMIC、公開先を textbook.aix.sc としたため、
 * このサイト内のページ（GitHub の legal/ を読み込んで表示）とアプリ内のサインインを既定にしています。
 * cpm.ozu-inc.com に戻す場合は、下の terms / privacy / signin を書き換えてください。
 */
export const LINKS = {
  terms: '/terms',
  privacy: '/privacy',
  tokushoho: '/tokushoho',
  signin: '', // 空ならアプリ内のサインイン画面を開く
  contactCollab: '/contact?purpose=collaboration',
  sponsors: 'https://github.com/sponsors/aerodynamics',
};

/** 規約などの Markdown は GitHub で版管理し、公開ページはここから読む（読めないときは同梱の写しを使う） */
export const LEGAL_RAW_BASE = 'https://raw.githubusercontent.com/aix-sc/futuristext/main/legal/';
/** サインアップの案内を出すまでの時間と、閉じた後に再び出すまでの間隔 */
/** サインインしていない人が、サインアップの案内が出るまで教科書を見られる時間 */
export const CTA_DELAY_MS = 60 * 1000;

/** SMS を送る国。Firebase の「SMS region policy」の許可リストと必ず一致させる */
export const PHONE_COUNTRIES = [
  { code: '+81', ja: '日本', en: 'Japan' },
  { code: '+62', ja: 'インドネシア', en: 'Indonesia' },
  { code: '+66', ja: 'タイ', en: 'Thailand' },
  { code: '+1', ja: '米国', en: 'United States' },
];

export const FUNCTIONS_REGION = 'asia-northeast1';

/**
 * ほかのサイトへのリンクのプレビューに使う、外部の撮影サービスの画像の URL（{url} にリンク先が入る）。
 * 空のときはスクショを出さず、サイト名とリンクの文字だけを出す。
 * 例（thum.io）：'https://image.thum.io/get/width/640/crop/900/{url}'
 * 撮影サービスの利用条件と料金を確かめてから設定すること（docs/SETUP.md）。
 */
export const LINK_SHOT: string = '';
