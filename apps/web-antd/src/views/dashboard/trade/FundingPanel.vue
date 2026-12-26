<script setup lang="ts">
import type {
  FundingRecordItem,
  FundingRecordType,
  FundingResponse,
  TradeOverviewResponse,
} from './types';

import { computed, ref } from 'vue';

import { Segmented, Spin, Table, Tag } from 'ant-design-vue';

import { formatTime } from '#/utils/trade-format';

import {
  assetPnlLabel,
  formatMoney,
  formatSignedMoney,
  pnlClass,
} from './config';

const props = defineProps<{
  funding: FundingResponse | null;
  loading?: boolean;
  overview: null | TradeOverviewResponse;
}>();

const typeFilter = ref<'ALL' | 'DEPOSIT' | 'TRANSFER' | 'WITHDRAWAL'>('ALL');
const displayCurrency = ref<'HKD' | 'USD'>('HKD');

const filteredItems = computed(() => {
  const list = props.funding?.items ?? [];
  if (typeFilter.value === 'DEPOSIT') {
    return list.filter((i) => i.recordType === 'DEPOSIT');
  }
  if (typeFilter.value === 'WITHDRAWAL') {
    return list.filter((i) => i.recordType === 'WITHDRAWAL');
  }
  if (typeFilter.value === 'TRANSFER') {
    return list.filter(
      (i) => i.recordType === 'TRANSFER_IN' || i.recordType === 'TRANSFER_OUT',
    );
  }
  return list;
});

const summaryDisplay = computed(() => {
  if (!props.funding) return null;
  const s = props.funding.summary;
  const rate = props.funding.usdToHkd || 7.78;
  const assetHkd = props.overview?.assetLedger?.allAccountsAssetPnlHkd ?? null;
  if (displayCurrency.value === 'USD') {
    return {
      currency: 'USD',
      totalDeposit: s.combinedUsd.totalDeposit,
      totalWithdrawal: s.combinedUsd.totalWithdrawal,
      netDeposit: s.combinedUsd.netDeposit,
      netTransfer: s.combinedUsd.netTransfer,
      totalNetInflow: s.combinedUsd.totalNetInflow,
      tradePnl: props.overview?.combinedUsd.totalPnl ?? 0,
      assetPnl: assetHkd === null ? null : Number((assetHkd / rate).toFixed(2)),
    };
  }
  return {
    currency: 'HKD',
    totalDeposit: s.combinedHkd.totalDeposit,
    totalWithdrawal: s.combinedHkd.totalWithdrawal,
    netDeposit: s.combinedHkd.netDeposit,
    netTransfer: s.combinedHkd.netTransfer,
    totalNetInflow: s.combinedHkd.totalNetInflow,
    tradePnl: props.overview?.combinedHkd.totalPnl ?? 0,
    assetPnl: assetHkd,
  };
});

const flowLabels = new Map([
  ['1', '银行入金'],
  ['3', '银行出金'],
  ['cash withdrawal', '现金出金'],
  ['deposit', '银行入金'],
  ['deposit cash', '现金入金'],
  ['mainsubcashtransfer', '主子账户划转'],
  ['withdrawal', '银行出金'],
]);

function flowLabel(name: string) {
  const value = String(name ?? '').trim();
  return flowLabels.get(value.toLowerCase()) ?? (value || '-');
}

function recordMeta(type: FundingRecordType): {
  color: string;
  label: string;
} {
  switch (type) {
    case 'DEPOSIT': {
      return { color: 'green', label: '银行入金' };
    }
    case 'TRANSFER_IN': {
      return { color: 'blue', label: '子账户转入' };
    }
    case 'TRANSFER_OUT': {
      return { color: 'purple', label: '转出至子账户' };
    }
    case 'WITHDRAWAL': {
      return { color: 'red', label: '银行出金' };
    }
  }
}

