<script setup lang="ts">
import { computed, ref } from 'vue';
import PhoneAuth from './PhoneAuth.vue';
import Onboarding from './Onboarding.vue';
import { LINKS } from '../config';
import {
  authErrorText,
  close,
  deleteMyAccount,
  doSignOut,
  linkGoogle,
  photoURL,
  isOnboarded,
  isPaid,
  linkGithubAndCheck,
  open,
  sendEmailLink,
  signInGoogle,
  state,
} from '../store';
import { L, lang, setOverlayLang } from '../i18n';

const signinTab = ref<'phone' | 'email' | 'google'>('phone');
const signinEmail = ref('');
const signinSent = ref(false);
const busy = ref(false);
const err = ref('');
const githubMsg = ref('');

const withLang = (u: string) => u + (u.includes('?') ? '&' : '?') + 'lang=' + lang();
const upgradeTitle = computed(() =>
  state.upgradeReason === 'tools'
    ? L('「ツール」は有償版の機能です', '“Tools” is a paid feature')
    : state.upgradeReason === 'nopr'
      ? L('「PRを含めない」は有償版の機能です', '“Exclude PR” is a paid feature')
      : L('「AIに質問する」は有償版の機能です', '“Ask AI” is a paid feature'),
);
const legal = computed(() => ({ terms: withLang(LINKS.terms), privacy: withLang(LINKS.privacy), tokushoho: withLang(LINKS.tokushoho) }));

function openSignin() {
  if (LINKS.signin) {
    window.open(LINKS.signin, '_blank', 'noopener');
    return;
  }
  signinSent.value = false;
  open('signin');
}

function afterPhone() {
  if (isOnboarded()) close();
  else open('onboard');
}

async function sendSigninLink() {
  err.value = '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(signinEmail.value.trim())) {
    err.value = L('メールアドレスを入力してください。', 'Please enter your email address.');
    return;
  }
  busy.value = true;
  try {
    await sendEmailLink(signinEmail.value.trim(), 'signin');
    signinSent.value = true;
  } catch (e) {
    err.value = authErrorText(e);
  } finally {
    busy.value = false;
  }
}

async function google() {
  err.value = '';
  busy.value = true;
  try {
    // 同じメールアドレスのアカウントが見つかってリンクを送ったときは、案内（notice）を出したままにする
    if ((await signInGoogle()) === 'signed-in') close();
  } catch (e) {
    err.value = authErrorText(e);
  } finally {
    busy.value = false;
  }
}

async function github() {
  githubMsg.value = '';
  busy.value = true;
  try {
    const plan = await linkGithubAndCheck();
    githubMsg.value =
      plan === 'paid'
        ? L('ご支援を確認しました。有償版の機能が使えます。', 'Your sponsorship is confirmed. Paid features are now on.')
        : L('ご支援がまだ確認できません。GitHub Sponsors で支援した後に、もう一度お試しください。', 'We could not find your sponsorship yet. Please sponsor on GitHub, then try again.');
  } catch (e) {
    githubMsg.value = authErrorText(e);
  } finally {
    busy.value = false;
  }
}

