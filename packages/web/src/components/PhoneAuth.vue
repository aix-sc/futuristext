<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { type ConfirmationResult, RecaptchaVerifier, getAdditionalUserInfo, signInWithPhoneNumber } from 'firebase/auth';
import { track } from '../firebase';
import { auth } from '../firebase';
import { PHONE_COUNTRIES } from '../config';
import { authErrorText } from '../store';
import { L, lang } from '../i18n';

const emit = defineEmits<{ done: [] }>();
const country = ref(PHONE_COUNTRIES[0].code);
const local = ref('');
const code = ref('');
const step = ref<'number' | 'code'>('number');
const busy = ref(false);
const error = ref('');
let confirmation: ConfirmationResult | null = null;
let verifier: RecaptchaVerifier | null = null;

const e164 = () => {
  const digits = local.value.replace(/[^\d]/g, '').replace(/^0/, '');
  return country.value + digits;
};

async function send() {
  error.value = '';
  if (local.value.replace(/[^\d]/g, '').length < 7) {
    error.value = L('電話番号を入力してください。', 'Please enter your phone number.');
    return;
  }
  busy.value = true;
  try {
    auth.languageCode = lang();
    verifier ??= new RecaptchaVerifier(auth, 'ft-recaptcha', { size: 'invisible' });
    confirmation = await signInWithPhoneNumber(auth, e164(), verifier);
    step.value = 'code';
  } catch (e) {
    error.value = authErrorText(e);
    verifier?.clear();
    verifier = null;
  } finally {
    busy.value = false;
  }
}

async function confirm() {
  if (!confirmation) return;
  error.value = '';
  busy.value = true;
  try {
    const cred = await confirmation.confirm(code.value.trim());
    track(getAdditionalUserInfo(cred)?.isNewUser ? 'sign_up' : 'login', { method: 'phone' });
    emit('done');
  } catch (e) {
    error.value = authErrorText(e);
  } finally {
    busy.value = false;
  }
}

onBeforeUnmount(() => verifier?.clear());
</script>

<template>
  <form v-if="step === 'number'" class="ft-form" @submit.prevent="send">
    <label class="ft-label">{{ L('電話番号', 'Phone number') }}</label>
    <div class="ft-row">
      <select v-model="country" class="ft-input ft-cc" :aria-label="L('国番号', 'Country code')">
        <option v-for="c in PHONE_COUNTRIES" :key="c.code" :value="c.code">{{ c.code }} {{ L(c.ja, c.en) }}</option>
      </select>
      <input v-model="local" class="ft-input" type="tel" inputmode="tel" autocomplete="tel-national" :placeholder="L('090 1234 5678', '812 3456 7890')" />
    </div>
    <button class="ft-btn ft-primary" type="submit" :disabled="busy">{{ busy ? L('送信中…', 'Sending…') : L('SMSで確認コードを受け取る', 'Get a code by SMS') }}</button>
    <p v-if="error" class="ft-err">{{ error }}</p>
  </form>
  <form v-else class="ft-form" @submit.prevent="confirm">
    <label class="ft-label">{{ L('SMSで届いた6桁の確認コード', 'The 6-digit code sent by SMS') }}</label>
    <input v-model="code" class="ft-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" />
    <button class="ft-btn ft-primary" type="submit" :disabled="busy || code.trim().length < 6">{{ L('確認する', 'Verify') }}</button>
    <button class="ft-link" type="button" @click="step = 'number'">{{ L('番号を入力し直す', 'Change the number') }}</button>
    <p v-if="error" class="ft-err">{{ error }}</p>
  </form>
  <div id="ft-recaptcha"></div>
</template>
