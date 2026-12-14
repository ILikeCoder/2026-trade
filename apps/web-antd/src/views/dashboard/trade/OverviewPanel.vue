<script setup lang="ts">
import type {
  AccountMode,
  FeeBreakdownItem,
  MarketFilter,
  TradeOverviewResponse,
} from './types';

import { computed, ref } from 'vue';

import { Button, Segmented, Tag, Tooltip } from 'ant-design-vue';

import {
  formatMoney,
  formatSignedMoney,
  pnlClass,
  pnlDarkClass,
} from './config';

const props = defineProps<{
  accountMode: AccountMode;
  activeMarket: MarketFilter;
  loading?: boolean;
  lossCount: number;
  overview: null | TradeOverviewResponse;
  winCount: number;
  winRate: number;
}>();

const emit = defineEmits<{
  (e: 'openFunding'): void;
  (e: 'openInterest'): void;
  (e: 'selectMarket', market: MarketFilter): void;
}>();

const combinedCurrency = ref<'HKD' | 'USD'>('HKD');
const showFeeDetail = ref(false);
const showAssetLedger = ref(true);

const combinedPrimary = computed(() => {
  if (!props.overview) return null;
  const usdObj = props.overview.combinedUsd;
  const hkdObj = props.overview.combinedHkd;

  if (combinedCurrency.value === 'HKD') {
    return {
      currency: 'HKD',
      secondaryCurrency: 'USD',
      totalPnl: hkdObj.totalPnl,
      secondaryTotalPnl: usdObj.totalPnl,
      stockPnl: hkdObj.stockPnl,
      derivativePnl: hkdObj.derivativePnl,
      dividendNet: hkdObj.dividendNet,
      totalFee: hkdObj.totalFee,
      secondaryTotalFee: usdObj.totalFee,
      subAccountPnl:
        props.accountMode === 'COMBINED'
          ? (props.overview.subAccount?.netPnlHkd ?? 0)
          : 0,
    };
  }
  return {
    currency: 'USD',
    secondaryCurrency: 'HKD',
    totalPnl: usdObj.totalPnl,
    secondaryTotalPnl: hkdObj.totalPnl,
    stockPnl: usdObj.stockPnl,
    derivativePnl: usdObj.derivativePnl,
    dividendNet: usdObj.dividendNet,
    totalFee: usdObj.totalFee,
    secondaryTotalFee: hkdObj.totalFee,
    subAccountPnl:
      props.accountMode === 'COMBINED'
        ? (props.overview.subAccount?.netPnlUsd ?? 0)
        : 0,
  };
});

const activeScopeStats = computed(() => {
  if (!props.overview) {
    return { label: '', orderCount: 0, underlyingCount: 0 };
  }
  if (props.activeMarket === 'US') {
    return {
      label: '美股',
      orderCount: props.overview.us.orderCount,
      underlyingCount: props.overview.us.underlyingCount,
    };
  }
  if (props.activeMarket === 'HK') {
    return {
      label: '港股',
      orderCount: props.overview.hk.orderCount,
      underlyingCount: props.overview.hk.underlyingCount,
    };
  }
  return {
    label: '全市场',
    orderCount: props.overview.combinedUsd.orderCount,
    underlyingCount: props.overview.combinedUsd.underlyingCount,
  };
});

function feePercent(item: FeeBreakdownItem, list: FeeBreakdownItem[]): number {
  const total = list.reduce((s, i) => s + i.amount, 0);
  if (total <= 0) return 0;
  return Math.min(100, Math.round((item.amount / total) * 1000) / 10);
}
</script>

