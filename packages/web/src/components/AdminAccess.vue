<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';

defineProps<{ section: 'admins' | 'invites' | 'roles' }>();
import { httpsCallable } from 'firebase/functions';
import { fns } from '../firebase';
import { L, lang } from '../i18n';

type Admin = { email: string; addedBy: string; addedAt: number | null };
type Invite = {
  id: string;
  email: string;
  roles: string[];
  admin: boolean;
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  createdAt: number | null;
  acceptedAt: number | null;
};
type Partner = { uid: string; email: string; phone: string; roles: string[] };
type ListRes = { me: string; admins: Admin[]; invites: Invite[]; partners: Partner[] };

const ROLES = ['A', 'B', 'C', 'D'];
/** 提携の方法（A〜D）の名前 */
const ROLE_NAMES: Record<string, [string, string]> = {
  A: ['A リンク・紹介', 'A Links and referrals'],
  B: ['B コンテンツの提供', 'B Content provision'],
  C: ['C 企業様との共同研究', 'C Joint research'],
  D: ['D 地域版の制作', 'D Regional editions'],
};
const roleName = (r: string) => (ROLE_NAMES[r] ? L(ROLE_NAMES[r][0], ROLE_NAMES[r][1]) : r);
const call = (data: Record<string, unknown>) => httpsCallable<Record<string, unknown>, unknown>(fns, 'access')(data);

const list = ref<ListRes | null>(null);
const busy = ref(false);
const msg = ref('');
const err = ref('');

const errText = (e: unknown): string => {
  const m = (e as { message?: string })?.message ?? '';
  const map: Record<string, [string, string]> = {
    last_admin: ['管理者が1人だけのときは、削除できません。', 'You cannot remove the only administrator.'],
    cannot_remove_self: ['自分自身は削除できません。ほかの管理者に依頼してください。', 'You cannot remove yourself. Ask another administrator.'],
    mail_daily_limit: ['今日送れるメールの上限に達しました。明日もう一度お試しください。', 'The daily email limit was reached. Please try again tomorrow.'],
    'user not found': ['このメールアドレス（電話番号）のアカウントは、まだありません。招待を使ってください。', 'No account uses this email (phone) yet. Send an invitation instead.'],
    email: ['メールアドレスの形式が正しくありません。', 'The email address is not valid.'],
    roles: ['付ける権限を1つ以上選んでください。', 'Choose at least one role.'],
  };
  const t = map[m];
  return t ? L(t[0], t[1]) : m || L('うまくいきませんでした。', 'Something went wrong.');
};

