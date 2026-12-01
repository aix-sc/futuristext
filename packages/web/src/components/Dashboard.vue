<script setup lang="ts">
import { computed, ref } from 'vue';
import { isAdmin, partnerRoles } from '../store';
import AdminCosts from './AdminCosts.vue';
import AdminAccess from './AdminAccess.vue';
import { L } from '../i18n';

const ROLES: Record<string, [string, string, string, string]> = {
  A: ['A リンク・紹介', 'A Links and referrals', '広告として表示した回数・クリック・成果', 'Impressions, clicks and conversions of your ads'],
  B: ['B コンテンツの提供', 'B Content provision', '提供コンテンツの表示回数と、分配の対象となる広告収益', 'Views of your content and the ad revenue to be shared'],
  C: ['C 企業様との共同研究', 'C Joint research with companies', 'データの利用状況と、研究の成果', 'Data use and research results'],
  D: ['D 地域版の制作', 'D Regional editions', '地域版の表示回数と、データの納品', 'Views of the regional edition and data delivery'],
};

/**
 * ダッシュボードの中身を、目的ごとのタブに分ける。
 *   提携の状況（提携先・管理者）／費用・管理者・招待・提携先の権限（管理者だけ）
 */
type Tab = 'partner' | 'costs' | 'admins' | 'invites' | 'roles';
const tabs = computed(() => {
  const t: { id: Tab; label: string; group: string }[] = [];
  if (partnerRoles().length || isAdmin()) t.push({ id: 'partner', label: L('提携の状況', 'Partnership'), group: L('提携', 'Partners') });
  if (isAdmin()) {
    t.push({ id: 'costs', label: L('費用', 'Costs'), group: L('運営', 'Operations') });
    t.push({ id: 'admins', label: L('管理者', 'Administrators'), group: L('人と権限', 'People') });
    t.push({ id: 'invites', label: L('招待', 'Invitations'), group: L('人と権限', 'People') });
    t.push({ id: 'roles', label: L('提携先の権限', 'Partner roles'), group: L('人と権限', 'People') });
  }
  return t;
});
const tab = ref<Tab>('partner');
</script>

<template>
  <div class="ft-dash">
    <div class="ft-dtabs" role="tablist">
      <template v-for="(t, i) in tabs" :key="t.id">
        <span v-if="i === 0 || tabs[i - 1].group !== t.group" class="ft-dgroup">{{ t.group }}</span>
        <button role="tab" type="button" :aria-selected="tab === t.id" :class="{ on: tab === t.id }" @click="tab = t.id">{{ t.label }}</button>
      </template>
    </div>

    <section v-if="tab === 'partner'">
      <p class="ft-small">{{ L('提携の方法ごとの利用状況です。画面での集計は準備中で、それまでは Google アナリティクスの集計をもとに月ごとにご報告します。', 'Usage for each partnership option. On-screen figures are in preparation; until then we report monthly from Google Analytics.') }}</p>
      <div v-for="r in partnerRoles()" :key="r" class="ft-dash-card">
        <p class="ft-dash-k">{{ L(ROLES[r]?.[0] ?? r, ROLES[r]?.[1] ?? r) }}</p>
        <p class="ft-small">{{ L(ROLES[r]?.[2] ?? '', ROLES[r]?.[3] ?? '') }}：{{ L('準備中', 'in preparation') }}</p>
      </div>
      <p v-if="!partnerRoles().length" class="ft-small">{{ L('あなたのアカウントには、提携の権限（A〜D）はありません。', 'Your account has no partnership roles (A–D).') }}</p>
    </section>
    <AdminCosts v-else-if="tab === 'costs'" />
    <AdminAccess v-else :section="tab" />
  </div>
</template>
