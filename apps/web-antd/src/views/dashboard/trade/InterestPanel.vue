<script setup lang="ts">
import type { InterestRecordItem, InterestResponse } from './types';

import { computed, ref } from 'vue';

import { Segmented, Spin, Table, Tag } from 'ant-design-vue';

import { formatTime } from '#/utils/trade-format';

import { formatMoney } from './config';

const props = defineProps<{
  interest: InterestResponse | null;
  loading?: boolean;
}>();

const typeFilter = ref<'ALL' | 'DEBIT' | 'OTHER' | 'SHORT'>('ALL');

const filteredItems = computed(() => {
  const list = props.interest?.items ?? [];
  if (typeFilter.value === 'DEBIT') {
    return list.filter((i) => i.eventType === 'DEBIT_INTEREST');
  }
  if (typeFilter.value === 'SHORT') {
    return list.filter((i) => i.eventType === 'SHORT_INTEREST');
  }
  if (typeFilter.value === 'OTHER') {
    return list.filter(
      (i) => i.eventType === 'IPO_INTEREST' || i.eventType === 'SBL_FEE',
    );
  }
  return list;
});

function typeMeta(type: InterestRecordItem['eventType']): {
  color: string;
  label: string;
} {
  switch (type) {
    case 'DEBIT_INTEREST': {
      return { color: 'orange', label: '融资利息' };
    }
    case 'IPO_INTEREST': {
      return { color: 'blue', label: '打新融资利息' };
    }
    case 'SBL_FEE': {
      return { color: 'gold', label: '借股印花税' };
    }
    case 'SHORT_INTEREST': {
      return { color: 'purple', label: '融券做空利息' };
    }
  }
}

const columns = [
  {
    dataIndex: 'eventTime',
    fixed: 'left' as const,
    key: 'eventTime',
    title: '扣息时间',
    width: 170,
  },
  { dataIndex: 'eventType', key: 'eventType', title: '类型', width: 120 },
  { dataIndex: 'symbol', key: 'symbol', title: '关联标的', width: 115 },
  { dataIndex: 'currency', key: 'currency', title: '币种', width: 75 },
  {
    align: 'right' as const,
    dataIndex: 'amount',
    key: 'amount',
    title: '原币利息',
    width: 125,
  },
  {
    align: 'right' as const,
    dataIndex: 'amountHkd',
    key: 'amountHkd',
    title: '折合港币 (HKD)',
    width: 135,
  },
  { dataIndex: 'description', key: 'description', title: '说明', width: 220 },
];
</script>

