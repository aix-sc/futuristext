<script setup lang="ts">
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

</script>

<template>
  <div class="ft-dash">
    <h3>{{ L('ダッシュボード', 'Dashboard') }}</h3>
    <p class="ft-small">{{ L('提携の方法ごとの利用状況です。画面での集計は準備中で、それまでは Google アナリティクスの集計をもとに月ごとにご報告します。', 'Usage for each partnership option. On-screen figures are in preparation; until then we report monthly from Google Analytics.') }}</p>
    <div v-for="r in partnerRoles()" :key="r" class="ft-dash-card">
      <p class="ft-dash-k">{{ L(ROLES[r]?.[0] ?? r, ROLES[r]?.[1] ?? r) }}</p>
      <p class="ft-small">{{ L(ROLES[r]?.[2] ?? '', ROLES[r]?.[3] ?? '') }}：{{ L('準備中', 'in preparation') }}</p>
    </div>
    <p v-if="!partnerRoles().length && !isAdmin()" class="ft-small">{{ L('提携の権限はまだありません。', 'No partnership roles yet.') }}</p>

    <AdminCosts v-if="isAdmin()" class="ft-dash-admin" />

    <AdminAccess v-if="isAdmin()" class="ft-dash-admin" />
  </div>
</template>
