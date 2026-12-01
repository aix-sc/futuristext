<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { serverTimestamp } from 'firebase/firestore';
import { ADULT_AGE, ageOn } from '../age';
import { LINKS } from '../config';
import { authErrorText, linkGoogle, saveProfile, sendEmailLink, state, switchToLinkedGoogle, syncAccess } from '../store';
import { track } from '../firebase';
import { L, lang } from '../i18n';

// 「入力をやり直す」で戻ってきたときなど、保存済みのプロフィールがあれば、その内容を入れておく
const saved = (state.profile ?? {}) as Record<string, unknown>;
const str = (k: string): string => (typeof saved[k] === 'string' ? (saved[k] as string) : '');
const f = reactive({
  attribute: str('attribute'),
  affiliation: str('affiliation'),
  birthdate: str('birthdate'),
  source: str('source'),
  sourceNote: str('sourceNote'),
  method: (saved.emailMethod === 'google' ? 'google' : 'email') as 'email' | 'google',
  email: saved.emailMethod === 'google' ? '' : str('email'),
  parentalConsent: saved.parentalConsent === true,
});
const busy = ref(false);
const error = ref('');
/** 選んだ Google アカウントが別のアカウントに結びついていたときのエラー（切り替えに使う） */
const linkedErr = ref<unknown>(null);
const linkedEmail = ref('');

async function switchAccount() {
  busy.value = true;
  try {
    await switchToLinkedGoogle(linkedErr.value);
    linkedErr.value = null;
  } catch (e) {
    error.value = authErrorText(e);
  } finally {
    busy.value = false;
  }
}

const attributes = [
  { v: 'high', ja: '高校生', en: 'High-school student' },
  { v: 'undergrad', ja: '大学生', en: 'University student' },
  { v: 'grad', ja: '大学院生', en: 'Graduate student' },
  { v: 'working', ja: '社会人', en: 'Working professional' },
  { v: 'researcher', ja: '研究者', en: 'Researcher' },
  { v: 'other', ja: 'その他', en: 'Other' },
];
const sources = [
  { v: 'friend', ja: '知人・先生の紹介', en: 'A friend or teacher' },
  { v: 'class', ja: '授業・講演', en: 'A class or talk' },
  { v: 'sns', ja: 'SNS', en: 'Social media' },
  { v: 'search', ja: '検索', en: 'Web search' },
  { v: 'news', ja: 'ニュース・記事', en: 'News or an article' },
  { v: 'other', ja: 'その他', en: 'Other' },
];

const age = computed(() => ageOn(f.birthdate));
const minor = computed(() => age.value !== null && age.value < ADULT_AGE);
const today = new Date().toISOString().slice(0, 10);

