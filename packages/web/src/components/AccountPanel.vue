<script setup lang="ts">
import { computed, ref } from 'vue';
import { LINKS } from '../config';
import { authErrorText, deleteMyAccount, doSignOut, isPaid, linkGithubAndCheck, linkGoogle, open, photoURL, state } from '../store';
import { L } from '../i18n';

/**
 * アカウント（設定の画面のいちばん上に置く）。サインインしていない人には、サインアップとサインインの入り口を出す。
 */
const busy = ref(false);
const githubMsg = ref('');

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

</script>

<template>
  <section class="ft-accpanel" :class="{ busy }">
    <template v-if="state.user">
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
      <div class="ft-row ft-acc-foot">
        <button class="ft-link" type="button" @click="doSignOut">{{ L('サインアウト', 'Sign out') }}</button>
        <button class="ft-link ft-danger" type="button" :disabled="busy" @click="leave">{{ L('退会する', 'Delete account') }}</button>
      </div>
    </template>
    <template v-else>
      <h2 class="ft-h">{{ L('アカウント', 'Account') }}</h2>
      <p class="ft-sub">{{ L('サインインすると、アカウントの情報とプランがここに出ます。', 'Sign in to see your account and plan here.') }}</p>
      <div class="ft-row">
        <button class="ft-btn ft-primary" type="button" @click="open('phone')">{{ L('電話番号でサインアップ（無料）', 'Sign up with Phone for free') }}</button>
        <button class="ft-btn" type="button" @click="open('signin')">{{ L('サインイン', 'Sign in') }}</button>
      </div>
    </template>
  </section>
</template>