async function run(fn: () => Promise<unknown>, ok: string): Promise<void> {
  busy.value = true;
  msg.value = '';
  err.value = '';
  try {
    await fn();
    msg.value = ok;
    await load();
  } catch (e) {
    err.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function load(): Promise<void> {
  try {
    list.value = (await call({ action: 'list' })).data as ListRes;
  } catch (e) {
    err.value = errText(e);
  }
}
onMounted(load);

/* 管理者 */
const newAdmin = ref('');
const addAdmin = () =>
  run(async () => {
    await call({ action: 'addAdmin', email: newAdmin.value });
    newAdmin.value = '';
  }, L('管理者に追加しました。登録済みの人は、次に開いたときから管理者になります。', 'Added. A registered person becomes an administrator the next time they open the site.'));
const removeAdmin = (email: string) => {
  if (!window.confirm(L(`${email} を管理者から外しますか？`, `Remove ${email} from administrators?`))) return;
  void run(() => call({ action: 'removeAdmin', email }), L('管理者から外しました。', 'Removed.'));
};

/* 招待 */
const inv = reactive({ email: '', admin: false, roles: [] as string[], lang: lang() as 'ja' | 'en' });
const sendInvite = () =>
  run(async () => {
    await call({ action: 'invite', email: inv.email, admin: inv.admin, roles: inv.roles, lang: inv.lang });
    inv.email = '';
    inv.admin = false;
    inv.roles = [];
  }, L('招待メールを送りました。', 'The invitation was sent.'));
const revoke = (id: string) => void run(() => call({ action: 'revokeInvite', id }), L('招待を取り消しました。', 'The invitation was revoked.'));

/* 提携先の権限（登録済みの人） */
const edit = reactive({ email: '', phone: '', roles: [] as string[] });
const pick = (p: Partner) => {
  edit.email = p.email;
  edit.phone = p.email ? '' : p.phone;
  edit.roles = [...p.roles];
};
const setRoles = () =>
  run(() => call({ action: 'setRoles', email: edit.email || undefined, phone: edit.phone || undefined, roles: edit.roles }), L('権限を更新しました。', 'Roles updated.'));

const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(lang() === 'en' ? 'en-US' : 'ja-JP') : '—');
const statusText = (s: Invite['status']) =>
  s === 'pending' ? L('招待中', 'Pending') : s === 'accepted' ? L('登録済み', 'Joined') : L('取り消し', 'Revoked');
const rolesText = (i: { roles: string[]; admin?: boolean }) =>
  [...(i.admin ? [L('管理者', 'Admin')] : []), ...i.roles.map(roleName)].join('・') || '—';
const invites = computed(() => list.value?.invites ?? []);
</script>

<template>
  <section class="ft-access">
    <p v-if="msg" class="ft-small ft-ok">{{ msg }}</p>
    <p v-if="err" class="ft-err">{{ err }}</p>

    <!-- 管理者 -->
    <template v-if="section === 'admins'">
      <p class="ft-small">{{ L('管理者は、管理用のタブ・費用・このページの操作ができます。', 'Administrators can use the admin tabs, costs and this page.') }}</p>
      <div class="ft-tbl">
        <table>
          <thead><tr><th>{{ L('メールアドレス', 'Email') }}</th><th>{{ L('追加した人', 'Added by') }}</th><th>{{ L('追加日', 'Added') }}</th><th /></tr></thead>
          <tbody>
            <tr v-for="a in list?.admins ?? []" :key="a.email">
              <td>{{ a.email }}<span v-if="a.email === list?.me" class="ft-tag">{{ L('あなた', 'you') }}</span></td>
              <td>{{ a.addedBy === 'bootstrap' ? L('最初の管理者', 'First admin') : a.addedBy }}</td>
              <td>{{ day(a.addedAt) }}</td>
              <td class="num">
                <button v-if="a.email !== list?.me" class="ft-link" type="button" :disabled="busy" @click="removeAdmin(a.email)">{{ L('外す', 'Remove') }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <form class="ft-row" @submit.prevent="addAdmin">
        <input v-model="newAdmin" class="ft-input" type="email" required :placeholder="L('追加する人のメールアドレス', 'Email to add')" />
        <button class="ft-btn" type="submit" :disabled="busy">{{ L('追加', 'Add') }}</button>
      </form>
      <p class="ft-small">{{ L('メールは送りません。お知らせしたいときは、下の「招待」で「管理者」を選んで送ってください。', 'No email is sent. To notify the person, use the invitation below with “Administrator”.') }}</p>
    </template>

    <!-- 招待 -->
    <template v-if="section === 'invites'">
      <form class="ft-form" @submit.prevent="sendInvite">
        <input v-model="inv.email" class="ft-input" type="email" required :placeholder="L('招待する人のメールアドレス', 'Email to invite')" />
        <div class="ft-chips">
          <label class="ft-chip" :class="{ on: inv.admin }"><input v-model="inv.admin" type="checkbox" />{{ L('管理者', 'Administrator') }}</label>
          <label v-for="r in ROLES" :key="r" class="ft-chip" :class="{ on: inv.roles.includes(r) }"><input v-model="inv.roles" type="checkbox" :value="r" />{{ roleName(r) }}</label>
        </div>
        <div class="ft-chips">
          <label class="ft-chip" :class="{ on: inv.lang === 'ja' }"><input v-model="inv.lang" type="radio" value="ja" />{{ L('日本語のメール', 'Japanese email') }}</label>
          <label class="ft-chip" :class="{ on: inv.lang === 'en' }"><input v-model="inv.lang" type="radio" value="en" />{{ L('英語のメール', 'English email') }}</label>
        </div>
        <button class="ft-btn ft-primary" type="submit" :disabled="busy">{{ L('招待メールを送る', 'Send invitation') }}</button>
        <p class="ft-small">{{ L('招待された人が電話番号でサインアップし、このメールアドレスを登録すると、権限が自動で付きます。すでに登録済みの人には、その場で付きます。', 'When the person signs up with their phone and registers this email, the roles are added automatically. Registered people get them right away.') }}</p>
      </form>
      <div class="ft-tbl">
        <table>
          <thead><tr><th>{{ L('メールアドレス', 'Email') }}</th><th>{{ L('権限', 'Roles') }}</th><th>{{ L('状態', 'Status') }}</th><th>{{ L('招待日', 'Invited') }}</th><th>{{ L('登録日', 'Joined') }}</th><th /></tr></thead>
          <tbody>
            <tr v-for="i in invites" :key="i.id">
              <td>{{ i.email }}</td>
              <td>{{ rolesText(i) }}</td>
              <td><span class="ft-tag" :class="i.status">{{ statusText(i.status) }}</span></td>
              <td>{{ day(i.createdAt) }}</td>
              <td>{{ day(i.acceptedAt) }}</td>
              <td class="num"><button v-if="i.status === 'pending'" class="ft-link" type="button" :disabled="busy" @click="revoke(i.id)">{{ L('取り消す', 'Revoke') }}</button></td>
            </tr>
            <tr v-if="!invites.length"><td colspan="6">{{ L('まだ招待はありません。', 'No invitations yet.') }}</td></tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- 提携先の権限 -->
    <template v-if="section === 'roles'">
      <p class="ft-small">{{ L('登録済みの人に、提携の権限（A〜D）を付け外しします。まだ登録していない人には「招待」を使ってください。', 'Add or remove partnership roles (A–D) for registered people. Use “Invitations” for people who have not signed up.') }}</p>
      <div class="ft-tbl">
        <table>
          <thead><tr><th>{{ L('メール・電話', 'Email / phone') }}</th><th>{{ L('権限', 'Roles') }}</th><th /></tr></thead>
          <tbody>
            <tr v-for="p in list?.partners ?? []" :key="p.uid">
              <td>{{ p.email || p.phone }}</td>
              <td>{{ p.roles.map(roleName).join('・') }}</td>
              <td class="num"><button class="ft-link" type="button" @click="pick(p)">{{ L('変更', 'Edit') }}</button></td>
            </tr>
            <tr v-if="!(list?.partners ?? []).length"><td colspan="3">{{ L('まだ提携先の権限を持つ人はいません。', 'No one has partner roles yet.') }}</td></tr>
          </tbody>
        </table>
      </div>
      <form class="ft-form" @submit.prevent="setRoles">
        <input v-model="edit.email" class="ft-input" type="email" :placeholder="L('メールアドレス', 'Email')" />
        <input v-model="edit.phone" class="ft-input" type="tel" :placeholder="L('または電話番号（+81…）', 'or phone (+81…)')" />
        <div class="ft-chips">
          <label v-for="r in ROLES" :key="r" class="ft-chip" :class="{ on: edit.roles.includes(r) }"><input v-model="edit.roles" type="checkbox" :value="r" />{{ roleName(r) }}</label>
        </div>
        <button class="ft-btn" type="submit" :disabled="busy">{{ L('権限を設定', 'Set roles') }}</button>
        <p class="ft-small">{{ L('チェックをすべて外して設定すると、権限を外せます。', 'Clear all checks to remove the roles.') }}</p>
      </form>
    </template>
  </section>
</template>