const columns = computed(() => {
  const isUsd = displayCurrency.value === 'USD';
  return [
    {
      dataIndex: 'eventTime',
      fixed: 'left' as const,
      key: 'eventTime',
      title: '发生时间',
      width: 170,
    },
    { dataIndex: 'recordType', key: 'recordType', title: '类型', width: 115 },
    { dataIndex: 'currency', key: 'currency', title: '币种', width: 75 },
    {
      align: 'right' as const,
      dataIndex: 'amount',
      key: 'amount',
      title: '原币金额',
      width: 145,
    },
    {
      align: 'right' as const,
      dataIndex: isUsd ? 'amountUsd' : 'amountHkd',
      key: 'convertedAmount',
      title: isUsd ? '折合美元 (USD)' : '折合港币 (HKD)',
      width: 145,
    },
    {
      align: 'right' as const,
      dataIndex: 'cumulativeNetHkd',
      key: 'cumulativeNet',
      title: isUsd ? '累计净投入 (USD)' : '累计净投入 (HKD)',
      width: 155,
    },
    {
      dataIndex: 'flowName',
      key: 'flowName',
      title: '券商流水类型',
      width: 180,
    },
  ];
});

function getConvertedAmount(record: FundingRecordItem): number {
  return displayCurrency.value === 'USD' ? record.amountUsd : record.amountHkd;
}

function getCumulativeNet(record: FundingRecordItem): number {
  if (displayCurrency.value === 'USD') {
    const rate = props.funding?.usdToHkd || 7.78;
    return Number((record.cumulativeNetHkd / rate).toFixed(2));
  }
  return record.cumulativeNetHkd;
}
</script>

