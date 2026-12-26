<script setup lang="ts">
import type {
  AccountMode,
  BrokerFilter,
  FeeBreakdownItem,
  MarketFilter,
  TradeOverviewResponse,
} from './types';

import { computed, ref } from 'vue';

import { Button, Segmented, Tag, Tooltip } from 'ant-design-vue';

import {
  assetPnlLabel,
  brokerName,
  formatMoney,
  formatSignedMoney,
  pnlClass,
} from './config';

const props = defineProps<{
  accountMode: AccountMode;
  activeBroker?: BrokerFilter;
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

const brokerLabel = computed(() => {
  if (props.activeBroker === 'ALL')
    return '全部券商合计（长桥 + 老虎 + 华盛 + 盈透）';
  return brokerName(props.activeBroker);
});

const combinedCurrency = ref<'HKD' | 'USD'>('HKD');
const activeDetailPanel = ref<'FEE' | 'LEDGER' | 'NONE'>('LEDGER');

function toggleDetailPanel(panel: 'FEE' | 'LEDGER') {
  activeDetailPanel.value = activeDetailPanel.value === panel ? 'NONE' : panel;
}

const showAssetLedger = computed(() => activeDetailPanel.value === 'LEDGER');
const showFeeDetail = computed(() => activeDetailPanel.value === 'FEE');

const hasAnyDerivatives = computed(
  () =>
    (props.overview?.combinedUsd.derivativeOrderCount ?? 0) > 0 ||
    (props.overview?.combinedUsd.derivativePnl ?? 0) !== 0,
);

const hasAnyDividend = computed(
  () => (props.overview?.combinedUsd.dividendNet ?? 0) !== 0,
);

const heroCoreGridClass = computed(() => {
  const count =
    3 + (hasAnyDerivatives.value ? 1 : 0) + (hasAnyDividend.value ? 1 : 0);
  if (count >= 5) return 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-5';
  if (count === 4) return 'grid-cols-2 sm:grid-cols-2 lg:grid-cols-4';
  return 'grid-cols-1 sm:grid-cols-3';
});

const usHasDerivative = computed(
  () =>
    (props.overview?.us.derivativeOrderCount ?? 0) > 0 ||
    (props.overview?.us.derivativePnl ?? 0) !== 0,
);
const usHasDividend = computed(
  () => (props.overview?.us.dividendNet ?? 0) !== 0,
);
const usMetricGridClass = computed(() => {
  const count =
    2 + (usHasDerivative.value ? 1 : 0) + (usHasDividend.value ? 1 : 0);
  if (count === 4)
    return 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4';
  if (count === 3) return 'grid-cols-2 sm:grid-cols-3';
  return 'grid-cols-2';
});

const hkHasDerivative = computed(
  () =>
    (props.overview?.hk.derivativeOrderCount ?? 0) > 0 ||
    (props.overview?.hk.derivativePnl ?? 0) !== 0,
);
const hkHasDividend = computed(
  () => (props.overview?.hk.dividendNet ?? 0) !== 0,
);
const hkMetricGridClass = computed(() => {
  const count =
    2 + (hkHasDerivative.value ? 1 : 0) + (hkHasDividend.value ? 1 : 0);
  if (count === 4)
    return 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4';
  if (count === 3) return 'grid-cols-2 sm:grid-cols-3';
  return 'grid-cols-2';
});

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

const assetLedgerDisplay = computed(() => {
  const ledger = props.overview?.assetLedger;
  if (!ledger || !props.overview) return null;
  const rate = props.overview.usdToHkd || 7.78;
  const isUsd = combinedCurrency.value === 'USD';
  const conv = (hkdVal: number) =>
    isUsd ? Number((hkdVal / rate).toFixed(2)) : hkdVal;
  const cur = isUsd ? 'USD' : 'HKD';
  const secCur = isUsd ? 'HKD' : 'USD';
  const convSec = (hkdVal: number) =>
    isUsd ? hkdVal : Number((hkdVal / rate).toFixed(2));

  return {
    currency: cur,
    secondaryCurrency: secCur,
    tradePnl: conv(ledger.tradePnlHkd),
    financingCost: conv(ledger.financingCostHkd),
    ipoHandlingFee: conv(ledger.ipoHandlingFeeHkd),
    fxSpread: conv(ledger.fxSpreadHkd),
    mmfYield: conv(ledger.mmfYieldHkd),
    promoReward: conv(ledger.promoRewardHkd),
    mainAssetExclPromo: conv(ledger.mainAssetExclPromoHkd),
    mainAssetInclPromo: conv(ledger.mainAssetInclPromoHkd),
    allAccountsAssetPnl: conv(ledger.allAccountsAssetPnlHkd),
    allAccountsAssetPnlSecondary: convSec(ledger.allAccountsAssetPnlHkd),
    subAccountPnl: conv(ledger.subAccountPnlHkd),
    hasSubPnl: ledger.subAccountPnlHkd !== 0,
    visibleItems: [
      {
        key: 'trade',
        label: '股票/衍生品交易盈亏',
        value: conv(ledger.tradePnlHkd),
        sub: `${ledger.mainUnderlyingCount ?? props.overview.combinedUsd.underlyingCount} 只主账户标的`,
        show: true,
      },
      {
        key: 'financing',
        label: '融资融券利息 + 借股税',
        value: conv(ledger.financingCostHkd),
        sub: '融资 / 融券 / 打新息 / SBL',
        show: ledger.financingCostHkd !== 0,
      },
      {
        key: 'ipo',
        label: '打新申购手续费',
        value: conv(ledger.ipoHandlingFeeHkd),
        sub: `共 ${ledger.ipoHandlingCount} 笔申购费`,
        show: ledger.ipoHandlingCount > 0 || ledger.ipoHandlingFeeHkd !== 0,
      },
      {
        key: 'fx',
        label: '换汇点差损耗 (FX)',
        value: conv(ledger.fxSpreadHkd),
        sub: `来回换汇 ${ledger.fxConversionCount} 次`,
        show: ledger.fxConversionCount > 0 || ledger.fxSpreadHkd !== 0,
      },
      {
        key: 'mmf',
        label: '货币基金净收益',
        value: conv(ledger.mmfYieldHkd),
        amounts: [
          formatMoney(ledger.mmfHkd, 'HKD'),
          formatMoney(ledger.mmfUsd, 'USD'),
        ],
        show:
          ledger.mmfYieldHkd !== 0 ||
          ledger.mmfHkd !== 0 ||
          ledger.mmfUsd !== 0,
      },
      {
        key: 'promo',
        label: '券商活动现金奖励',
        value: conv(ledger.promoRewardHkd),
        sub: `${ledger.promoCount} 笔`,
        amounts: [
          formatMoney(ledger.promoHkd, 'HKD'),
          formatMoney(ledger.promoUsd, 'USD'),
        ],
        show: ledger.promoCount > 0 || ledger.promoRewardHkd !== 0,
      },
    ].filter((i) => i.show),
  };
});

const ledgerGridClass = computed(() => {
  const n = assetLedgerDisplay.value?.visibleItems.length ?? 6;
  if (n >= 6) return 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-6';
  if (n === 5) return 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-5';
  if (n === 4) return 'grid-cols-2 sm:grid-cols-2 lg:grid-cols-4';
  if (n === 3) return 'grid-cols-1 sm:grid-cols-3';
  return 'grid-cols-1 sm:grid-cols-2';
});

const activeScopeStats = computed(() => {
  if (!props.overview) {
    return { label: '', orderCount: 0, underlyingCount: 0 };
  }
  const isHk = props.activeMarket === 'HK';
  const market = isHk ? props.overview.hk : props.overview.us;
  return {
    label: isHk ? '港股' : '美股',
    orderCount: market.orderCount,
    underlyingCount: market.underlyingCount,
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
    <!-- Hero 全市场合计横幅（清爽极简白底卡片风格） -->
    <div
      class="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-100"
    >
      <div
        class="relative flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5 dark:border-slate-800"
      >
        <div>
          <div
            class="flex flex-wrap items-center gap-2 text-xs text-slate-500 sm:text-sm dark:text-slate-400"
          >
            <span
              class="inline-block h-2 w-2 rounded-full bg-indigo-500"
            ></span>
            <span class="font-medium text-slate-700 dark:text-slate-200">
              {{ brokerLabel }} ·
              {{
                activeBroker === 'ALL'
                  ? '全平台纯交易净盈亏（美股 + 港股'
                  : activeBroker && activeBroker !== 'LONGPORT'
                    ? '纯交易净盈亏（美股 + 港股'
                    : accountMode === 'COMBINED'
                      ? '合并账户纯交易净盈亏（主账户 + 日内融子账户'
                      : accountMode === 'SUB'
                        ? `日内融子账户纯交易净盈亏（${overview.combinedUsd.orderCount} 笔真实成交`
                        : '主账户纯交易净盈亏（美股 + 港股'
              }}，按 1 USD = {{ overview.usdToHkd }} HKD 折算）
            </span>
            <Tag
              v-if="
                (accountMode === 'COMBINED' || activeBroker === 'ALL') &&
                combinedPrimary.subAccountPnl !== 0
              "
              class="!m-0 whitespace-nowrap tabular-nums"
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
          <div class="mt-2.5 flex flex-wrap items-center gap-3 sm:gap-4">
            <div class="flex flex-wrap items-baseline gap-2.5">
              <span
                class="whitespace-nowrap text-3xl font-extrabold tabular-nums tracking-tight sm:text-4xl"
                :class="pnlClass(combinedPrimary.totalPnl)"
              >
                {{
                  formatSignedMoney(
                    combinedPrimary.totalPnl,
                    combinedPrimary.currency,
                  )
                }}
              </span>
              <span
                class="whitespace-nowrap text-sm font-medium tabular-nums text-slate-400"
              >
                约
                {{
                  formatSignedMoney(
                    combinedPrimary.secondaryTotalPnl,
                    combinedPrimary.secondaryCurrency,
                  )
                }}
              </span>
            </div>

            <!-- 全账户资产净盈亏并排胶囊（含非交易利息/打新/换汇/返现） -->
            <div
              v-if="assetLedgerDisplay && accountMode !== 'SUB'"
              class="flex flex-wrap items-baseline gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/80"
            >
              <span
                class="text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                {{
                  assetPnlLabel(assetLedgerDisplay.allAccountsAssetPnl)
                }}（含利息/返现）
              </span>
              <span
                class="whitespace-nowrap text-lg font-extrabold tabular-nums"
                :class="pnlClass(assetLedgerDisplay.allAccountsAssetPnl)"
              >
                {{
                  formatSignedMoney(
                    assetLedgerDisplay.allAccountsAssetPnl,
                    assetLedgerDisplay.currency,
                  )
                }}
              </span>
              <span
                class="whitespace-nowrap text-[11px] tabular-nums text-slate-400"
              >
                约
                {{
                  formatSignedMoney(
                    assetLedgerDisplay.allAccountsAssetPnlSecondary,
                    assetLedgerDisplay.secondaryCurrency,
                  )
                }}
              </span>
            </div>
          </div>
          <div class="mt-2 text-[11px] text-slate-400">
            公式：纯交易净盈亏 = 正股净盈亏 +
            衍生品净盈亏（已含分红并扣除交易费/税，不含融资利息、打新费、换汇与返现）；全账户资产净盈亏
            = 纯交易盈亏 + 利息 + 打新 + 换汇 + 货基 + 返现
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
            :type="showAssetLedger ? 'primary' : 'default'"
            @click="toggleDetailPanel('LEDGER')"
          >
            {{ showAssetLedger ? '收起资产总账' : '展开资产总账' }}
          </Button>
          <Button
            size="small"
            :type="showFeeDetail ? 'primary' : 'default'"
            @click="toggleDetailPanel('FEE')"
          >
            {{ showFeeDetail ? '收起手续费构成' : '查看手续费构成' }}
          </Button>
        </div>
      </div>

      <!-- 核心指标（自动隐藏 0 衍生品 / 0 分红项） -->
      <div
        class="relative mt-5 grid gap-3.5 [&>div]:[container-type:inline-size]"
        :class="heroCoreGridClass"
      >
        <div
          class="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/60"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            正股净盈亏
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums"
            :class="pnlClass(combinedPrimary.stockPnl)"
          >
            {{
              formatSignedMoney(
                combinedPrimary.stockPnl,
                combinedPrimary.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {{ overview.combinedUsd.stockOrderCount }} 笔正股成交
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            已含分红并扣正股费用
          </div>
        </div>

        <div
          v-if="hasAnyDerivatives"
          class="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/60"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            衍生品净盈亏
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums"
            :class="pnlClass(combinedPrimary.derivativePnl)"
          >
            {{
              formatSignedMoney(
                combinedPrimary.derivativePnl,
                combinedPrimary.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {{ overview.combinedUsd.derivativeOrderCount }} 笔期权 / 牛熊证成交
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            已扣费用及到期/爆证结算
          </div>
        </div>

        <div
          class="rounded-xl border border-amber-200/70 bg-amber-50/50 p-3.5 dark:border-amber-500/25 dark:bg-amber-500/10"
        >
          <div class="text-xs text-amber-700 dark:text-amber-300">
            累计总手续费（含税）
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums text-amber-600 dark:text-amber-400"
          >
            {{
              formatMoney(combinedPrimary.totalFee, combinedPrimary.currency)
            }}
          </div>
          <div
            class="mt-0.5 whitespace-nowrap text-xs tabular-nums text-amber-700/75 dark:text-amber-300/75"
          >
            约
            {{
              formatMoney(
                combinedPrimary.secondaryTotalFee,
                combinedPrimary.secondaryCurrency,
              )
            }}
          </div>
          <div
            class="mt-0.5 text-[11px] text-amber-700/60 dark:text-amber-300/60"
          >
            = 交易费 + 分红税 + 行动费（不含利息）
          </div>
        </div>

        <div
          v-if="hasAnyDividend"
          class="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/60"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            现金分红净额（扣税后）
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold tabular-nums text-sky-600 dark:text-sky-400"
          >
            {{
              formatSignedMoney(
                combinedPrimary.dividendNet,
                combinedPrimary.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            <span class="whitespace-nowrap tabular-nums">
              美股 {{ formatMoney(overview.us.dividendNet, 'USD') }}
            </span>
            ·
            <span class="whitespace-nowrap tabular-nums">
              港股 {{ formatMoney(overview.hk.dividendNet, 'HKD') }}
            </span>
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            = 现金分红总额 - 预扣红利税
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/60"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            标的胜率 / 交易规模
            <span
              class="ml-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
            >
              {{ activeScopeStats.label }}
            </span>
          </div>
          <div
            class="mt-1 text-[clamp(0.75rem,11cqi,1.25rem)] font-bold text-slate-900 dark:text-slate-100"
          >
            <span class="whitespace-nowrap tabular-nums">{{ winRate }}%</span>
            <span class="text-xs font-normal text-slate-400">
              ({{ winCount }}盈 / {{ lossCount }}亏)
            </span>
          </div>
          <div class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {{ activeScopeStats.underlyingCount }} 只标的 ·
            {{ activeScopeStats.orderCount }} 笔成交
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            = 盈利标的 ÷ (盈利 + 亏损标的)
          </div>
        </div>
      </div>
      <!-- 日内融子账户专属划转对照条 -->
      <div
        v-if="accountMode === 'SUB' && overview.subAccount"
        class="relative mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-100 bg-slate-50/80 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
      >
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <span class="text-slate-500 dark:text-slate-400">
              主账户划入本金：
            </span>
            <span
              class="whitespace-nowrap font-bold tabular-nums text-sky-600 dark:text-sky-400"
            >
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
            <span class="text-slate-500 dark:text-slate-400">
              已划回主账户：
            </span>
            <span
              class="whitespace-nowrap font-bold tabular-nums text-emerald-600 dark:text-emerald-400"
            >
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
            <span class="text-slate-500 dark:text-slate-400">
              主子划转净差：
            </span>
            <span
              class="whitespace-nowrap font-bold tabular-nums"
              :class="
                pnlClass(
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
            class="!px-0 !font-medium"
            @click="emit('openFunding')"
          >
            查看划转记录 →
          </Button>
        </div>
      </div>

      <!-- 出入金与充亏对照条（主账户 / 合并账户） -->
      <div
        v-else-if="overview.funding && overview.funding.totalCount > 0"
        class="relative mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-100 bg-slate-50/80 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
      >
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <span class="text-slate-500 dark:text-slate-400">累计入金：</span>
            <span
              class="whitespace-nowrap font-bold tabular-nums text-emerald-600 dark:text-emerald-400"
            >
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
            <span class="text-slate-500 dark:text-slate-400">累计出金：</span>
            <span
              class="whitespace-nowrap font-bold tabular-nums text-rose-600 dark:text-rose-400"
            >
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
            <span class="text-slate-500 dark:text-slate-400">
              主子账户净划转：
            </span>
            <span
              class="whitespace-nowrap font-bold tabular-nums text-sky-600 dark:text-sky-400"
            >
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
            <span class="text-slate-500 dark:text-slate-400">
              净投入本金{{
                overview.funding.combinedHkd.netTransfer !== 0
                  ? '(入-出+划转)'
                  : '(入-出)'
              }}：
            </span>
            <span
              class="whitespace-nowrap font-bold tabular-nums text-slate-900 dark:text-slate-100"
            >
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
            <span class="text-slate-500 dark:text-slate-400">
              融资融券利息：
            </span>
            <span
              class="whitespace-nowrap font-bold tabular-nums text-amber-600 dark:text-amber-400"
            >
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
            class="!px-0 !font-medium"
            @click="emit('openInterest')"
          >
            利息明细 →
          </Button>
          <Button
            size="small"
            type="link"
            class="!px-0 !font-medium"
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
        @click="emit('selectMarket', 'US')"
      >
        <div
          class="flex min-h-14 flex-wrap items-center justify-between gap-2 sm:flex-nowrap"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-sm font-bold text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              US
            </span>
            <div>
              <div
                class="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                美股市场
                <span class="ml-1 text-xs font-normal text-slate-400">
                  {{ usHasDerivative ? '正股 + 期权' : '正股' }}
                </span>
              </div>
              <div class="text-xs text-slate-500 dark:text-slate-400">
                {{ overview.us.underlyingCount }} 只标的 ·
                {{ overview.us.orderCount }} 笔成交<template
                  v-if="usHasDerivative"
                >
                  （正股 {{ overview.us.stockOrderCount }} / 期权
                  {{ overview.us.derivativeOrderCount }}）
                </template>
              </div>
            </div>
          </div>

          <div class="ml-auto shrink-0 text-right">
            <div class="text-xs text-slate-500 dark:text-slate-400">
              美股净盈亏
            </div>
            <div
              class="whitespace-nowrap text-lg font-bold tabular-nums xl:text-xl 2xl:text-2xl"
              :class="pnlClass(overview.us.totalPnl)"
            >
              {{ formatSignedMoney(overview.us.totalPnl, 'USD') }}
            </div>
          </div>
        </div>

        <div
          class="mt-4 grid gap-3 border-t border-slate-100 pt-3.5 text-sm dark:border-slate-800 [&>div]:[container-type:inline-size]"
          :class="usMetricGridClass"
        >
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              正股盈亏
            </div>
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums"
              :class="pnlClass(overview.us.stockPnl)"
            >
              {{ formatSignedMoney(overview.us.stockPnl, 'USD') }}
            </div>
          </div>
          <div v-if="usHasDerivative">
            <div class="text-xs text-slate-500 dark:text-slate-400">
              期权盈亏
            </div>
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums"
              :class="pnlClass(overview.us.derivativePnl)"
            >
              {{ formatSignedMoney(overview.us.derivativePnl, 'USD') }}
            </div>
          </div>
          <div v-if="usHasDividend">
            <div class="text-xs text-slate-500 dark:text-slate-400">
              分红净额
            </div>
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums text-sky-600 dark:text-sky-400"
            >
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
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums text-amber-600 dark:text-amber-400"
            >
              {{ formatMoney(overview.us.totalFee, 'USD') }}
            </div>
          </div>
        </div>
        <div class="mt-2.5 text-[11px] text-slate-400">
          {{
            usHasDerivative
              ? '公式：美股净盈亏 = 正股盈亏 + 期权盈亏（分红净额与累计费用已计入对应盈亏，无需重复加减）'
              : '说明：正股盈亏已含分红并扣除累计费用，无需重复加减'
          }}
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
        @click="emit('selectMarket', 'HK')"
      >
        <div
          class="flex min-h-14 flex-wrap items-center justify-between gap-2 sm:flex-nowrap"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-sm font-bold text-orange-600 dark:bg-orange-500/15 dark:text-orange-300"
            >
              HK
            </span>
            <div>
              <div
                class="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                港股市场
                <span class="ml-1 text-xs font-normal text-slate-400">
                  {{ hkHasDerivative ? '正股 + 牛熊证' : '正股' }}
                </span>
              </div>
              <div class="text-xs text-slate-500 dark:text-slate-400">
                {{ overview.hk.underlyingCount }} 只标的 ·
                {{ overview.hk.orderCount }} 笔成交<template
                  v-if="hkHasDerivative"
                >
                  （正股 {{ overview.hk.stockOrderCount }} / 牛熊证
                  {{ overview.hk.derivativeOrderCount }}）
                </template>
              </div>
            </div>
          </div>

          <div class="ml-auto shrink-0 text-right">
            <div class="text-xs text-slate-500 dark:text-slate-400">
              港股净盈亏
            </div>
            <div
              class="whitespace-nowrap text-lg font-bold tabular-nums xl:text-xl 2xl:text-2xl"
              :class="pnlClass(overview.hk.totalPnl)"
            >
              {{ formatSignedMoney(overview.hk.totalPnl, 'HKD') }}
            </div>
          </div>
        </div>

        <div
          class="mt-4 grid gap-3 border-t border-slate-100 pt-3.5 text-sm dark:border-slate-800 [&>div]:[container-type:inline-size]"
          :class="hkMetricGridClass"
        >
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              正股盈亏
            </div>
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums"
              :class="pnlClass(overview.hk.stockPnl)"
            >
              {{ formatSignedMoney(overview.hk.stockPnl, 'HKD') }}
            </div>
          </div>
          <div v-if="hkHasDerivative">
            <div class="text-xs text-slate-500 dark:text-slate-400">
              牛熊证盈亏
            </div>
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums"
              :class="pnlClass(overview.hk.derivativePnl)"
            >
              {{ formatSignedMoney(overview.hk.derivativePnl, 'HKD') }}
            </div>
          </div>
          <div v-if="hkHasDividend">
            <div class="text-xs text-slate-500 dark:text-slate-400">
              分红净额
            </div>
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums text-sky-600 dark:text-sky-400"
            >
              {{ formatSignedMoney(overview.hk.dividendNet, 'HKD') }}
            </div>
          </div>
          <div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              累计费用
            </div>
            <div
              class="mt-0.5 whitespace-nowrap text-[clamp(0.75rem,11.5cqi,0.875rem)] font-semibold tabular-nums text-amber-600 dark:text-amber-400"
            >
              {{ formatMoney(overview.hk.totalFee, 'HKD') }}
            </div>
          </div>
        </div>
        <div class="mt-2.5 text-[11px] text-slate-400">
          {{
            hkHasDerivative
              ? '公式：港股净盈亏 = 正股盈亏 + 牛熊证盈亏（分红净额与累计费用已计入对应盈亏，无需重复加减）'
              : '说明：正股盈亏已含分红并扣除累计费用，无需重复加减'
          }}
        </div>
      </div>
    </div>

    <!-- 全账户资产总账对账卡（含利息、打新费、换汇点差、货基收益、活动返现） -->
    <div
      v-if="
        showAssetLedger &&
        overview.assetLedger &&
        assetLedgerDisplay &&
        accountMode !== 'SUB'
      "
      class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
    >
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span
            class="text-base font-semibold text-slate-900 dark:text-slate-100"
          >
            全账户资产总账（含非交易损益，与银行净入金对平）
          </span>
          <span class="ml-2 text-xs text-slate-400">
            折合{{
              assetLedgerDisplay.currency === 'USD' ? '美元 USD' : '港币 HKD'
            }}（按 1 USD = {{ overview.usdToHkd }} HKD）
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-3 text-xs">
          <span class="text-slate-500 dark:text-slate-400">
            不含返现：
            <strong
              class="whitespace-nowrap tabular-nums"
              :class="pnlClass(assetLedgerDisplay.mainAssetExclPromo)"
            >
              {{
                formatSignedMoney(
                  assetLedgerDisplay.mainAssetExclPromo,
                  assetLedgerDisplay.currency,
                )
              }}
            </strong>
          </span>
          <span class="text-slate-500 dark:text-slate-400">
            主账户实账(含返现)：
            <strong
              class="whitespace-nowrap tabular-nums"
              :class="pnlClass(assetLedgerDisplay.mainAssetInclPromo)"
            >
              {{
                formatSignedMoney(
                  assetLedgerDisplay.mainAssetInclPromo,
                  assetLedgerDisplay.currency,
                )
              }}
            </strong>
          </span>
          <span
            class="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {{ assetLedgerDisplay.hasSubPnl ? '主+子' : ''
            }}{{ assetPnlLabel(assetLedgerDisplay.allAccountsAssetPnl) }}：
            <strong
              class="whitespace-nowrap tabular-nums"
              :class="pnlClass(assetLedgerDisplay.allAccountsAssetPnl)"
            >
              {{
                formatSignedMoney(
                  assetLedgerDisplay.allAccountsAssetPnl,
                  assetLedgerDisplay.currency,
                )
              }}
            </strong>
          </span>
        </div>
      </div>

      <div
        class="mb-3 rounded-lg bg-slate-50/80 px-3 py-1.5 text-[11px] text-slate-500 dark:bg-slate-800/50 dark:text-slate-400"
      >
        计算公式：全账户资产净盈亏 = 股票/衍生品交易盈亏 + 融资融券利息 +
        打新手续费 + 换汇点差 + 货基净收益 + 券商现金奖励
        <template v-if="assetLedgerDisplay.hasSubPnl">
          + 日内融子账户盈亏
          <span class="whitespace-nowrap tabular-nums">
            ({{
              formatSignedMoney(
                assetLedgerDisplay.subAccountPnl,
                assetLedgerDisplay.currency,
              )
            }})
          </span>
        </template>
        （期末持仓为 0 且现金为 0 时，严格等于 -净投入本金）
      </div>

      <div
        class="grid gap-3 [&>div]:[container-type:inline-size]"
        :class="ledgerGridClass"
      >
        <div
          v-for="item in assetLedgerDisplay.visibleItems"
          :key="item.key"
          class="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            {{ item.label }}
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1rem)] font-bold tabular-nums"
            :class="pnlClass(item.value)"
          >
            {{ formatSignedMoney(item.value, assetLedgerDisplay.currency) }}
          </div>
          <div class="mt-0.5 text-[11px] text-slate-400">
            {{ item.sub }}
            <template v-if="item.amounts">
              <span class="whitespace-nowrap tabular-nums">{{
                item.amounts[0]
              }}</span>
              +
              <span class="whitespace-nowrap tabular-nums">{{
                item.amounts[1]
              }}</span>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- 手续费构成分析展开区 -->
    <div
      v-if="showFeeDetail"
      class="grid grid-cols-1 gap-4 rounded-2xl border border-amber-200/70 bg-amber-50/40 p-5 lg:grid-cols-2 dark:border-amber-500/20 dark:bg-slate-900/90"
    >
      <div>
        <div class="mb-3 flex flex-wrap items-center justify-between gap-1">
          <div class="font-semibold text-slate-800 dark:text-slate-100">
            美股手续费构成（合计
            <span class="whitespace-nowrap tabular-nums">
              {{ formatMoney(overview.us.totalFee, 'USD') }}
            </span>
            ）
          </div>
          <Tag
            v-if="overview.us.shortInterest > 0"
            class="whitespace-nowrap tabular-nums"
            color="default"
          >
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
              <span
                class="whitespace-nowrap font-semibold tabular-nums text-amber-600 dark:text-amber-400"
              >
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
        <div class="mb-3 flex flex-wrap items-center justify-between gap-1">
          <div class="font-semibold text-slate-800 dark:text-slate-100">
            港股手续费构成（合计
            <span class="whitespace-nowrap tabular-nums">
              {{ formatMoney(overview.hk.totalFee, 'HKD') }}
            </span>
            ）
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
              <span
                class="whitespace-nowrap font-semibold tabular-nums text-amber-600 dark:text-amber-400"
              >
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