<template>
  <Spin :spinning="!!loading">
    <div v-if="interest" class="space-y-4">
      <!-- 顶部 5 宫格利息总览 -->
      <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <div
          class="rounded-xl border border-amber-200 bg-amber-50/40 p-4 dark:border-amber-500/25 dark:bg-amber-500/10"
        >
          <div class="text-xs text-amber-700 dark:text-amber-300">
            融资融券总成本（含借股税）
          </div>
          <div
            class="mt-1 text-xl font-bold text-amber-600 dark:text-amber-400"
          >
            {{ formatMoney(interest.summary.totalFinancingHkd, 'HKD') }}
          </div>
          <div class="mt-0.5 text-xs text-amber-700/70 dark:text-amber-300/70">
            约 {{ formatMoney(interest.summary.totalFinancingUsd, 'USD') }} ·
            {{ interest.summary.totalCount }} 笔
          </div>
          <div
            class="mt-0.5 text-[11px] text-amber-700/60 dark:text-amber-300/60"
          >
            = 融资息 + 融券息 + 打新息 + 借股税
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-800/70"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            融资欠款利息（Debit）
          </div>
          <div
            class="mt-1 text-xl font-bold text-orange-600 dark:text-orange-400"
          >
            {{ formatMoney(interest.summary.debitTotalHkd, 'HKD') }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            {{ formatMoney(interest.summary.debitInterestHkd, 'HKD') }} +
            {{ formatMoney(interest.summary.debitInterestUsd, 'USD') }} ·
            {{ interest.summary.debitCount }}笔
          </div>
        </div>

        <div
          class="rounded-xl border border-purple-200 bg-purple-50/30 p-4 dark:border-purple-500/25 dark:bg-purple-500/10"
        >
          <div class="text-xs text-purple-700 dark:text-purple-300">
            融券做空利息（Short）
          </div>
          <div
            class="mt-1 text-xl font-bold text-purple-600 dark:text-purple-400"
          >
            {{ formatMoney(interest.summary.shortTotalHkd, 'HKD') }}
          </div>
          <div
            class="mt-0.5 text-xs text-purple-700/70 dark:text-purple-300/70"
          >
            <span class="whitespace-nowrap tabular-nums">{{
              formatMoney(interest.summary.shortInterestHkd, 'HKD')
            }}</span>
            +
            <span class="whitespace-nowrap tabular-nums">{{
              formatMoney(interest.summary.shortInterestUsd, 'USD')
            }}</span>
            · {{ interest.summary.shortCount }} 笔
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-800/70"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            纯利息合计（不含借股税）
          </div>
          <div
            class="mt-1 text-xl font-bold text-slate-800 dark:text-slate-100"
          >
            {{ formatMoney(interest.summary.pureInterestHkd, 'HKD') }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            含打新利息
            {{
              formatMoney(
                interest.summary.ipoTotalHkd ?? interest.summary.ipoInterestHkd,
                'HKD',
              )
            }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400/80">
            = 融资息 + 融券息 + 打新息
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-800/70"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            融券借股印花税（SBL）
          </div>
          <div
            class="mt-1 text-xl font-bold text-slate-700 dark:text-slate-200"
          >
            {{
              formatMoney(
                interest.summary.sblTotalHkd ?? interest.summary.sblFeeHkd,
                'HKD',
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            共 {{ interest.summary.sblCount }} 笔
          </div>
        </div>
      </div>

      <!-- 融券标的分布 -->
      <div
        v-if="interest.summary.shortInterestBySymbol.length > 0"
        class="flex flex-wrap items-center gap-2 rounded-xl border border-purple-100 bg-purple-50/30 px-4 py-3 text-xs dark:border-purple-500/25 dark:bg-purple-500/10"
      >
        <span class="font-semibold text-purple-700 dark:text-purple-300">
          做空融券利息按标的分布：
        </span>
        <Tag
          v-for="item in interest.summary.shortInterestBySymbol"
          :key="`${item.symbol}-${item.currency}`"
          class="!m-0"
          color="purple"
        >
          {{ item.symbol === 'ACCOUNT' ? '账户级' : item.symbol }}:
          {{ formatMoney(item.amount, item.currency) }} ({{ item.count }}笔)
        </Tag>
      </div>

      <!-- 筛选 -->
      <Segmented
        v-model:value="typeFilter"
        :options="[
          { label: `全部 (${interest.summary.totalCount})`, value: 'ALL' },
          {
            label: `融资利息 (${interest.summary.debitCount})`,
            value: 'DEBIT',
          },
          {
            label: `融券做空利息 (${interest.summary.shortCount})`,
            value: 'SHORT',
          },
          {
            label: `打新利息 / 借股税 (${interest.summary.ipoCount + interest.summary.sblCount})`,
            value: 'OTHER',
          },
        ]"
        size="small"
      />

      <!-- 明细表 -->
      <Table
        :columns="columns"
        :data-source="filteredItems"
        :pagination="{ pageSize: 25, showSizeChanger: true }"
        :scroll="{ x: 960 }"
        row-key="eventKey"
        size="small"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'eventTime'">
            <span class="text-xs text-slate-600 dark:text-slate-300">
              {{ formatTime(record.eventTime) }}
            </span>
          </template>
          <template v-else-if="column.key === 'eventType'">
            <Tag
              :color="typeMeta((record as InterestRecordItem).eventType).color"
            >
              {{ typeMeta((record as InterestRecordItem).eventType).label }}
            </Tag>
          </template>
          <template v-else-if="column.key === 'symbol'">
            <span class="font-medium text-slate-700 dark:text-slate-200">
              {{ record.symbol === 'ACCOUNT' ? '账户级' : record.symbol }}
            </span>
          </template>
          <template v-else-if="column.key === 'currency'">
            <Tag :color="record.currency === 'USD' ? 'geekblue' : 'orange'">
              {{ record.currency }}
            </Tag>
          </template>
          <template v-else-if="column.key === 'amount'">
            <span class="font-semibold text-amber-600 dark:text-amber-400">
              -{{ formatMoney(record.amount, record.currency) }}
            </span>
          </template>
          <template v-else-if="column.key === 'amountHkd'">
            <span class="font-medium text-slate-700 dark:text-slate-200">
              -{{ formatMoney(record.amountHkd, 'HKD') }}
            </span>
          </template>
          <template v-else-if="column.key === 'description'">
            <span class="text-xs text-slate-500 dark:text-slate-400">
              {{ record.description || record.flowName }}
            </span>
          </template>
        </template>
      </Table>
    </div>
  </Spin>
</template>
