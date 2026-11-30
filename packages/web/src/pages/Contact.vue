<script setup lang="ts">
import { reactive, ref } from 'vue';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db, track } from '../firebase';
import { L, lang } from '../i18n';

const PURPOSES = [
  { v: 'collaboration', ja: 'コラボレーションを希望', en: 'I would like to collaborate' },
  { v: 'correction', ja: '内容の訂正・削除の依頼', en: 'Correction or removal of content' },
  { v: 'bug', ja: '不具合の報告', en: 'Report a problem' },
  { v: 'press', ja: '取材・講演のご依頼', en: 'Press or speaking' },
  { v: 'other', ja: 'その他', en: 'Other' },
];
const q = new URLSearchParams(location.search).get('purpose');
const f = reactive({
  purpose: PURPOSES.some((p) => p.v === q) ? (q as string) : 'collaboration',
  name: '',
  email: '',
  affiliation: '',
  message: '',
});
const busy = ref(false);
const done = ref(false);
const err = ref('');

async function submit() {
  err.value = '';
  if (!f.name.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim()) || !f.message.trim()) {
    err.value = L('お名前・メールアドレス・内容を入力してください。', 'Please enter your name, email and message.');
    return;
  }
  busy.value = true;
  try {
    await addDoc(collection(db, 'contacts'), {
      purpose: f.purpose,
      name: f.name.trim().slice(0, 100),
      email: f.email.trim().slice(0, 200),
      affiliation: f.affiliation.trim().slice(0, 200),
      message: f.message.trim().slice(0, 4000),
      lang: lang(),
      uid: auth.currentUser?.uid ?? null,
      createdAt: serverTimestamp(),
    });
    track('contact_submit', { purpose: f.purpose });
    done.value = true;
  } catch {
    err.value = L('送信できませんでした。hey@aix.sc までメールでご連絡ください。', 'Could not send. Please email hey@aix.sc instead.');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="ft-doc ft-contact">
    <p class="ft-back"><a href="/">← {{ L('未来の教科書', 'FuturisText') }}</a></p>
    <h1>{{ L('お問い合わせ', 'Contact') }}</h1>
    <p v-if="done">{{ L('お問い合わせを受け付けました。内容を確認のうえ、ご連絡します。', 'Thank you. We will get back to you.') }}</p>
    <form v-else class="ft-form" @submit.prevent="submit">
      <label class="ft-label">{{ L('お問い合わせの目的', 'Purpose') }}</label>
      <select v-model="f.purpose" class="ft-input">
        <option v-for="p in PURPOSES" :key="p.v" :value="p.v">{{ L(p.ja, p.en) }}</option>
      </select>
      <label class="ft-label">{{ L('お名前', 'Name') }}</label>
      <input v-model="f.name" class="ft-input" maxlength="100" autocomplete="name" />
      <label class="ft-label">{{ L('メールアドレス', 'Email') }}</label>
      <input v-model="f.email" class="ft-input" type="email" maxlength="200" autocomplete="email" />
      <label class="ft-label">{{ L('所属（任意）', 'Organization (optional)') }}</label>
      <input v-model="f.affiliation" class="ft-input" maxlength="200" autocomplete="organization" />
      <label class="ft-label">{{ L('内容', 'Message') }}</label>
      <textarea v-model="f.message" class="ft-input" rows="8" maxlength="4000"></textarea>
      <button class="ft-btn ft-primary" type="submit" :disabled="busy">{{ L('送信', 'Send') }}</button>
      <p v-if="err" class="ft-err">{{ err }}</p>
      <p class="ft-small">
        {{ L('いただいた情報は、お問い合わせへの対応にのみ使用します。', 'We use this information only to respond to you.') }}
        <a :href="'/privacy?lang=' + lang()">{{ L('個人情報保護方針', 'Privacy Policy') }}</a>
      </p>
    </form>
  </main>
</template>
