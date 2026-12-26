<script lang="ts" setup>
import type { AccountMode, BrokerFilter, MarketFilter } from './types';

import { computed } from 'vue';

import { RotateCw, Search, SquareCheckBig } from '@vben/icons';

import {
  Button,
  DatePicker,
  InputNumber,
  Segmented,
  Select,
} from 'ant-design-vue';

defineProps<{
  loadingUnderlyings: boolean;
  reconcileLoading: boolean;
  syncLoading: boolean;
  underlyingOptions: { label: string; value: string }[];
}>();

const emit = defineEmits<{
  reconcile: [];
  sync: [];
}>();

const broker = defineModel<BrokerFilter>('broker', { required: true });
const account = defineModel<AccountMode>('account', { required: true });
const market = defineModel<MarketFilter>('market', { required: true });
const usdToHkd = defineModel<number>('usdToHkd', { required: true });
const underlying = defineModel<string>('underlying');
const dateRange = defineModel<[string, string]>('dateRange');

const { RangePicker } = DatePicker;
const brokers = [
  { label: '全部券商合计', value: 'ALL' },
  { label: '长桥证券', value: 'LONGPORT' },
  { label: '老虎证券', value: 'TIGER' },
  { label: '华盛证券', value: 'HSTONG' },
  { label: '盈透证券', value: 'IBKR' },
] satisfies { label: string; value: BrokerFilter }[];
const markets = [
  { label: '港股', value: 'HK' },
  { label: '美股', value: 'US' },
] satisfies { label: string; value: MarketFilter }[];
const accounts = [
  { label: '合并账户(主+子)', value: 'COMBINED' },
  { label: '主账户', value: 'MAIN' },
  { label: '日内融子账户', value: 'SUB' },
] satisfies { label: string; value: AccountMode }[];
const years = ['2026', '2025'];
const quickRange = computed(() => {
  if (!dateRange.value) return 'ALL';
  const [start, end] = dateRange.value;
  return (
    years.find(
      (year) => start === `${year}-01-01` && end === `${year}-12-31`,
    ) ?? 'CUSTOM'
  );
});

function selectYear(year: number | string) {
  dateRange.value =
    year === 'ALL' ? undefined : [`${year}-01-01`, `${year}-12-31`];
}

function selectDates(_: unknown, [start, end]: [string, string]) {
  dateRange.value = start && end ? [start, end] : undefined;
}
</script>

<template>
  <section aria-label="交易复盘筛选" class="trade-filters mb-5 rounded-2xl">
    <div class="primary-row">
      <div
        aria-label="券商"
        class="broker-tabs flex min-w-0 flex-1 overflow-x-auto"
        role="group"
      >
        <button
          v-for="item in brokers"
          :key="item.value"
          :aria-pressed="broker === item.value"
          class="broker-tab relative shrink-0 whitespace-nowrap px-0.5 transition-colors"
          type="button"
          @click="broker = item.value"
        >
          {{ item.label }}
        </button>
      </div>

      <div class="trade-actions flex items-center gap-2.5">
        <div
          class="exchange-rate flex items-center pl-2.5 text-xs font-semibold"
        >
          <label for="trade-usd-hkd">USD/HKD</label>
          <InputNumber
            id="trade-usd-hkd"
            v-model:value="usdToHkd"
            :bordered="false"
            :max="10"
            :min="5"
            :precision="2"
            :step="0.01"
          />
        </div>
        <Segmented
          v-model:value="market"
          :options="markets"
          aria-label="市场"
          class="market-switch"
        />
        <Button
          :disabled="broker === 'ALL'"
          :loading="reconcileLoading"
          :title="broker === 'ALL' ? '请先选择单个券商进行对账' : undefined"
          class="reconcile-button"
          @click="emit('reconcile')"
        >
          <template #icon><SquareCheckBig :size="15" /></template>
          持仓对账
        </Button>
        <Button
          :disabled="broker === 'ALL'"
          :loading="syncLoading"
          :title="broker === 'ALL' ? '请先选择单个券商进行同步' : undefined"
          class="sync-button"
          type="primary"
          @click="emit('sync')"
        >
          <template #icon><RotateCw :size="15" /></template>
          同步最新数据
        </Button>
      </div>
    </div>

    <div class="secondary-row flex-wrap rounded-b-2xl py-3">
      <Segmented
        v-if="broker === 'LONGPORT'"
        v-model:value="account"
        :options="accounts"
        aria-label="长桥账户"
        class="account-switch"
      />
      <Select
        v-model:value="underlying"
        :dropdown-match-select-width="false"
        :list-height="320"
        :loading="loadingUnderlyings"
        :options="underlyingOptions"
        allow-clear
        aria-label="搜索标的"
        class="underlying-search min-w-0"
        option-filter-prop="label"
        placeholder="搜索标的"
        show-search
      >
        <template #suffixIcon><Search :size="16" /></template>
      </Select>
      <div class="date-filter flex min-w-0 items-center tabular-nums">
        <Segmented
          :options="[{ label: '全部', value: 'ALL' }, ...years]"
          :value="quickRange"
          aria-label="快捷年份"
          @change="selectYear"
        />
        <RangePicker
          :bordered="false"
          :value="dateRange"
          value-format="YYYY-MM-DD"
          @change="selectDates"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.trade-filters {
  --line: #dbe3ef;
  --surface: #fff;
  --soft: #f6f8fd;
  --muted: #52627a;
  --accent: #364cda;
  --selected: #e9edff;
  --gradient: linear-gradient(90deg, #2563eb, #7c3aed);
  --control-height: 34px;
  --radius: 9px;

  container-type: inline-size;
  color: var(--muted);
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: 0 3px 12px rgb(15 23 42 / 5%);
}

.dark .trade-filters {
  --line: #30405b;
  --surface: #111b30;
  --soft: #182338;
  --muted: #bac7dc;
  --accent: #adc2ff;
  --selected: #293e6c;
}

.primary-row,
.secondary-row {
  display: flex;
  gap: 12px;
  align-items: center;
  padding-inline: 18px;
}

.broker-tabs {
  gap: clamp(14px, 2.2cqi, 32px);
  scrollbar-width: none;
}

.broker-tab {
  height: 58px;
}

.broker-tab:hover,
.broker-tab[aria-pressed='true'] {
  color: var(--accent);
}

.broker-tab[aria-pressed='true'] {
  font-weight: 600;
}

.broker-tab[aria-pressed='true']::after {
  position: absolute;
  inset: auto 0 0;
  height: 3px;
  content: '';
  background: var(--gradient);
  border-radius: 3px 3px 0 0;
}

.broker-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -3px;
}