const identity = computed(() => {
  const u = state.user;
  if (!u) return '';
  return [u.phoneNumber, u.email].filter(Boolean).join(' ・ ');
});
/** サインインの方法（パスワードは使っていない：電話番号の確認コード・メールのリンク・Google・GitHub） */
const providers = computed(() => {
  const ids = (state.user?.providerData ?? []).map((p) => p.providerId);
  const names: Record<string, [string, string]> = {
    phone: ['電話番号（確認コード）', 'Phone (code)'],
    password: ['メールのリンク', 'Email link'],
    'google.com': ['Google', 'Google'],
    'github.com': ['GitHub（支援の確認）', 'GitHub (sponsorship)'],
  };
  return ids.map((id) => (names[id] ? L(names[id][0], names[id][1]) : id));
});
const hasGoogle = computed(() => (state.user?.providerData ?? []).some((p) => p.providerId === 'google.com'));
const accMsg = ref('');
async function addGoogle() {
  accMsg.value = '';
  busy.value = true;
  try {
    await linkGoogle();
    await state.user?.reload();
    accMsg.value = L('Google を連携しました。次からは Google でもサインインできます。', 'Google is linked. You can also sign in with Google.');
  } catch (e) {
    accMsg.value = authErrorText(e);
  } finally {
    busy.value = false;
  }
}
async function leave() {
  accMsg.value = '';
  const ok = window.confirm(
    L(
      '退会すると、アカウントと、プロフィール・AI の利用回数・添付したファイルなどのデータを削除します。元に戻せません。\n\nGitHub Sponsors の支援は、この操作では止まりません。止めるときは GitHub で解約してください。\n\n退会しますか？',
      'Leaving deletes your account and your data (profile, AI usage, attached files and more). This cannot be undone.\n\nThis does not stop your GitHub Sponsors sponsorship. Cancel it on GitHub if you wish.\n\nDelete your account?',
    ),
  );
  if (!ok) return;
  busy.value = true;
  try {
    await deleteMyAccount();
  } catch (e) {
    const m = (e as { message?: string })?.message ?? '';
    accMsg.value =
      m === 'admin_cannot_delete'
        ? L('管理者は退会できません。先に、ほかの管理者に管理者の一覧から外してもらってください。', 'Administrators cannot leave. Ask another administrator to remove you from the administrators first.')
        : authErrorText(e);
  } finally {
    busy.value = false;
  }
}

/**
 * 案内の画面の言語だけを切り替える（後ろの教科書は描き直さない。重く、画面がカクつくため）。
 * 選んだ言語は URL の ?lang= と保存した設定に書き、案内を閉じたときに教科書にも反映する（layer.ts）。
 */