<template>
  <Spin :spinning="!!loading">
    <div v-if="funding && summaryDisplay" class="space-y-4">
      <!-- 顶部 5 宫格充亏总览 -->
      <div
        class="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5 [&>div]:[container-type:inline-size]"
      >
        <div
          class="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-500/25 dark:bg-emerald-500/10"
        >
          <div class="text-xs text-emerald-700 dark:text-emerald-300">
            累计入金（充值）
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums text-emerald-600 dark:text-emerald-400"
          >
            {{
              formatMoney(summaryDisplay.totalDeposit, summaryDisplay.currency)
            }}
          </div>
          <div
            class="mt-0.5 text-xs text-emerald-700/70 dark:text-emerald-300/70"
          >
            共 {{ funding.summary.depositCount }} 笔银行入金
          </div>
        </div>

        <div
          class="rounded-xl border border-rose-200 bg-rose-50/40 p-4 dark:border-rose-500/25 dark:bg-rose-500/10"
        >
          <div class="text-xs text-rose-700 dark:text-rose-300">
            累计出金（提现）
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums text-rose-600 dark:text-rose-400"
          >
            {{
              formatMoney(
                summaryDisplay.totalWithdrawal,
                summaryDisplay.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-rose-700/70 dark:text-rose-300/70">
            共 {{ funding.summary.withdrawalCount }} 笔银行出金
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/70"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            主子账户净划转
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums"
            :class="
              summaryDisplay.netTransfer >= 0
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-purple-600 dark:text-purple-400'
            "
          >
            {{
              formatSignedMoney(
                summaryDisplay.netTransfer,
                summaryDisplay.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            转入 {{ funding.summary.transferInCount }} 笔 / 转出
            {{ funding.summary.transferOutCount }} 笔
          </div>
        </div>

        <div
          class="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 dark:border-indigo-500/25 dark:bg-indigo-500/10"
        >
          <div class="text-xs text-indigo-700 dark:text-indigo-300">
            净投入本金
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums text-indigo-700 dark:text-indigo-300"
          >
            {{
              formatMoney(
                summaryDisplay.totalNetInflow,
                summaryDisplay.currency,
              )
            }}
          </div>
          <div
            class="mt-0.5 text-xs text-indigo-700/70 dark:text-indigo-300/70"
          >
            纯出入金净额
            <span class="whitespace-nowrap tabular-nums">{{
              formatMoney(summaryDisplay.netDeposit, summaryDisplay.currency)
            }}</span>
            <div>
              {{
                summaryDisplay.netTransfer === 0
                  ? '= 入金 - 出金'
                  : '= 入金 - 出金 + 划转'
              }}
            </div>
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-800/70"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            {{
              summaryDisplay.assetPnl === null
                ? '全市场交易总盈亏对照'
                : `${assetPnlLabel(summaryDisplay.assetPnl)}（含利息/返现）`
            }}
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums"
            :class="
              pnlClass(summaryDisplay.assetPnl ?? summaryDisplay.tradePnl)
            "
          >
            {{
              formatSignedMoney(
                summaryDisplay.assetPnl ?? summaryDisplay.tradePnl,
                summaryDisplay.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            其中纯交易盈亏
            <span class="whitespace-nowrap tabular-nums">{{
              formatSignedMoney(
                summaryDisplay.tradePnl,
                summaryDisplay.currency,
              )
            }}</span>
            <div class="whitespace-nowrap tabular-nums">
              1 USD = {{ funding.usdToHkd }} HKD
            </div>
          </div>
        </div>
      </div>

      <!-- 筛选与币种切换 -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          v-model:value="typeFilter"
          :options="[
            { label: `全部流水 (${funding.summary.totalCount})`, value: 'ALL' },
            {
              label: `银行入金 (${funding.summary.depositCount})`,
              value: 'DEPOSIT',
            },
            {
              label: `银行出金 (${funding.summary.withdrawalCount})`,
              value: 'WITHDRAWAL',
            },
            {
              label: `主子账户划转 (${funding.summary.transferInCount + funding.summary.transferOutCount})`,
              value: 'TRANSFER',
            },
          ]"
          size="small"
        />

        <Segmented
          v-model:value="displayCurrency"
          :options="[
            { label: '按港币 HKD 统计', value: 'HKD' },
            { label: '按美元 USD 统计', value: 'USD' },
          ]"
          size="small"
        />
      </div>

      <!-- 出入金明细表 -->
      <Table
        :columns="columns"
        :data-source="filteredItems"
        :pagination="{ pageSize: 30, showSizeChanger: true }"
        :scroll="{ x: 960 }"
        row-key="eventKey"
        size="middle"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'eventTime'">
            <span class="text-xs text-slate-600 dark:text-slate-300">
              {{ formatTime(record.eventTime) }}
            </span>
          </template>
          <template v-else-if="column.key === 'recordType'">
            <Tag
              :color="
                recordMeta((record as FundingRecordItem).recordType).color
              "
            >
              {{ recordMeta((record as FundingRecordItem).recordType).label }}
            </Tag>
          </template>
          <template v-else-if="column.key === 'currency'">
            <Tag :color="record.currency === 'USD' ? 'geekblue' : 'orange'">
              {{ record.currency }}
            </Tag>
          </template>
          <template v-else-if="column.key === 'amount'">
            <span
              class="whitespace-nowrap font-semibold tabular-nums"
              :class="
                record.amount >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              "
            >
              {{ formatSignedMoney(record.amount, record.currency) }}
            </span>
          </template>
          <template v-else-if="column.key === 'convertedAmount'">
            <span
              class="whitespace-nowrap font-medium tabular-nums"
              :class="
                getConvertedAmount(record as FundingRecordItem) >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              "
            >
              {{
                formatSignedMoney(
                  getConvertedAmount(record as FundingRecordItem),
                  displayCurrency,
                )
              }}
            </span>
          </template>
          <template v-else-if="column.key === 'cumulativeNet'">
            <span
              class="whitespace-nowrap font-semibold tabular-nums text-slate-700 dark:text-slate-200"
            >
              {{
                formatMoney(
                  getCumulativeNet(record as FundingRecordItem),
                  displayCurrency,
                )
              }}
            </span>
          </template>
          <template v-else-if="column.key === 'flowName'">
            <span class="text-xs text-slate-500 dark:text-slate-400">
              {{ flowLabel(record.flowName) }}
              <template
                v-if="
                  record.description && record.description !== record.flowName
                "
              >
                · {{ record.description }}
              </template>
            </span>
          </template>
        </template>
      </Table>
    </div>
  </Spin>
</template>