.trade-actions .ant-btn,
.exchange-rate,
.trade-filters .ant-segmented,
.underlying-search :deep(.ant-select-selector),
.date-filter {
  height: var(--control-height);
  color: var(--muted);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.exchange-rate .ant-input-number {
  width: 74px;
  font-variant-numeric: tabular-nums;
  background: transparent;
}

.exchange-rate label {
  padding-right: 9px;
  line-height: 16px;
  border-right: 1px solid var(--line);
}

.trade-actions .ant-btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  padding-inline: 12px;
  font-weight: 500;
}

.trade-actions .sync-button {
  color: white;
  background: var(--gradient);
  border: none;
  box-shadow: 0 2px 6px rgb(79 70 229 / 22%);
}

.trade-actions .sync-button:enabled:hover {
  filter: brightness(1.1);
}

.trade-actions .ant-btn:disabled {
  cursor: not-allowed;
  box-shadow: none;
  opacity: 0.7;
}

.trade-actions .reconcile-button:enabled:hover,
.exchange-rate:focus-within,
.date-filter:focus-within {
  color: var(--accent);
  border-color: var(--accent);
}

.trade-filters .ant-segmented {
  padding: 3px;
  font-size: 13px;
}

.trade-filters :deep(.ant-segmented-item-label) {
  min-height: 26px;
  padding-inline: 11px;
  line-height: 26px;
}

.trade-filters :deep(.ant-segmented-item-selected),
.trade-filters :deep(.ant-segmented-thumb) {
  font-weight: 600;
  color: var(--accent);
  background: var(--selected);
  border-radius: 6px;
  box-shadow: none;
}

.secondary-row {
  background: var(--soft);
  border-top: 1px solid var(--line);
}

.underlying-search {
  flex: 1 1 220px;
  height: var(--control-height);
}

.underlying-search :deep(.ant-select-selector) {
  align-items: center;
}

.underlying-search :deep(.ant-select-selection-placeholder),
.underlying-search :deep(.ant-select-arrow),
.date-filter :deep(input::placeholder),
.date-filter :deep(.ant-picker-suffix),
.date-filter :deep(.ant-picker-separator) {
  color: var(--muted);
}

.date-filter {
  flex: 0 1 clamp(416px, 39cqi, 550px);
}

.date-filter :deep(.ant-picker-input input) {
  text-align: center;
}

.date-filter .ant-segmented {
  height: 100%;
  border: none;
}

.date-filter .ant-picker {
  flex: 1;
  min-width: 0;
  background: transparent;
}

.date-filter .ant-picker::before {
  height: 18px;
  margin-right: 12px;
  content: '';
  border-left: 1px solid var(--line);
}

@container (max-width: 1000px) {
  .primary-row {
    flex-direction: column;
    align-items: stretch;
    padding-bottom: 12px;
  }

  .broker-tabs {
    justify-content: space-between;
  }

  .trade-actions {
    display: grid;
    grid-template-columns: auto 1fr 1fr 1.2fr;
  }

  .trade-filters :deep(.ant-segmented-item) {
    flex: auto;
  }

  .broker-tab {
    height: 46px;
  }

  .secondary-row:has(.account-switch) .date-filter {
    flex-basis: 100%;
  }
}

@container (max-width: 710px) {
  .primary-row,
  .secondary-row {
    gap: 10px;
    padding-inline: 12px;
  }

  .date-filter {
    flex-basis: 100%;
  }
}

@container (max-width: 560px) {
  .trade-actions {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .exchange-rate {
    justify-content: center;
  }

  .account-switch {
    width: 100%;
  }

  .trade-filters :deep(.ant-segmented-item-label) {
    padding-inline: 5px;
  }
}

@container (max-width: 430px) {
  .date-filter {
    flex-direction: column;
    align-items: stretch;
    height: auto;
  }

  .date-filter .ant-picker::before {
    display: none;
  }

  .trade-actions .ant-btn {
    padding-inline: 4px;
    font-size: 13px;
  }

  .exchange-rate {
    padding-left: 4px;
  }

  .exchange-rate .ant-input-number {
    width: 62px;
  }

  .exchange-rate label {
    padding-right: 5px;
  }
}
</style>