function setLang(to: 'ja' | 'en'): void {
  if (lang() === to) return;
  setOverlayLang(to);
  try {
    localStorage.setItem('mirai.lang', to);
  } catch {
    /* 保存できない環境 */
  }
  try {
    const u = new URL(location.href);
    u.searchParams.set('lang', to);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch {
    /* URL を書き換えられない環境 */
  }
  // <html lang> は変えない（変えると後ろの教科書の全文字の組み直しが起きて重い）。教科書を切り替えるときに変わる
  state.langTick++;
}
</script>

<template>
  <div v-if="state.view !== 'none'" class="ft-veil" :class="'ft-v-' + state.view">
    <!-- 言語を切り替えたら中身だけを描き直す（背景のぼかしとフェードはやり直さない） -->
    <div :key="state.langTick" class="ft-contents">
      <!-- サインアップの案内 -->
      <template v-if="state.view === 'cta'">
        <div class="ft-langsw" role="group" aria-label="Language / 言語">
          <button type="button" :class="{ on: lang() === 'ja' }" :aria-pressed="lang() === 'ja'" @click="setLang('ja')">日本語</button>
          <button type="button" :class="{ on: lang() === 'en' }" :aria-pressed="lang() === 'en'" @click="setLang('en')">English</button>
        </div>
        <div class="ft-hero">
          <h1 class="ft-title">{{ L('未来の教科書', 'FuturisText') }}</h1>
          <p class="ft-lead">
            {{ L('未来の教科書は、時空を超えて、世界をより近くにするための研究プロジェクトです。一部の機能を除いて無償でご利用いただけます。',
                 'FuturisText is a research project to bring the world closer, across time and space. Apart from a few features, it is free to use.') }}
          </p>
        </div>
        <div class="ft-cta">
          <button class="ft-btn ft-primary ft-big" type="button" @click="open('phone')">{{ L('電話番号でサインアップ（無料）', 'Sign up with Phone for free') }}</button>
          <p class="ft-small ft-terms">
            <template v-if="lang() === 'ja'">
              サインアップすると、<a :href="legal.terms" target="_blank" rel="noopener">利用規約</a>と<a :href="legal.privacy" target="_blank" rel="noopener">個人情報保護方針</a>（アクセス解析を含む）に同意したものとみなします。すでにアカウントをお持ちの方は、<a href="#" @click.prevent="openSignin">こちらからサインイン</a>してください。電話番号は、本人確認と、ベータ期間中のご意見の伺い（お電話でのヒアリングを含む）のためのご連絡にのみ使用します。SMS の受信に通信料がかかる場合があります。
            </template>
            <template v-else>
              By signing up, you agree to the <a :href="legal.terms" target="_blank" rel="noopener">Terms of Use</a> and the <a :href="legal.privacy" target="_blank" rel="noopener">Privacy Policy</a> (including analytics). Already have an account? <a href="#" @click.prevent="openSignin">Sign in here</a>. We use your phone number only to verify you and to contact you for feedback during the beta (including phone interviews). Your carrier may charge for receiving SMS.
            </template>
          </p>
        </div>
      </template>

      <!-- 中央のカード -->
      <div v-else class="ft-card" role="dialog" aria-modal="true">
        <button v-if="state.view !== 'onboard' && state.view !== 'emailWait'" class="ft-x" type="button" :aria-label="L('閉じる', 'Close')" @click="close">×</button>

        <template v-if="state.view === 'phone'">
          <h2 class="ft-h">{{ L('電話番号でサインアップ', 'Sign up with your phone') }}</h2>
          <PhoneAuth @done="afterPhone" />
        </template>

        <Onboarding v-else-if="state.view === 'onboard'" />

        <template v-else-if="state.view === 'emailWait'">
          <h2 class="ft-h">{{ L('メールを確認してください', 'Check your email') }}</h2>
          <p class="ft-sub">{{ L('確認のためのリンクをお送りしました。この端末・このブラウザでリンクを開くと、サインアップが完了します。', 'We sent you a confirmation link. Open it on this device and browser to finish signing up.') }}</p>
          <button class="ft-link" type="button" @click="open('onboard')">{{ L('入力をやり直す', 'Go back and edit') }}</button>
        </template>

        <template v-else-if="state.view === 'signin'">
          <h2 class="ft-h">{{ L('サインイン', 'Sign in') }}</h2>
          <div class="ft-tabs">
            <button type="button" :class="{ on: signinTab === 'phone' }" @click="signinTab = 'phone'">{{ L('電話番号', 'Phone') }}</button>
            <button type="button" :class="{ on: signinTab === 'email' }" @click="signinTab = 'email'">{{ L('メール', 'Email') }}</button>
            <button type="button" :class="{ on: signinTab === 'google' }" @click="signinTab = 'google'">Google</button>
          </div>
          <PhoneAuth v-if="signinTab === 'phone'" @done="afterPhone" />
          <form v-else-if="signinTab === 'email'" class="ft-form" @submit.prevent="sendSigninLink">
            <template v-if="!signinSent">
              <input v-model="signinEmail" class="ft-input" type="email" autocomplete="email" placeholder="you@example.com" />
              <button class="ft-btn ft-primary" type="submit" :disabled="busy">{{ L('サインイン用のリンクを送る', 'Send me a sign-in link') }}</button>
            </template>
            <p v-else class="ft-sub">{{ L('リンクをお送りしました。この端末・このブラウザで開いてください。', 'We sent you a link. Open it on this device and browser.') }}</p>
          </form>
          <div v-else class="ft-form">
            <button class="ft-btn ft-primary" type="button" :disabled="busy" @click="google">{{ L('Google でサインイン', 'Sign in with Google') }}</button>
          </div>
          <p v-if="err" class="ft-err">{{ err }}</p>
          <p class="ft-small">{{ L('はじめての方は、電話番号でサインアップしてください。', 'New here? Please sign up with your phone number.') }}</p>
        </template>

        <template v-else-if="state.view === 'account'">
          <div class="ft-acc-head">
            <img v-if="photoURL()" class="ft-avatar-lg" :src="photoURL()" alt="" referrerpolicy="no-referrer" />
            <div>
              <h2 class="ft-h">{{ L('アカウント', 'Account') }}</h2>
              <p class="ft-sub">{{ identity }}</p>
            </div>
          </div>
          <dl class="ft-acc">
            <dt>ID</dt>
            <dd class="ft-mono">{{ state.user?.uid }}</dd>
            <dt>{{ L('サインインの方法', 'Sign-in methods') }}</dt>
            <dd>
              {{ providers.join('・') }}
              <button v-if="!hasGoogle" class="ft-link" type="button" :disabled="busy" @click="addGoogle">{{ L('Google を連携', 'Link Google') }}</button>
              <span class="ft-small"> {{ L('（パスワードは使いません）', '(no passwords are used)') }}</span>
            </dd>
            <dt>{{ L('プラン', 'Plan') }}</dt>
            <dd>
              <span class="ft-plan" :class="{ paid: isPaid() }">{{ isPaid() ? L('有償版', 'Paid plan') : L('無償版', 'Free plan') }}</span>
              <a v-if="isPaid()" class="ft-link" :href="LINKS.sponsors" target="_blank" rel="noopener">{{ L('支援の確認・変更（GitHub）', 'Manage on GitHub') }}</a>
            </dd>
          </dl>
          <p v-if="accMsg" class="ft-sub">{{ accMsg }}</p>
          <template v-if="!isPaid()">
            <p class="ft-small">{{ L('「ツール」と「AIに質問する」は、GitHub Sponsors でご支援いただいている方に提供しています。18歳未満の方は、保護者の同意のうえでご利用ください。有償版では広告も表示されません。', '“Tools” and “Ask AI” are for supporters on GitHub Sponsors. Users under 18 need a parent’s or guardian’s consent. The paid plan also shows no ads.') }}</p>
            <a class="ft-btn" :href="LINKS.sponsors" target="_blank" rel="noopener">{{ L('GitHub Sponsors で支援する', 'Sponsor on GitHub') }}</a>
            <button class="ft-btn ft-primary" type="button" :disabled="busy" @click="github">{{ L('GitHub を連携して支援を確認', 'Link GitHub and check') }}</button>
            <p v-if="githubMsg" class="ft-sub">{{ githubMsg }}</p>
          </template>
          <p class="ft-small">
            <a :href="legal.terms" target="_blank" rel="noopener">{{ L('利用規約', 'Terms') }}</a> ・
            <a :href="legal.privacy" target="_blank" rel="noopener">{{ L('個人情報保護方針', 'Privacy') }}</a> ・
            <a :href="legal.tokushoho" target="_blank" rel="noopener">{{ L('特定商取引法に基づく表示', 'Commercial disclosure') }}</a>
          </p>
          <div class="ft-row ft-acc-foot">
            <button class="ft-link" type="button" @click="doSignOut">{{ L('サインアウト', 'Sign out') }}</button>
            <button class="ft-link ft-danger" type="button" :disabled="busy" @click="leave">{{ L('退会する', 'Delete account') }}</button>
          </div>
        </template>

        <template v-else-if="state.view === 'upgrade'">
          <h2 class="ft-h">{{ upgradeTitle }}</h2>
          <template v-if="!state.user">
            <p class="ft-sub">{{ L('まずは無料でサインアップしてください。', 'Please sign up for free first.') }}</p>
            <button class="ft-btn ft-primary" type="button" @click="open('phone')">{{ L('電話番号でサインアップ（無料）', 'Sign up with Phone for free') }}</button>
          </template>
          <template v-else>
            <p class="ft-sub">{{ L('GitHub Sponsors でご支援いただくと使えるようになります。ご支援の後、GitHub を連携してください。', 'Sponsor us on GitHub, then link your GitHub account to unlock it.') }}</p>
            <a class="ft-btn" :href="LINKS.sponsors" target="_blank" rel="noopener">{{ L('GitHub Sponsors で支援する', 'Sponsor on GitHub') }}</a>
            <button class="ft-btn ft-primary" type="button" :disabled="busy" @click="github">{{ L('GitHub を連携して支援を確認', 'Link GitHub and check') }}</button>
            <p v-if="githubMsg" class="ft-sub">{{ githubMsg }}</p>
          </template>
        </template>

        <template v-else-if="state.view === 'notice'">
          <p class="ft-sub">{{ state.notice }}</p>
          <button class="ft-btn ft-primary" type="button" @click="close">OK</button>
        </template>
      </div>
    </div>
  </div>
</template>