<template>
  <div v-if="overview && combinedPrimary" class="mb-5 space-y-4">
    <!-- Hero 全市场合计横幅 -->
    <div
      class="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-6 text-white shadow-lg"
    >
      <div
        class="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-indigo-500/15 blur-3xl"
      ></div>
      <div
        class="pointer-events-none absolute -bottom-16 left-1/3 h-48 w-48 rounded-full bg-sky-500/10 blur-3xl"
      ></div>

      <div
        class="relative flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-5"
      >
        <div>
          <div class="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            <span
              class="inline-block h-2 w-2 rounded-full bg-emerald-400"
            ></span>
            <span>
              {{
                accountMode === 'COMBINED'
                  ? '合并账户合计净盈亏（主账户 + 日内融子账户'
                  : accountMode === 'SUB'
                    ? `日内融子账户合计净盈亏（${overview.combinedUsd.orderCount} 笔真实成交`
                    : '主账户合计净盈亏（美股 + 港股'
              }}，按 1 USD = {{ overview.usdToHkd }} HKD 折算）
            </span>
            <Tag
              v-if="
                accountMode === 'COMBINED' &&
                combinedPrimary.subAccountPnl !== 0
              "
              class="!m-0"
              color="purple"
            >
              含日内融子账户
              {{
                formatSignedMoney(
                  combinedPrimary.subAccountPnl,
                  combinedPrimary.currency,
                )
              }}
            </Tag>
          </div>
          <div class="mt-2 flex flex-wrap items-baseline gap-3">
            <span
              class="text-4xl font-bold tracking-tight"
              :class="pnlDarkClass(combinedPrimary.totalPnl)"
            >
              {{
                formatSignedMoney(
                  combinedPrimary.totalPnl,
                  combinedPrimary.currency,
                )
              }}
            </span>
            <span class="text-sm text-slate-400">
              约
              {{
                formatSignedMoney(
                  combinedPrimary.secondaryTotalPnl,
                  combinedPrimary.secondaryCurrency,
                )
              }}
            </span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Segmented
            v-model:value="combinedCurrency"
            :options="[
              { label: '按港币 HKD', value: 'HKD' },
              { label: '按美元 USD', value: 'USD' },
            ]"
            size="small"
          />
          <Button
            v-if="accountMode !== 'SUB'"
            size="small"
            class="!border-white/25 !bg-white/10 !text-white hover:!border-white/45 hover:!bg-white/20"
            @click="showAssetLedger = !showAssetLedger"
          >
            {{ showAssetLedger ? '收起资产总账' : '展开资产总账' }}
          </Button>
          <Button
            size="small"
            class="!border-white/25 !bg-white/10 !text-white hover:!border-white/45 hover:!bg-white/20"
            @click="showFeeDetail = !showFeeDetail"
          >
            {{ showFeeDetail ? '收起手续费明细' : '查看手续费构成' }}
          </Button>
        </div>
      </div>

      <!-- 核心指标 5 列 -->
      <div
        class="relative mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5"
      >
        <div class="rounded-xl bg-white/5 p-3.5 backdrop-blur-sm">
          <div class="text-xs text-slate-400">正股净盈亏</div>
          <div
            class="mt-1 text-xl font-semibold"
            :class="pnlDarkClass(combinedPrimary.stockPnl)"
          >
            {{
              formatSignedMoney(
                combinedPrimary.stockPnl,
                combinedPrimary.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            {{ overview.combinedUsd.stockOrderCount }} 笔正股成交
          </div>
        </div>

        <div class="rounded-xl bg-white/5 p-3.5 backdrop-blur-sm">
          <div class="text-xs text-slate-400">
            衍生品净盈亏（期权 + 牛熊证）
          </div>
          <div
            class="mt-1 text-xl font-semibold"
            :class="pnlDarkClass(combinedPrimary.derivativePnl)"
          >
            {{
              formatSignedMoney(
                combinedPrimary.derivativePnl,
                combinedPrimary.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            {{ overview.combinedUsd.derivativeOrderCount }} 笔衍生品成交
          </div>
        </div>

        <div class="rounded-xl bg-amber-500/10 p-3.5 ring-1 ring-amber-400/20">
          <div class="text-xs text-amber-200/90">
            累计总手续费（含税/公司行动费）
          </div>
          <div class="mt-1 text-xl font-semibold text-amber-300">
            {{
              formatMoney(combinedPrimary.totalFee, combinedPrimary.currency)
            }}
          </div>
          <div class="mt-0.5 text-xs text-amber-200/70">
            约
            {{
              formatMoney(
                combinedPrimary.secondaryTotalFee,
                combinedPrimary.secondaryCurrency,
              )
            }}
          </div>
        </div>

        <div class="rounded-xl bg-white/5 p-3.5 backdrop-blur-sm">
          <div class="text-xs text-slate-400">现金分红净额（扣税后）</div>
          <div class="mt-1 text-xl font-semibold text-sky-300">
            {{
              formatSignedMoney(
                combinedPrimary.dividendNet,
                combinedPrimary.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            美股 {{ formatMoney(overview.us.dividendNet, 'USD') }} · 港股
            {{ formatMoney(overview.hk.dividendNet, 'HKD') }}
          </div>
        </div>

        <div class="rounded-xl bg-white/5 p-3.5 backdrop-blur-sm">
          <div class="text-xs text-slate-400">
            标的胜率 / 交易规模
            <span
              v-if="activeMarket !== 'ALL'"
              class="ml-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-200"
            >
              {{ activeScopeStats.label }}
            </span>
          </div>
          <div class="mt-1 text-xl font-semibold text-white">
            {{ winRate }}%
            <span class="text-xs font-normal text-slate-400">
              ({{ winCount }}盈 / {{ lossCount }}亏)
            </span>
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            {{ activeScopeStats.underlyingCount }} 只标的 ·
            {{ activeScopeStats.orderCount }} 笔成交
          </div>
        </div>
      </div>
      <!-- 日内融子账户专属划转对照条 -->
      <div
        v-if="accountMode === 'SUB' && overview.subAccount"
        class="relative mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-white/5 px-4 py-3 text-xs ring-1 ring-white/10"
      >
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <span class="text-slate-400">主账户划入本金：</span>
            <span class="font-semibold text-sky-300">
              {{
                formatMoney(
                  combinedCurrency === 'HKD'
                    ? overview.subAccount.totalAllocatedUsd * overview.usdToHkd
                    : overview.subAccount.totalAllocatedUsd,
                  combinedCurrency,
                )
              }}
            </span>
          </div>
          <div>
            <span class="text-slate-400">已划回主账户：</span>
            <span class="font-semibold text-emerald-300">
              {{
                formatMoney(
                  combinedCurrency === 'HKD'
                    ? overview.subAccount.totalReturnedUsd * overview.usdToHkd
                    : overview.subAccount.totalReturnedUsd,
                  combinedCurrency,
                )
              }}
            </span>
          </div>
          <div>
            <span class="text-slate-400">主子划转净差：</span>
            <span
              class="font-semibold"
              :class="
                pnlDarkClass(
                  overview.subAccount.transferNetUsd ??
                    overview.subAccount.netPnlUsd,
                )
              "
            >
              {{
                formatSignedMoney(
                  combinedCurrency === 'HKD'
                    ? (overview.subAccount.transferNetHkd ??
                        overview.subAccount.netPnlHkd)
                    : (overview.subAccount.transferNetUsd ??
                        overview.subAccount.netPnlUsd),
                  combinedCurrency,
                )
              }}
            </span>
            <span class="ml-1 text-slate-400">
              ({{ overview.subAccount.transferCount }}笔划转)
            </span>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <Button
            size="small"
            type="link"
            class="!px-0 !text-sky-300"
            @click="emit('openFunding')"
          >
            查看划转记录 →
          </Button>
        </div>
      </div>

      <!-- 出入金与充亏对照条（主账户 / 合并账户） -->
      <div
        v-else-if="overview.funding && overview.funding.totalCount > 0"
        class="relative mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-white/5 px-4 py-3 text-xs ring-1 ring-white/10"
      >
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <span class="text-slate-400">累计入金：</span>
            <span class="font-semibold text-emerald-300">
              {{
                formatMoney(
                  combinedCurrency === 'HKD'
                    ? overview.funding.combinedHkd.totalDeposit
                    : overview.funding.combinedUsd.totalDeposit,
                  combinedCurrency,
                )
              }}
            </span>
            <span class="ml-1 text-slate-400">
              ({{ overview.funding.depositCount }}笔)
            </span>
          </div>
          <div>
            <span class="text-slate-400">累计出金：</span>
            <span class="font-semibold text-rose-300">
              {{
                formatMoney(
                  combinedCurrency === 'HKD'
                    ? overview.funding.combinedHkd.totalWithdrawal
                    : overview.funding.combinedUsd.totalWithdrawal,
                  combinedCurrency,
                )
              }}
            </span>
            <span class="ml-1 text-slate-400">
              ({{ overview.funding.withdrawalCount }}笔)
            </span>
          </div>
          <div v-if="overview.funding.combinedHkd.netTransfer !== 0">
            <span class="text-slate-400">主子账户净划转：</span>
            <span class="font-semibold text-sky-300">
              {{
                formatSignedMoney(
                  combinedCurrency === 'HKD'
                    ? overview.funding.combinedHkd.netTransfer
                    : overview.funding.combinedUsd.netTransfer,
                  combinedCurrency,
                )
              }}
            </span>
          </div>
          <div>
            <span class="text-slate-400">净投入本金：</span>
            <span class="font-semibold text-white">
              {{
                formatMoney(
                  combinedCurrency === 'HKD'
                    ? overview.funding.combinedHkd.totalNetInflow
                    : overview.funding.combinedUsd.totalNetInflow,
                  combinedCurrency,
                )
              }}
            </span>
          </div>
          <div v-if="overview.interest && overview.interest.totalCount > 0">
            <span class="text-slate-400">融资融券利息：</span>
            <span class="font-semibold text-amber-300">
              {{
                formatMoney(
                  combinedCurrency === 'HKD'
                    ? overview.interest.totalFinancingHkd
                    : overview.interest.totalFinancingUsd,
                  combinedCurrency,
                )
              }}
            </span>
            <span class="ml-1 text-slate-400">
              ({{ overview.interest.totalCount }}笔)
            </span>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <Button
            size="small"
            type="link"
            class="!px-0 !text-amber-300"
            @click="emit('openInterest')"
          >
            利息明细 →
          </Button>
          <Button
            size="small"
            type="link"
            class="!px-0 !text-sky-300"
            @click="emit('openFunding')"
          >
            出入金明细 →
          </Button>
        </div>
      </div>
    </div>

    <!-- 美股 vs 港股 双市场并列卡 -->
    <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <!-- 美股卡片 -->
      <div
        class="cursor-pointer rounded-2xl border bg-white p-5 shadow-sm transition hover:shadow-md dark:bg-slate-900/90"
        :class="
          activeMarket === 'US'
            ? 'border-indigo-500 ring-2 ring-indigo-500/20'
            : 'border-slate-200 dark:border-slate-800'
        "
        @click="emit('selectMarket', activeMarket === 'US' ? 'ALL' : 'US')"
      >
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span
              class="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-sm font-bold text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              US
            </span>
            <div>
              <div class="text-base font-semibold text-slate-900 dark:text-slate-100">
                美股市场
                <span class="ml-1 text-xs font-normal text-slate-400">
                  正股 + 期权
                </span>
              </div>
              <div class="text-xs text-slate-500 dark:text-slate-400">
                {{ overview.us.underlyingCount }} 只标的 ·
                {{ overview.us.orderCount }} 笔成交（正股
                {{ overview.us.stockOrderCount }} / 期权
                {{ overview.us.derivativeOrderCount }}）
              </div>
            </div>
          </div>

          <div class="text-right">
            <div class="text-xs text-slate-500 dark:text-slate-400">美股净盈亏</div>
            <div
              class="text-2xl font-bold"
              :class="pnlClass(overview.us.totalPnl)"
            >
              {{ formatSignedMoney(overview.us.totalPnl, 'USD') }}
            </div>
          </div>
        </div>

        <div
          class="mt-4 grid grid-cols-4 gap-3 border-t border-slate-100 pt-3.5 text-sm dark:border-slate-800"
        >
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">正股盈亏</div>
            <div
              class="mt-0.5 font-semibold"
              :class="pnlClass(overview.us.stockPnl)"
            >
              {{ formatSignedMoney(overview.us.stockPnl, 'USD') }}
            </div>
          </div>
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">期权盈亏</div>
            <div
              class="mt-0.5 font-semibold"
              :class="pnlClass(overview.us.derivativePnl)"
            >
              {{ formatSignedMoney(overview.us.derivativePnl, 'USD') }}
            </div>
          </div>
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">分红净额</div>
            <div class="mt-0.5 font-semibold text-sky-600 dark:text-sky-400">
              {{ formatSignedMoney(overview.us.dividendNet, 'USD') }}
            </div>
          </div>
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              累计费用
              <Tooltip
                v-if="overview.us.shortInterest > 0"
                :title="`另产生做空融券利息 ${formatMoney(overview.us.shortInterest, 'USD')}（未计入单标的交易盈亏，与长桥 App 口径一致）`"
              >
                <span
                  class="ml-0.5 cursor-help text-slate-400 underline decoration-dotted"
                >
                  含税
                </span>
              </Tooltip>
            </div>
            <div class="mt-0.5 font-semibold text-amber-600 dark:text-amber-400">
              {{ formatMoney(overview.us.totalFee, 'USD') }}
            </div>
          </div>
        </div>
      </div>

      <!-- 港股卡片 -->
      <div
        class="cursor-pointer rounded-2xl border bg-white p-5 shadow-sm transition hover:shadow-md dark:bg-slate-900/90"
        :class="
          activeMarket === 'HK'
            ? 'border-orange-500 ring-2 ring-orange-500/20'
            : 'border-slate-200 dark:border-slate-800'
        "
        @click="emit('selectMarket', activeMarket === 'HK' ? 'ALL' : 'HK')"
      >
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span
              class="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-50 text-sm font-bold text-orange-600 dark:bg-orange-500/15 dark:text-orange-300"
            >
              HK
            </span>
            <div>
              <div class="text-base font-semibold text-slate-900 dark:text-slate-100">
                港股市场
                <span class="ml-1 text-xs font-normal text-slate-400">
                  正股 + 牛熊证
                </span>
              </div>
              <div class="text-xs text-slate-500 dark:text-slate-400">
                {{ overview.hk.underlyingCount }} 只标的 ·
                {{ overview.hk.orderCount }} 笔成交（正股
                {{ overview.hk.stockOrderCount }} / 牛熊证
                {{ overview.hk.derivativeOrderCount }}）
              </div>
            </div>
          </div>

          <div class="text-right">
            <div class="text-xs text-slate-500 dark:text-slate-400">港股净盈亏</div>
            <div
              class="text-2xl font-bold"
              :class="pnlClass(overview.hk.totalPnl)"
            >
              {{ formatSignedMoney(overview.hk.totalPnl, 'HKD') }}
            </div>
          </div>
        </div>

        <div
          class="mt-4 grid grid-cols-4 gap-3 border-t border-slate-100 pt-3.5 text-sm dark:border-slate-800"
        >
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">正股盈亏</div>
            <div
              class="mt-0.5 font-semibold"
              :class="pnlClass(overview.hk.stockPnl)"
            >
              {{ formatSignedMoney(overview.hk.stockPnl, 'HKD') }}
            </div>
          </div>
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">牛熊证盈亏</div>
            <div
              class="mt-0.5 font-semibold"
              :class="pnlClass(overview.hk.derivativePnl)"
            >
              {{ formatSignedMoney(overview.hk.derivativePnl, 'HKD') }}
            </div>
          </div>
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">分红净额</div>
            <div class="mt-0.5 font-semibold text-sky-600 dark:text-sky-400">
              {{ formatSignedMoney(overview.hk.dividendNet, 'HKD') }}
            </div>
          </div>
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">累计费用</div>
            <div class="mt-0.5 font-semibold text-amber-600 dark:text-amber-400">
              {{ formatMoney(overview.hk.totalFee, 'HKD') }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 全账户资产总账对账卡（含利息、打新费、换汇点差、货基收益、活动返现） -->
    <div
      v-if="showAssetLedger && overview.assetLedger && accountMode !== 'SUB'"
      class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
    >
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="text-base font-semibold text-slate-900 dark:text-slate-100">
            全账户资产总账（含非交易损益，与银行净入金 0 误差对平）
          </span>
          <span class="ml-2 text-xs text-slate-400">
            折合港币 HKD（按 1 USD = {{ overview.usdToHkd }} HKD）
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-3 text-xs">
          <span class="text-slate-500 dark:text-slate-400">
            主账户不含返现：
            <strong
              :class="pnlClass(overview.assetLedger.mainAssetExclPromoHkd)"
            >
              {{
                formatSignedMoney(
                  overview.assetLedger.mainAssetExclPromoHkd,
                  'HKD',
                )
              }}
            </strong>
          </span>
          <span class="text-slate-500 dark:text-slate-400">
            主账户实账(含返现)：
            <strong
              :class="pnlClass(overview.assetLedger.mainAssetInclPromoHkd)"
            >
              {{
                formatSignedMoney(
                  overview.assetLedger.mainAssetInclPromoHkd,
                  'HKD',
                )
              }}
            </strong>
          </span>
          <span
            class="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            主+子全账户实亏：
            <strong
              :class="pnlClass(overview.assetLedger.allAccountsAssetPnlHkd)"
            >
              {{
                formatSignedMoney(
                  overview.assetLedger.allAccountsAssetPnlHkd,
                  'HKD',
                )
              }}
            </strong>
          </span>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div class="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
          <div class="text-xs text-slate-500 dark:text-slate-400">
            股票/衍生品交易盈亏
          </div>
          <div
            class="mt-1 text-base font-bold"
            :class="pnlClass(overview.assetLedger.tradePnlHkd)"
          >
            {{ formatSignedMoney(overview.assetLedger.tradePnlHkd, 'HKD') }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            {{
              overview.assetLedger.mainUnderlyingCount ??
              overview.combinedUsd.underlyingCount
            }}
            只主账户标的
          </div>
        </div>

        <div class="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
          <div class="text-xs text-slate-500 dark:text-slate-400">
            融资融券利息 + 借股税
          </div>
          <div
            class="mt-1 text-base font-bold"
            :class="pnlClass(overview.assetLedger.financingCostHkd)"
          >
            {{
              formatSignedMoney(overview.assetLedger.financingCostHkd, 'HKD')
            }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            融资 / 融券 / 打新息 / SBL
          </div>
        </div>

        <div class="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
          <div class="text-xs text-slate-500 dark:text-slate-400">
            打新申购手续费
          </div>
          <div
            class="mt-1 text-base font-bold"
            :class="pnlClass(overview.assetLedger.ipoHandlingFeeHkd)"
          >
            {{
              formatSignedMoney(overview.assetLedger.ipoHandlingFeeHkd, 'HKD')
            }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            共 {{ overview.assetLedger.ipoHandlingCount }} 笔申购费
          </div>
        </div>

        <div class="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
          <div class="text-xs text-slate-500 dark:text-slate-400">
            换汇点差损耗 (FX)
          </div>
          <div
            class="mt-1 text-base font-bold"
            :class="pnlClass(overview.assetLedger.fxSpreadHkd)"
          >
            {{ formatSignedMoney(overview.assetLedger.fxSpreadHkd, 'HKD') }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            来回换汇 {{ overview.assetLedger.fxConversionCount }} 次
          </div>
        </div>

        <div class="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
          <div class="text-xs text-slate-500 dark:text-slate-400">
            货币基金净收益
          </div>
          <div
            class="mt-1 text-base font-bold"
            :class="pnlClass(overview.assetLedger.mmfYieldHkd)"
          >
            {{ formatSignedMoney(overview.assetLedger.mmfYieldHkd, 'HKD') }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            {{ formatMoney(overview.assetLedger.mmfHkd, 'HKD') }} +
            {{ formatMoney(overview.assetLedger.mmfUsd, 'USD') }}
          </div>
        </div>

        <div class="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
          <div class="text-xs text-slate-500 dark:text-slate-400">
            券商活动现金奖励
          </div>
          <div
            class="mt-1 text-base font-bold"
            :class="pnlClass(overview.assetLedger.promoRewardHkd)"
          >
            {{ formatSignedMoney(overview.assetLedger.promoRewardHkd, 'HKD') }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            {{ overview.assetLedger.promoCount }} 笔（{{
              formatMoney(overview.assetLedger.promoHkd, 'HKD')
            }}
            + {{ formatMoney(overview.assetLedger.promoUsd, 'USD') }}）
          </div>
        </div>
      </div>
    </div>

    <!-- 手续费构成分析展开区 -->
    <div
      v-if="showFeeDetail"
      class="grid grid-cols-1 gap-4 rounded-2xl border border-amber-200/70 bg-amber-50/40 p-5 dark:border-amber-500/20 dark:bg-slate-900/90 lg:grid-cols-2"
    >
      <div>
        <div class="mb-3 flex items-center justify-between">
          <div class="font-semibold text-slate-800 dark:text-slate-100">
            美股手续费构成（合计
            {{ formatMoney(overview.us.totalFee, 'USD') }}）
          </div>
          <Tag v-if="overview.us.shortInterest > 0" color="default">
            另有做空利息 {{ formatMoney(overview.us.shortInterest, 'USD') }}
          </Tag>
        </div>
        <div class="space-y-2">
          <div
            v-for="fee in overview.feeBreakdown.us"
            :key="fee.feeCode"
            class="rounded-lg bg-white px-3 py-2 shadow-sm dark:bg-slate-800/80"
          >
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-slate-700 dark:text-slate-200">
                {{ fee.feeName }}
                <span class="ml-1 text-slate-400">({{ fee.count }} 笔)</span>
              </span>
              <span class="font-semibold text-amber-600 dark:text-amber-400">
                {{ formatMoney(fee.amount, 'USD') }}
                <span class="ml-1 font-normal text-slate-400">
                  {{ feePercent(fee, overview.feeBreakdown.us) }}%
                </span>
              </span>
            </div>
            <div
              class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700"
            >
              <div
                class="h-full rounded-full bg-indigo-500"
                :style="{
                  width: `${feePercent(fee, overview.feeBreakdown.us)}%`,
                }"
              ></div>
            </div>
          </div>
        </div>
      </div>

      <div>
        <div class="mb-3 flex items-center justify-between">
          <div class="font-semibold text-slate-800 dark:text-slate-100">
            港股手续费构成（合计
            {{ formatMoney(overview.hk.totalFee, 'HKD') }}）
          </div>
          <span class="text-xs text-slate-500 dark:text-slate-400">
            含交易费、印花税、IPO中签、爆证及分红代收费
          </span>
        </div>
        <div class="space-y-2">
          <div
            v-for="fee in overview.feeBreakdown.hk"
            :key="fee.feeCode"
            class="rounded-lg bg-white px-3 py-2 shadow-sm dark:bg-slate-800/80"
          >
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-slate-700 dark:text-slate-200">
                {{ fee.feeName }}
                <span class="ml-1 text-slate-400">({{ fee.count }} 笔)</span>
              </span>
              <span class="font-semibold text-amber-600 dark:text-amber-400">
                {{ formatMoney(fee.amount, 'HKD') }}
                <span class="ml-1 font-normal text-slate-400">
                  {{ feePercent(fee, overview.feeBreakdown.hk) }}%
                </span>
              </span>
            </div>
            <div
              class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700"
            >
              <div
                class="h-full rounded-full bg-orange-500"
                :style="{
                  width: `${feePercent(fee, overview.feeBreakdown.hk)}%`,
                }"
              ></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
