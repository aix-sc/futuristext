<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { httpsCallable } from 'firebase/functions';
import { fns } from '../firebase';
import { L } from '../i18n';

type AiDay = { day: string; calls: number; inTok: number; outTok: number; usd: number; priced: boolean };
type Row = { service?: string; day?: string; currency: string; cost: number };
type Res = { days: number; from: string; ai: AiDay[]; gcp: { configured: boolean; error?: string; byService: Row[]; byDay: Row[] } };

const days = ref(30);
const res = ref<Res | null>(null);
const err = ref('');
const busy = ref(false);

async function load() {
  busy.value = true;
  err.value = '';
  try {
    res.value = (await httpsCallable<{ days: number }, Res>(fns, 'adminCosts')({ days: days.value })).data;
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
onMounted(load);

const n = (v: number) => v.toLocaleString();
const money = (v: number, cur: string) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD', maximumFractionDigits: cur === 'JPY' ? 0 : 2 }).format(v);

const aiTotal = computed(() =>
  (res.value?.ai ?? []).reduce(
    (a, d) => ({ calls: a.calls + d.calls, inTok: a.inTok + d.inTok, outTok: a.outTok + d.outTok, usd: a.usd + d.usd, unpriced: a.unpriced || !d.priced }),
    { calls: 0, inTok: 0, outTok: 0, usd: 0, unpriced: false },
  ),
);
const byDay = computed(() => {
  const ai = new Map((res.value?.ai ?? []).map((d) => [d.day, d]));
  const gcp = res.value?.gcp.byDay ?? [];
  const keys = [...new Set([...ai.keys(), ...gcp.map((g) => g.day ?? '')])].filter(Boolean).sort().reverse();
  return keys.map((day) => ({ day, ai: ai.get(day), gcp: gcp.filter((g) => g.day === day) }));
});
const gcpTotals = computed(() => {
  const t: Record<string, number> = {};
  (res.value?.gcp.byService ?? []).forEach((r) => (t[r.currency] = (t[r.currency] ?? 0) + Number(r.cost)));
  return Object.entries(t);
});
</script>

<template>
  <section class="ft-costs">
    <h4>{{ L('費用（管理者）', 'Costs (admin)') }}</h4>
    <div class="ft-row ft-costs-bar">
      <select v-model.number="days" class="ft-input ft-cc" @change="load">
        <option :value="7">{{ L('直近7日', 'Last 7 days') }}</option>
        <option :value="30">{{ L('直近30日', 'Last 30 days') }}</option>
        <option :value="90">{{ L('直近90日', 'Last 90 days') }}</option>
      </select>
      <button class="ft-btn" type="button" :disabled="busy" @click="load">{{ busy ? L('読み込み中…', 'Loading…') : L('更新', 'Refresh') }}</button>
    </div>
    <p v-if="err" class="ft-err">{{ err }}</p>

    <template v-if="res">
      <div class="ft-kpis">
        <div class="ft-kpi">
          <span class="ft-kpi-k">{{ L('AI の利用料（概算）', 'AI usage (estimate)') }}</span>
          <span class="ft-kpi-v">{{ money(aiTotal.usd, 'USD') }}</span>
          <span class="ft-kpi-s">{{ n(aiTotal.calls) }} {{ L('回', 'calls') }} ・ {{ L('入力', 'in') }} {{ n(aiTotal.inTok) }} ・ {{ L('出力', 'out') }} {{ n(aiTotal.outTok) }} tok</span>
        </div>
        <div v-for="[cur, v] in gcpTotals" :key="cur" class="ft-kpi">
          <span class="ft-kpi-k">{{ L('Google Cloud の請求（クレジット差し引き後）', 'Google Cloud billing (net of credits)') }}</span>
          <span class="ft-kpi-v">{{ money(v, cur) }}</span>
          <span class="ft-kpi-s">{{ L('請求データのエクスポートより', 'From the billing export') }}</span>
        </div>
      </div>
      <p v-if="aiTotal.unpriced" class="ft-small">{{ L('料金が未設定の日があります（Gemini を使った日など）。その日の金額は 0 として数えています。', 'Some days have no price set (e.g. Gemini); they count as 0.') }}</p>
      <p class="ft-small">{{ L('AI の金額は、トークン数に料金表の単価を掛けた概算です。実際の請求は Anthropic の Console で確かめてください。', 'AI amounts are token counts times list prices. Check the Anthropic Console for actual charges.') }}</p>

      <p v-if="!res.gcp.configured" class="ft-small">
        {{ L('Google Cloud の請求は、まだ読み込んでいません。docs/SETUP.md の「請求データを BigQuery へ」を済ませ、BILLING_TABLE を設定してください。', 'Google Cloud billing is not connected yet. Follow “Billing export to BigQuery” in docs/SETUP.md and set BILLING_TABLE.') }}
      </p>
      <p v-else-if="res.gcp.error" class="ft-err">{{ res.gcp.error }}</p>

      <div v-if="res.gcp.byService.length" class="ft-tbl">
        <table>
          <thead><tr><th>{{ L('サービス', 'Service') }}</th><th class="num">{{ L('金額', 'Cost') }}</th></tr></thead>
          <tbody>
            <tr v-for="r in res.gcp.byService" :key="r.service + r.currency"><td>{{ r.service }}</td><td class="num">{{ money(Number(r.cost), r.currency) }}</td></tr>
          </tbody>
        </table>
      </div>

      <div class="ft-tbl">
        <table>
          <thead>
            <tr><th>{{ L('日付', 'Day') }}</th><th class="num">{{ L('AI 回数', 'AI calls') }}</th><th class="num">{{ L('AI 金額', 'AI cost') }}</th><th class="num">Google Cloud</th></tr>
          </thead>
          <tbody>
            <tr v-for="d in byDay" :key="d.day">
              <td>{{ d.day }}</td>
              <td class="num">{{ d.ai ? n(d.ai.calls) : '0' }}</td>
              <td class="num">{{ d.ai ? (d.ai.priced ? money(d.ai.usd, 'USD') : '—') : '—' }}</td>
              <td class="num">
                <span v-for="g in d.gcp" :key="g.currency">{{ money(Number(g.cost), g.currency) }}</span>
                <span v-if="!d.gcp.length">—</span>
              </td>
            </tr>
            <tr v-if="!byDay.length"><td colspan="4">{{ L('この期間の記録はありません。', 'No records in this period.') }}</td></tr>
          </tbody>
        </table>
      </div>
      <p class="ft-small">{{ L('Google Cloud の請求データは、反映まで1日ほど遅れます。予算アラートとあわせてご確認ください。', 'Billing data arrives about a day late; keep budget alerts on as well.') }}</p>
    </template>
  </section>
</template>