function validate(): string {
  if (!f.attribute) return L('属性を選んでください。', 'Please choose what describes you.');
  if (age.value === null || age.value < 0 || age.value > 120) return L('生年月日を入力してください。', 'Please enter your date of birth.');
  if (!f.source) return L('どこで知ったかを選んでください。', 'Please tell us how you heard about us.');
  if (minor.value && !f.parentalConsent) return L('保護者の同意の確認にチェックしてください。', 'Please confirm parental consent.');
  if (f.method === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return L('メールアドレスを入力してください。', 'Please enter your email address.');
  return '';
}

async function submit() {
  error.value = validate();
  if (error.value) return;
  busy.value = true;
  const base = {
    attribute: f.attribute,
    affiliation: f.affiliation.trim(),
    birthdate: f.birthdate,
    source: f.source,
    sourceNote: f.sourceNote.trim(),
    parentalConsent: minor.value ? true : false,
    lang: lang(),
  };
  try {
    if (f.method === 'google') {
      const email = await linkGoogle();
      await saveProfile({ ...base, email, emailMethod: 'google', onboardStage: 'done', onboardedAt: serverTimestamp() });
      track('onboarding_complete', { method: 'google', attribute: f.attribute });
      await syncAccess();
      state.notice = L('サインアップが完了しました。ようこそ、未来の教科書へ。', 'Sign-up is complete. Welcome to FuturisText.');
      state.view = 'notice';
    } else {
      const email = f.email.trim();
      await saveProfile({ ...base, email, emailMethod: 'email', onboardStage: 'email_pending' });
      await sendEmailLink(email, 'link');
      state.view = 'emailWait';
    }
  } catch (e) {
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'auth/credential-already-in-use') {
      linkedErr.value = e;
      linkedEmail.value = (e as { customData?: { email?: string } })?.customData?.email ?? '';
      error.value =
        (linkedEmail.value ? L(`${linkedEmail.value}：`, `${linkedEmail.value}: `) : '') +
        authErrorText(e) +
        L(
          'そのアカウントでサインインし直すか、別の Google アカウントかメールアドレスを選んでください。',
          ' Sign in to that account instead, or choose another Google account or an email address.',
        );
    } else {
      linkedErr.value = null;
      error.value = authErrorText(e);
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="ft-form" @submit.prevent="submit">
    <h2 class="ft-h">{{ L('あと少しで完了です', 'Almost done') }}</h2>
    <p class="ft-sub">{{ L('研究とサービスの改善のために、次のことを教えてください。', 'Please tell us a little about you, for our research and to improve the service.') }}</p>

    <label class="ft-label">{{ L('属性', 'You are') }} <span class="ft-req">*</span></label>
    <div class="ft-chips">
      <label v-for="a in attributes" :key="a.v" class="ft-chip" :class="{ on: f.attribute === a.v }">
        <input v-model="f.attribute" type="radio" name="attr" :value="a.v" />{{ L(a.ja, a.en) }}
      </label>
    </div>

    <label class="ft-label">{{ L('所属（任意）', 'Affiliation (optional)') }}</label>
    <input v-model="f.affiliation" class="ft-input" maxlength="200" :placeholder="L('学校・大学・会社など', 'School, university, company…')" />

    <label class="ft-label">{{ L('生年月日', 'Date of birth') }} <span class="ft-req">*</span></label>
    <input v-model="f.birthdate" class="ft-input" type="date" min="1900-01-01" :max="today" />
    <label v-if="minor" class="ft-check">
      <input v-model="f.parentalConsent" type="checkbox" />
      {{ L('18歳未満のため、保護者の同意を得て利用することを確認しました。', 'I am under 18 and confirm that I have my parent’s or guardian’s consent.') }}
    </label>

    <label class="ft-label">{{ L('どこで知りましたか', 'How did you hear about us?') }} <span class="ft-req">*</span></label>
    <select v-model="f.source" class="ft-input">
      <option value="" disabled>{{ L('選んでください', 'Choose one') }}</option>
      <option v-for="s in sources" :key="s.v" :value="s.v">{{ L(s.ja, s.en) }}</option>
    </select>
    <input v-if="f.source === 'other' || f.source === 'class'" v-model="f.sourceNote" class="ft-input" maxlength="300" :placeholder="L('よろしければ具体的に', 'Tell us more (optional)')" />

    <label class="ft-label">{{ L('サインインに使うメールアドレス', 'Email for signing in') }} <span class="ft-req">*</span></label>
    <div class="ft-chips">
      <label class="ft-chip" :class="{ on: f.method === 'email' }"><input v-model="f.method" type="radio" value="email" />{{ L('メールアドレス', 'Email address') }}</label>
      <label class="ft-chip" :class="{ on: f.method === 'google' }"><input v-model="f.method" type="radio" value="google" />{{ L('Google で承認', 'Use Google') }}</label>
    </div>
    <input v-if="f.method === 'email'" v-model="f.email" class="ft-input" type="email" autocomplete="email" placeholder="you@example.com" />
    <p v-if="f.method === 'email'" class="ft-small">{{ L('確認のためのリンクをお送りします。リンクを開くと完了です。', 'We will send a confirmation link. Opening it completes sign-up.') }}</p>

    <button class="ft-btn ft-primary" type="submit" :disabled="busy">{{ busy ? L('処理中…', 'Working…') : L('完了', 'Finish') }}</button>
    <p v-if="error" class="ft-err">{{ error }}</p>
    <button v-if="linkedErr" class="ft-btn" type="button" :disabled="busy" @click="switchAccount">
      {{ L('この Google アカウントでサインインし直す', 'Sign in with this Google account instead') }}
    </button>
    <p class="ft-small">
      {{ L('コラボレーションをご希望の方は', 'If you would like to collaborate, please contact us') }}
      <a :href="LINKS.contactCollab + '&lang=' + lang()" target="_blank" rel="noopener">{{ L('こちら', 'here') }}</a>{{ L('からご連絡ください。', '.') }}
    </p>
  </form>
</template>
