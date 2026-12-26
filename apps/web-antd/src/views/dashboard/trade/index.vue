<script lang="ts" setup>
import type {
  AccountMode,
  BrokerFilter,
  BrokersStatusMap,
  FundingResponse,
  InterestResponse,
  MarketFilter,
  ReconcileResponse,
  TradeOrderItem,
  TradeOverviewResponse,
  UnderlyingDetailResponse,
  UnderlyingsResponse,
  UnderlyingSummary,
} from './types';

import { computed, onMounted, ref, watch } from 'vue';

import { Page } from '@vben/common-ui';

import {
  Button,
  message,
  Modal,
  Segmented,
  Spin,
  Table,
  Tabs,
  Tag,
} from 'ant-design-vue';

import { formatTime } from '#/utils/trade-format';

import {
  getBrokersStatus,
  getTradeFunding,
  getTradeInterest,
  getTradeOrders,
  getTradeOverview,
  getTradeUnderlyings,
  getUnderlyingDetail,
  reconcilePositions,
  syncHistory,
} from './api';
import {
  brokerName,
  contractKey,
  formatMoney,
  formatOptionSymbol,
  formatPrice,
  formatSignedMoney,
  formatSignedPercent,
  hasExitComparison,
  instrumentTagMeta,
  orderKey,
  pnlClass,
} from './config';
import FundingPanel from './FundingPanel.vue';
import InterestPanel from './InterestPanel.vue';
import OverviewPanel from './OverviewPanel.vue';
import TradeFilterBar from './TradeFilterBar.vue';
import UnderlyingDetailView from './UnderlyingDetailView.vue';
import UnderlyingPokerDeck from './UnderlyingPokerDeck.vue';

const { TabPane } = Tabs;

/* =======================
 * 筛选状态
 * ======================= */
const activeBroker = ref<BrokerFilter>('ALL');
const accountMode = ref<AccountMode>('COMBINED');
const brokersStatus = ref<BrokersStatusMap | null>(null);
const currentBrokerStatus = computed(() =>
  activeBroker.value === 'ALL'
    ? null
    : (brokersStatus.value?.[activeBroker.value] ?? null),
);
const effectiveAccountParam = computed<AccountMode>(() => {
  if (activeBroker.value === 'ALL') return 'COMBINED';
  return activeBroker.value === 'LONGPORT' ? accountMode.value : 'MAIN';
});
const activeMarket = ref<MarketFilter>('HK');
const selectedUnderlying = ref<string | undefined>(undefined);
const dateRange = ref<[string, string] | undefined>(undefined);
const usdToHkd = ref<number>(7.78);
const expandedUnderlyingKeys = ref<string[]>([]);

const mainTab = ref<'FUNDING' | 'INTEREST' | 'ORDERS' | 'UNDERLYINGS'>(
  'UNDERLYINGS',
);
const underlyingQuickFilter = ref<
  'ALL' | 'DERIVATIVE' | 'DIVIDEND' | 'LOSS' | 'WIN'
>('ALL');
const VIEW_MODE_KEY = 'trade_underlyings_view_mode';
const underlyingViewMode = ref<'POKER' | 'TABLE'>(
  typeof window !== 'undefined' &&
    window.localStorage.getItem(VIEW_MODE_KEY) === 'TABLE'
    ? 'TABLE'
    : 'POKER',
);
watch(underlyingViewMode, (mode) => {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(VIEW_MODE_KEY, mode);
  }
});

/* =======================
 * 数据状态
 * ======================= */
const loadingOverview = ref(false);
const loadingUnderlyings = ref(false);
const loadingDetail = ref(false);
const loadingOrders = ref(false);
const loadingFunding = ref(false);
const loadingInterest = ref(false);
const syncLoading = ref(false);
const reconcileLoading = ref(false);

const overview = ref<null | TradeOverviewResponse>(null);
const fundingData = ref<FundingResponse | null>(null);
const interestData = ref<InterestResponse | null>(null);
const emptyUnderlyings: UnderlyingsResponse = {
  items: [],
  lossCount: 0,
  total: 0,
  winCount: 0,
  winRate: 0,
};
const underlyingsData = ref<UnderlyingsResponse>(emptyUnderlyings);
const underlyingDetail = ref<null | UnderlyingDetailResponse>(null);
const reconcileResult = ref<null | ReconcileResponse>(null);
const reconcileModalOpen = ref(false);

/* 全部成交流水状态 */
const ordersList = ref<TradeOrderItem[]>([]);
const ordersTotal = ref(0);
const ordersPage = ref(1);
const ordersPageSize = ref(50);
const ordersInstrumentFilter = ref<'ALL' | 'CBBC' | 'OPTION' | 'STOCK'>('ALL');
const ordersSideFilter = ref<'ALL' | 'BUY' | 'SELL'>('ALL');

const startAtParam = computed(() => dateRange.value?.[0]);
const endAtParam = computed(() => dateRange.value?.[1]);

/* =======================
 * 下拉选项（支持代码 / 名称搜索）
 * ======================= */
const underlyingSelectOptions = computed(() =>
  underlyingsData.value.items.map((u) => ({
    label: `${u.underlyingSymbol} · ${u.displayName}`,
    value: u.underlyingSymbol,
  })),
);

/* =======================
 * 标的列表二次筛选
 * ======================= */
const displayedUnderlyings = computed(() => {
  const list = underlyingsData.value.items;
  switch (underlyingQuickFilter.value) {
    case 'DERIVATIVE': {
      return list.filter((u) => u.hasDerivatives);
    }
    case 'DIVIDEND': {
      return list.filter((u) => u.dividendGross > 0 || u.cashEventCount > 0);
    }
    case 'LOSS': {
      return list.filter((u) => u.totalPnl < 0);
    }
    case 'WIN': {
      return list.filter((u) => u.totalPnl > 0);
    }
    default: {
      return list;
    }
  }
});

/* =======================
 * 加载逻辑
 * ======================= */
async function loadBrokersStatus() {
  try {
    brokersStatus.value = await getBrokersStatus();
  } catch {
    // 忽略连接状态探测异常
  }
}

let overviewRequest = 0;

async function loadOverview() {
  const request = ++overviewRequest;
  loadingOverview.value = true;
  try {
    const res = await getTradeOverview({
      account: effectiveAccountParam.value,
      broker: activeBroker.value,
      endAt: endAtParam.value,
      startAt: startAtParam.value,
      usdToHkd: usdToHkd.value,
    });
    if (request === overviewRequest) overview.value = res;
  } finally {
    if (request === overviewRequest) loadingOverview.value = false;
  }
}

async function loadFunding() {
  loadingFunding.value = true;
  try {
    fundingData.value = await getTradeFunding({
      broker: activeBroker.value,
      endAt: endAtParam.value,
      startAt: startAtParam.value,
      usdToHkd: usdToHkd.value,
    });
  } finally {
    loadingFunding.value = false;
  }
}

async function loadInterest() {
  loadingInterest.value = true;
  try {
    interestData.value = await getTradeInterest({
      account: effectiveAccountParam.value,
      broker: activeBroker.value,
      endAt: endAtParam.value,
      startAt: startAtParam.value,
      usdToHkd: usdToHkd.value,
    });
  } finally {
    loadingInterest.value = false;
  }
}

// 标的列表和搜索选项共享当前市场的请求，切换筛选时只接收最后一次响应。
let underlyingsRequest = 0;

async function loadUnderlyings() {
  const request = ++underlyingsRequest;
  loadingUnderlyings.value = true;
  try {
    const res = await getTradeUnderlyings({
      account: effectiveAccountParam.value,
      broker: activeBroker.value,
      endAt: endAtParam.value,
      market: activeMarket.value,
      startAt: startAtParam.value,
    });
    if (request === underlyingsRequest) underlyingsData.value = res;
  } finally {
    if (request === underlyingsRequest) loadingUnderlyings.value = false;
  }
}

async function loadDetail(symbol: string) {
  loadingDetail.value = true;
  try {
    const detail = await getUnderlyingDetail({
      account: effectiveAccountParam.value,
      broker: activeBroker.value,
      endAt: endAtParam.value,
      startAt: startAtParam.value,
      underlyingSymbol: symbol,
    });
    if (selectedUnderlying.value === symbol) underlyingDetail.value = detail;
  } finally {
    loadingDetail.value = false;
  }
}

let ordersRequest = 0;

async function loadOrders() {
  const request = ++ordersRequest;
  loadingOrders.value = true;
  try {
    const res = await getTradeOrders({
      account: effectiveAccountParam.value,
      broker: activeBroker.value,
      endAt: endAtParam.value,
      instrumentType:
        ordersInstrumentFilter.value === 'ALL'
          ? undefined
          : ordersInstrumentFilter.value,
      market: activeMarket.value,
      page: ordersPage.value,
      pageSize: ordersPageSize.value,
      side:
        ordersSideFilter.value === 'ALL' ? undefined : ordersSideFilter.value,
      startAt: startAtParam.value,
    });
    if (request !== ordersRequest) return;
    ordersList.value = res.items;
    ordersTotal.value = res.total;
  } finally {
    if (request === ordersRequest) loadingOrders.value = false;
  }
}

async function refreshAll() {
  await Promise.all([loadOverview(), loadUnderlyings()]);
  if (selectedUnderlying.value) {
    await loadDetail(selectedUnderlying.value);
  } else
    switch (mainTab.value) {
      case 'FUNDING': {
        await loadFunding();

        break;
      }
      case 'INTEREST': {
        await loadInterest();

        break;
      }
      case 'ORDERS': {
        await loadOrders();

        break;
      }
      // No default
    }
}

/* =======================
 * 交互操作
 * ======================= */
function openUnderlying(symbol: string) {
  selectedUnderlying.value = symbol;
}

function backToOverview() {
  selectedUnderlying.value = undefined;
  underlyingDetail.value = null;
}

async function handleSync() {
  if (activeBroker.value === 'ALL') return;
  syncLoading.value = true;
  try {
    const account = effectiveAccountParam.value;
    const res = await syncHistory({
      account: account === 'COMBINED' ? 'ALL' : account,
      broker: activeBroker.value,
      market: activeMarket.value,
      mode: 'incremental',
    });
    message.success(
      `同步完成：订单新增 ${res.inserted}、更新 ${res.updated}、跳过 ${res.skipped}，现金事件 ${res.cashEventsSynced ?? 0} 条，出入金 ${res.fundingRecordsSynced ?? 0} 条`,
    );
    await Promise.all([refreshAll(), loadBrokersStatus()]);
  } finally {
    syncLoading.value = false;
  }
}

async function handleReconcile() {
  if (activeBroker.value === 'ALL') return;
  reconcileLoading.value = true;
  try {
    reconcileResult.value = await reconcilePositions({
      account:
        activeBroker.value === 'LONGPORT' && accountMode.value === 'SUB'
          ? 'SUB'
          : 'MAIN',
      broker: activeBroker.value,
    });
    reconcileModalOpen.value = true;
  } finally {
    reconcileLoading.value = false;
  }
}

/* =======================
 * 表格列定义
 * ======================= */
const underlyingColumns = [
  {
    dataIndex: 'underlyingSymbol',
    fixed: 'left' as const,
    key: 'underlyingSymbol',
    title: '标的 / 衍生品',
    width: 146,
  },
  {
    align: 'right' as const,
    dataIndex: 'orderCount',
    key: 'orderCount',
    sorter: (a: UnderlyingSummary, b: UnderlyingSummary) =>
      a.orderCount - b.orderCount,
    title: '笔数',
    width: 72,
  },
  {
    align: 'right' as const,
    dataIndex: 'stockPnl',
    key: 'stockPnl',
    sorter: (a: UnderlyingSummary, b: UnderlyingSummary) =>
      a.stockPnl - b.stockPnl,
    title: '正股盈亏',
    width: 113,
  },
  {
    align: 'right' as const,
    dataIndex: 'derivativePnl',
    key: 'derivativePnl',
    sorter: (a: UnderlyingSummary, b: UnderlyingSummary) =>
      a.derivativePnl - b.derivativePnl,
    title: '衍生品盈亏',
    width: 113,
  },
  {
    align: 'right' as const,
    dataIndex: 'dividendNet',
    key: 'dividendNet',
    sorter: (a: UnderlyingSummary, b: UnderlyingSummary) =>
      a.dividendNet - b.dividendNet,
    title: '分红净额',
    width: 84,
  },
  {
    align: 'right' as const,
    dataIndex: 'totalFee',
    key: 'totalFee',
    sorter: (a: UnderlyingSummary, b: UnderlyingSummary) =>
      a.totalFee - b.totalFee,
    title: '累计费用',
    width: 92,
  },
  {
    align: 'right' as const,
    dataIndex: 'totalPnl',
    key: 'totalPnl',
    sorter: (a: UnderlyingSummary, b: UnderlyingSummary) =>
      a.totalPnl - b.totalPnl,
    title: '合计净盈亏',
    width: 132,
  },
  {
    align: 'right' as const,
    dataIndex: 'postExitChangePct',
    key: 'currentPrice',
    sorter: (a: UnderlyingSummary, b: UnderlyingSummary) =>
      (a.postExitChangePct ?? -9999) - (b.postExitChangePct ?? -9999),
    title: '现价/清仓后',
    width: 102,
  },
  {
    align: 'center' as const,
    fixed: 'right' as const,
    key: 'action',
    title: '操作',
    width: 55,
  },
];

const allOrderColumns = computed(() => [
  { dataIndex: 'tradeTime', key: 'tradeTime', title: '成交时间', width: 98 },
  ...(activeBroker.value === 'ALL'
    ? [{ dataIndex: 'broker', key: 'broker', title: '券商', width: 86 }]
    : []),
  { dataIndex: 'market', key: 'market', title: '市场', width: 55 },
  {
    dataIndex: 'instrumentType',
    key: 'instrumentType',
    title: '品类',
    width: 71,
  },
  {
    dataIndex: 'underlyingSymbol',
    key: 'underlyingSymbol',
    title: '归属标的',
    width: 81,
  },
  { dataIndex: 'symbol', key: 'symbol', title: '交易合约 / 代码', width: 142 },
  { dataIndex: 'side', key: 'side', title: '方向', width: 60 },
  {
    align: 'right' as const,
    dataIndex: 'price',
    key: 'price',
    title: '成交价',
    width: 75,
  },
  {
    align: 'right' as const,
    dataIndex: 'quantity',
    key: 'quantity',
    title: '数量',
    width: 73,
  },
  {
    align: 'right' as const,
    dataIndex: 'amount',
    key: 'amount',
    title: '成交金额',
    width: 114,
  },
  {
    align: 'right' as const,
    dataIndex: 'feeTotal',
    key: 'feeTotal',
    title: '手续费',
    width: 85,
  },
]);

/* =======================
 * Watchers
 * ======================= */
const hasAnyDerivativeUnderlyings = computed(() =>
  underlyingsData.value.items.some((u) => u.hasDerivatives),
);
const hasAnyDividendUnderlyings = computed(() =>
  underlyingsData.value.items.some(
    (u) => u.dividendGross > 0 || u.dividendNet !== 0 || u.cashEventCount > 0,
  ),
);

const underlyingQuickFilterOptions = computed(() => {
  const opts: Array<{ label: string; value: string }> = [
    {
      label: `全部 (${underlyingsData.value.items.length})`,
      value: 'ALL',
    },
  ];
  if (hasAnyDerivativeUnderlyings.value) {
    opts.push({
      label: `含衍生品 (${underlyingsData.value.items.filter((u) => u.hasDerivatives).length})`,
      value: 'DERIVATIVE',
    });
  }
  if (hasAnyDividendUnderlyings.value) {
    opts.push({
      label: `有分红/行动 (${underlyingsData.value.items.filter((u) => u.dividendGross > 0 || u.cashEventCount > 0).length})`,
      value: 'DIVIDEND',
    });
  }
  opts.push(
    { label: `盈利 (${underlyingsData.value.winCount})`, value: 'WIN' },
    { label: `亏损 (${underlyingsData.value.lossCount})`, value: 'LOSS' },
  );
  return opts;
});

const visibleUnderlyingColumns = computed(() =>
  underlyingColumns.filter((col) => {
    if (col.key === 'derivativePnl' && !hasAnyDerivativeUnderlyings.value) {
      return false;
    }
    if (col.key === 'dividendNet' && !hasAnyDividendUnderlyings.value) {
      return false;
    }
    return true;
  }),
);

function resetListFilters() {
  // 请求返回前，搜索和列表不能继续展示上一市场或账户的标的。
  underlyingsData.value = emptyUnderlyings;
  ordersList.value = [];
  ordersTotal.value = 0;
  ordersPage.value = 1;
  expandedUnderlyingKeys.value = [];
  underlyingQuickFilter.value = 'ALL';
  backToOverview();
}

watch([activeBroker, effectiveAccountParam], ([broker], [previousBroker]) => {
  if (broker !== previousBroker) {
    // 离开长桥后有效账户由券商决定，重置子账户不会重复触发查询。
    accountMode.value = 'COMBINED';
    loadBrokersStatus();
  }
  resetListFilters();
  refreshAll();
});

watch(activeMarket, () => {
  resetListFilters();
  loadUnderlyings();
  if (mainTab.value === 'ORDERS') {
    loadOrders();
  }
});

function toggleExpandAllDerivatives() {
  const derivKeys = displayedUnderlyings.value
    .filter((u) => u.hasDerivatives)
    .map((u) => u.underlyingSymbol);
  expandedUnderlyingKeys.value =
    expandedUnderlyingKeys.value.length >= derivKeys.length &&
    derivKeys.length > 0
      ? []
      : derivKeys;
}

watch([dateRange, usdToHkd], () => {
  ordersPage.value = 1;
  refreshAll();
});

watch(selectedUnderlying, (sym) => {
  if (sym) {
    loadDetail(sym);
  } else {
    underlyingDetail.value = null;
  }
});

watch(mainTab, (tab) => {
  switch (tab) {
    case 'FUNDING': {
      loadFunding();

      break;
    }
    case 'INTEREST': {
      loadInterest();

      break;
    }
    case 'ORDERS': {
      loadOrders();

      break;
    }
    // No default
  }
});

watch([ordersInstrumentFilter, ordersSideFilter], () => {
  ordersPage.value = 1;
  loadOrders();
});

onMounted(async () => {
  await Promise.all([refreshAll(), loadBrokersStatus()]);
});
</script>

<template>
  <Page content-class="!p-4">
    <TradeFilterBar
      v-model:account="accountMode"
      v-model:broker="activeBroker"
      v-model:date-range="dateRange"
      v-model:market="activeMarket"
      v-model:underlying="selectedUnderlying"
      v-model:usd-to-hkd="usdToHkd"
      :loading-underlyings="loadingUnderlyings"
      :reconcile-loading="reconcileLoading"
      :sync-loading="syncLoading"
      :underlying-options="underlyingSelectOptions"
      @reconcile="handleReconcile"
      @sync="handleSync"
    />

    <!-- 模式 B：选中单只标的 → 深度复盘视图（正股 + 期权/牛熊证 + 分红/公司行动） -->
    <UnderlyingDetailView
      v-if="selectedUnderlying"
      :detail="underlyingDetail"
      :show-broker="activeBroker === 'ALL'"
      :loading="loadingDetail"
      @back="backToOverview"
    />

    <!-- 模式 A：全市场总览 + 标的盈亏分析榜单 + 全部成交流水 -->
    <template v-else>
      <!-- 老虎 / 华盛量化 OpenAPI 接入指引横幅（当尚无历史数据时展示） -->
      <div
        v-if="
          activeBroker !== 'ALL' &&
          activeBroker !== 'LONGPORT' &&
          (overview?.combinedUsd.orderCount ?? 0) === 0
        "
        class="mb-5 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-5 shadow-sm dark:border-indigo-500/30 dark:bg-slate-900/95"
      >
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-2">
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                {{
                  activeBroker === 'TIGER'
                    ? '老虎证券（Tiger OpenAPI REST SDK）独立账本'
                    : activeBroker === 'IBKR'
                      ? '盈透证券（IBKR Flex Web Service）独立账本'
                      : '华盛证券（本地 OpenAPI Gateway + Python 桥接服务）独立账本'
                }}
              </span>
              <Tag
                :color="
                  currentBrokerStatus?.connected
                    ? 'success'
                    : currentBrokerStatus?.configured
                      ? 'warning'
                      : 'default'
                "
              >
                {{
                  currentBrokerStatus?.connected
                    ? 'OpenAPI 已连通'
                    : currentBrokerStatus?.configured
                      ? '已配凭证 · 待连网关'
                      : '待配置 OpenAPI 凭证'
                }}
              </Tag>
            </div>

            <div class="text-xs text-slate-600 dark:text-slate-300">
              当前状态：{{
                currentBrokerStatus?.message || '正在检测券商 OpenAPI 状态…'
              }}（与长桥、其他券商账本完全物理隔离，互不混算）
            </div>

            <div
              v-if="activeBroker === 'TIGER'"
              class="rounded-xl border border-slate-200/80 bg-white p-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/80 dark:text-slate-300"
            >
              <div class="font-semibold text-slate-800 dark:text-slate-100">
                老虎量化 OpenAPI 接入步骤（支持直读配置文件或 .env）：
              </div>
              <div>
                1. 登录老虎开发者平台生成 RSA 密钥对，拿到
                <code>tiger_id</code> 与交易账号 <code>account</code>；
              </div>
              <div>
                2. 将下载的
                <code>tiger_openapi_config.properties</code> 放入
                <code>~/.tigeropen/</code> 目录，或在
                <code>apps/trade-backend/.env</code> 中填写
                <code>TIGER_ID</code> / <code>TIGER_ACCOUNT</code> /
                <code>TIGER_PRIVATE_KEY</code>；
              </div>
              <div>
                3.
                点击右上角「同步最新数据」即可自动拉取美港股正股、期权、牛熊证成交、佣金规费与资金流水。
              </div>
            </div>

            <div
              v-else-if="activeBroker === 'IBKR'"
              class="rounded-xl border border-slate-200/80 bg-white p-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/80 dark:text-slate-300"
            >
              <div class="font-semibold text-slate-800 dark:text-slate-100">
                盈透证券 (IBKR) Flex Web Service 同步指引：
              </div>
              <div>
                1. 已在左侧「券商授权配置」完成 Flex Token 与 Query ID
                加密配置后，点击右上角「同步最新数据」即可拉取最近 365
                天成交、分红、利息与换汇记录；
              </div>
              <div>
                2. 若过去 365 天内暂无股票/期权成交，可在 IBKR
                后台按年份手动导出历史 XML（或新建「上一自然年 Last Calendar
                Year」Flex Query ID
                并用逗号填在配置页），即可拉齐开户至今全部年份数据。
              </div>
            </div>

            <div
              v-else
              class="rounded-xl border border-slate-200/80 bg-white p-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/80 dark:text-slate-300"
            >
              <div class="font-semibold text-slate-800 dark:text-slate-100">
                华盛通量化 OpenAPI 接入步骤（本地 Gateway + Python
                桥接服务已内置）：
              </div>
              <div>
                1. 完成华盛量化 OpenAPI 权限开通、配置 RSA 公钥与 IP
                白名单，在本地执行
                <code>pip install HsOpenAPIDeviceBind</code>
                完成设备绑定并启动官方 <code>OpenAPI Gateway</code>（默认
                <code>127.0.0.1:11111</code>）；
              </div>
              <div>
                2. 在 <code>apps/trade-backend/.env</code> 配置
                <code>HSTONG_ACCOUNT</code>、<code>HSTONG_PASSWORD</code>（或
                <code>HSTONG_TOKEN</code>）及官方 Python SDK 目录
                <code>HSTONG_SDK_PATH</code>（桥接脚本位于
                <code>apps/trade-backend/scripts/hstong_bridge.py</code>）；
              </div>
              <div>
                3. 点击右上角「同步最新数据」即可由后端自动拉起 Python
                桥接器同步历史交割单、分项费用、资金流水及实时持仓对账。
              </div>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <Button size="small" @click="loadBrokersStatus">
              刷新连接状态
            </Button>
            <Button
              :loading="syncLoading"
              size="small"
              type="primary"
              @click="handleSync"
            >
              检测并同步订单
            </Button>
          </div>
        </div>
      </div>

      <Spin :spinning="loadingOverview">
        <OverviewPanel
          :account-mode="effectiveAccountParam"
          :active-broker="activeBroker"
          :active-market="activeMarket"
          :loss-count="underlyingsData.lossCount"
          :overview="overview"
          :win-count="underlyingsData.winCount"
          :win-rate="underlyingsData.winRate"
          @open-funding="mainTab = 'FUNDING'"
          @open-interest="mainTab = 'INTEREST'"
          @select-market="(m) => (activeMarket = m)"
        />
      </Spin>

      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
      >
        <Tabs v-model:active-key="mainTab">
          <TabPane
            key="UNDERLYINGS"
            :tab="
              hasAnyDerivativeUnderlyings
                ? '标的盈亏分析（正股 + 衍生品聚合）'
                : '标的盈亏分析（有效正股）'
            "
          >
            <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
              <Segmented
                v-model:value="underlyingQuickFilter"
                :options="underlyingQuickFilterOptions"
                size="small"
              />
              <div class="flex flex-wrap items-center gap-2">
                <Segmented
                  v-model:value="underlyingViewMode"
                  :options="[
                    { label: '🃏 扑克牌视图', value: 'POKER' },
                    { label: '📋 经典表格视图', value: 'TABLE' },
                  ]"
                  size="small"
                />
                <Button
                  v-if="
                    underlyingViewMode === 'TABLE' &&
                    hasAnyDerivativeUnderlyings
                  "
                  size="small"
                  @click="toggleExpandAllDerivatives"
                >
                  {{
                    expandedUnderlyingKeys.length > 0
                      ? '收起衍生品明细'
                      : '展开全部衍生品合约'
                  }}
                </Button>
                <span
                  v-if="underlyingViewMode === 'TABLE'"
                  class="text-xs text-slate-400"
                >
                  {{
                    hasAnyDerivativeUnderlyings
                      ? '点行首 + 展开合约，或点「复盘」进单标的详情'
                      : '点标的或「复盘」进单标的深度复盘'
                  }}
                </span>
              </div>
            </div>

            <UnderlyingPokerDeck
              v-if="underlyingViewMode === 'POKER'"
              :items="displayedUnderlyings"
              :loading="loadingUnderlyings"
              @open-detail="openUnderlying"
            />

            <Table
              v-else
              v-model:expanded-row-keys="expandedUnderlyingKeys"
              :columns="visibleUnderlyingColumns"
              :expand-column-width="32"
              :data-source="displayedUnderlyings"
              :loading="loadingUnderlyings"
              :pagination="{ pageSize: 25, showSizeChanger: true }"
              :row-expandable="
                (record: UnderlyingSummary) => record.hasDerivatives
              "
              :scroll="{ x: 'max-content' }"
              class="tabular-nums [&_.ant-table-cell]:!px-1.5 [&_.ant-table]:!text-[13px] [&_.ant-tag]:!mr-0"
              row-key="underlyingSymbol"
              size="middle"
            >
              <template #expandedRowRender="{ record }">
                <div class="rounded-xl bg-slate-50/90 p-3 dark:bg-slate-800/70">
                  <div
                    class="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-300"
                  >
                    {{ record.underlyingSymbol }} 衍生品与正股合约明细（共
                    {{ record.contracts.length }} 个）
                  </div>
                  <div
                    class="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3"
                  >
                    <div
                      v-for="c in record.contracts"
                      :key="contractKey(c)"
                      class="flex items-center justify-between rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900/90"
                    >
                      <div class="min-w-0 pr-2">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <Tag
                            v-if="activeBroker === 'ALL'"
                            class="!m-0 !text-[11px]"
                            color="geekblue"
                          >
                            {{ brokerName(c.broker) }}
                          </Tag>
                          <Tag
                            :color="instrumentTagMeta(c.instrumentType).color"
                            class="!m-0 !text-[11px]"
                          >
                            {{ instrumentTagMeta(c.instrumentType).label }}
                          </Tag>
                          <span
                            class="truncate font-semibold text-slate-800 dark:text-slate-100"
                          >
                            {{
                              c.instrumentType === 'OPTION'
                                ? formatOptionSymbol(c.symbol)
                                : c.symbol
                            }}
                          </span>
                          <Tag
                            v-if="c.accountType === 'SUB'"
                            class="!m-0 !text-[10px]"
                            color="purple"
                          >
                            日内融
                          </Tag>
                        </div>
                        <div class="mt-0.5 text-[11px] text-slate-400">
                          {{ c.orderCount }}笔 · 买
                          {{ formatMoney(c.buyAmount, c.currency) }} / 卖
                          {{ formatMoney(c.sellAmount, c.currency) }} · 费
                          {{ formatMoney(c.totalFee, c.currency) }}
                        </div>
                      </div>
                      <div
                        class="shrink-0 font-bold"
                        :class="pnlClass(c.totalPnl)"
                      >
                        {{ formatSignedMoney(c.totalPnl, c.currency) }}
                      </div>
                    </div>
                  </div>
                </div>
              </template>
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'underlyingSymbol'">
                  <div class="max-w-32">
                    <div
                      class="flex cursor-pointer flex-wrap items-center gap-1 font-semibold text-slate-900 hover:text-indigo-600 dark:text-slate-100 dark:hover:text-indigo-400"
                      @click="openUnderlying(record.underlyingSymbol)"
                    >
                      <span>{{ record.underlyingSymbol }}</span>
                      <Tag
                        v-if="record.hasDerivatives"
                        class="!m-0 !text-[11px]"
                        :color="
                          record.derivativeType === 'CBBC' ? 'orange' : 'purple'
                        "
                      >
                        {{
                          record.derivativeType === 'CBBC'
                            ? `牛熊证×${record.derivativeContractCount}`
                            : `期权×${record.derivativeContractCount}`
                        }}
                      </Tag>
                      <Tag
                        v-if="record.dividendGross > 0"
                        class="!m-0 !text-[11px]"
                        color="green"
                      >
                        分红
                      </Tag>
                    </div>
                    <div
                      class="mt-0.5 text-xs text-slate-500 dark:text-slate-400"
                    >
                      {{ record.market }} · {{ record.displayName }}
                    </div>
                  </div>
                </template>

                <template v-else-if="column.key === 'orderCount'">
                  <span class="font-medium text-slate-700 dark:text-slate-200">
                    {{ record.orderCount }}
                  </span>
                  <div
                    v-if="record.derivativeOrderCount > 0"
                    class="whitespace-nowrap text-[11px] text-slate-400"
                  >
                    正{{ record.stockOrderCount }}/衍{{
                      record.derivativeOrderCount
                    }}
                  </div>
                </template>

                <template v-else-if="column.key === 'stockPnl'">
                  <span
                    v-if="record.hasStock || record.stockPnl !== 0"
                    class="whitespace-nowrap font-medium"
                    :class="pnlClass(record.stockPnl)"
                  >
                    {{ formatSignedMoney(record.stockPnl, record.currency) }}
                  </span>
                  <span v-else class="text-slate-300">-</span>
                </template>

                <template v-else-if="column.key === 'derivativePnl'">
                  <span
                    v-if="record.hasDerivatives"
                    class="whitespace-nowrap font-medium"
                    :class="pnlClass(record.derivativePnl)"
                  >
                    {{
                      formatSignedMoney(record.derivativePnl, record.currency)
                    }}
                  </span>
                  <span v-else class="text-slate-300">-</span>
                </template>

                <template v-else-if="column.key === 'dividendNet'">
                  <span
                    v-if="record.dividendNet !== 0"
                    class="whitespace-nowrap font-medium text-sky-600"
                  >
                    {{ formatSignedMoney(record.dividendNet, record.currency) }}
                  </span>
                  <span v-else class="text-slate-300">-</span>
                </template>

                <template v-else-if="column.key === 'totalFee'">
                  <span class="whitespace-nowrap text-amber-600">
                    {{ formatMoney(record.totalFee, record.currency) }}
                  </span>
                </template>

                <template v-else-if="column.key === 'totalPnl'">
                  <span
                    class="whitespace-nowrap text-sm font-bold"
                    :class="pnlClass(record.totalPnl)"
                  >
                    {{ formatSignedMoney(record.totalPnl, record.currency) }}
                  </span>
                </template>

                <template v-else-if="column.key === 'currentPrice'">
                  <div v-if="record.currentPrice > 0" class="leading-tight">
                    <div
                      class="font-semibold text-slate-800 dark:text-slate-100"
                    >
                      {{ formatPrice(record.currentPrice) }}
                    </div>
                    <div
                      v-if="hasExitComparison(record as UnderlyingSummary)"
                      class="mt-0.5 flex flex-wrap items-center justify-end gap-x-1 whitespace-nowrap text-[11px]"
                    >
                      <span class="text-slate-400">
                        卖{{ formatPrice(record.lastExitPrice) }}
                      </span>
                      <span
                        class="font-semibold"
                        :class="
                          record.postExitChangePct >= 0
                            ? 'text-rose-500 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        "
                      >
                        {{ formatSignedPercent(record.postExitChangePct) }}
                      </span>
                    </div>
                  </div>
                  <span v-else class="text-slate-300 dark:text-slate-600">
                    -
                  </span>
                </template>

                <template v-else-if="column.key === 'action'">
                  <Button
                    size="small"
                    type="link"
                    @click.stop="openUnderlying(record.underlyingSymbol)"
                  >
                    复盘
                  </Button>
                </template>
              </template>
            </Table>
          </TabPane>

          <TabPane key="ORDERS" tab="全部成交流水">
            <div class="mb-4 flex flex-wrap items-center gap-3">
              <Segmented
                v-model:value="ordersInstrumentFilter"
                :options="[
                  { label: '全部品类', value: 'ALL' },
                  { label: '正股', value: 'STOCK' },
                  { label: '期权', value: 'OPTION' },
                  { label: '牛熊证', value: 'CBBC' },
                ]"
                size="small"
              />
              <Segmented
                v-model:value="ordersSideFilter"
                :options="[
                  { label: '全部方向', value: 'ALL' },
                  { label: '买入', value: 'BUY' },
                  { label: '卖出', value: 'SELL' },
                ]"
                size="small"
              />
            </div>

            <Table
              :columns="allOrderColumns"
              :data-source="ordersList"
              :loading="loadingOrders"
              :pagination="{
                current: ordersPage,
                onChange: (p: number, ps: number) => {
                  ordersPage = p;
                  ordersPageSize = ps;
                  loadOrders();
                },
                pageSize: ordersPageSize,
                showSizeChanger: true,
                total: ordersTotal,
              }"
              :scroll="{ x: 'max-content' }"
              class="tabular-nums [&_.ant-table-cell]:!px-1.5 [&_.ant-table]:!text-[13px] [&_.ant-tag]:!mr-0"
              :row-key="orderKey"
              size="small"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'tradeTime'">
                  <span
                    class="inline-block max-w-20 text-xs text-slate-600 dark:text-slate-300"
                  >
                    {{ formatTime(record.tradeTime) }}
                  </span>
                </template>
                <template v-else-if="column.key === 'broker'">
                  <Tag color="geekblue">{{ brokerName(record.broker) }}</Tag>
                </template>
                <template v-else-if="column.key === 'market'">
                  <Tag :color="record.market === 'US' ? 'geekblue' : 'orange'">
                    {{ record.market }}
                  </Tag>
                </template>
                <template v-else-if="column.key === 'instrumentType'">
                  <Tag :color="instrumentTagMeta(record.instrumentType).color">
                    {{ instrumentTagMeta(record.instrumentType).label }}
                  </Tag>
                </template>
                <template v-else-if="column.key === 'underlyingSymbol'">
                  <Button
                    class="!px-0"
                    size="small"
                    type="link"
                    @click="openUnderlying(record.underlyingSymbol)"
                  >
                    {{ record.underlyingSymbol }}
                  </Button>
                </template>
                <template v-else-if="column.key === 'symbol'">
                  <div
                    class="flex max-w-36 flex-wrap items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100"
                  >
                    <span>
                      {{
                        record.instrumentType === 'OPTION'
                          ? formatOptionSymbol(record.symbol)
                          : record.symbol
                      }}
                    </span>
                    <Tag
                      v-if="record.accountType === 'SUB'"
                      class="!m-0 !text-[11px]"
                      color="purple"
                    >
                      日内融
                    </Tag>
                  </div>
                  <div
                    v-if="record.instrumentType !== 'OPTION'"
                    class="max-w-36 text-xs text-slate-400"
                  >
                    {{ record.stockName }}
                  </div>
                </template>
                <template v-else-if="column.key === 'side'">
                  <Tag :color="record.side === 'BUY' ? 'red' : 'green'">
                    {{ record.side === 'BUY' ? '买入' : '卖出' }}
                  </Tag>
                </template>
                <template v-else-if="column.key === 'price'">
                  {{ formatPrice(record.price) }}
                </template>
                <template v-else-if="column.key === 'quantity'">
                  {{ Math.abs(Number(record.quantity)) }}
                </template>
                <template v-else-if="column.key === 'amount'">
                  <span class="whitespace-nowrap font-medium">
                    {{ formatMoney(record.amount, record.currency) }}
                  </span>
                </template>
                <template v-else-if="column.key === 'feeTotal'">
                  <span class="whitespace-nowrap text-amber-600">
                    {{ formatMoney(record.feeTotal, record.currency) }}
                  </span>
                </template>
              </template>
            </Table>
          </TabPane>
          <TabPane key="FUNDING" tab="出入金流水（充亏复盘）">
            <FundingPanel
              :funding="fundingData"
              :loading="loadingFunding"
              :overview="overview"
            />
          </TabPane>

          <TabPane key="INTEREST" tab="融资融券利息">
            <InterestPanel
              :interest="interestData"
              :loading="loadingInterest"
            />
          </TabPane>
        </Tabs>
      </div>
    </template>

    <!-- 持仓对账结果弹窗 -->
    <Modal
      v-model:open="reconcileModalOpen"
      :footer="null"
      :mask-style="{ backgroundColor: 'rgba(15, 23, 42, 0.55)' }"
      title="券商真实持仓对账结果"
      wrap-class-name="trade-reconcile-modal"
    >
      <div v-if="reconcileResult" class="space-y-3 py-2">
        <div
          class="rounded-xl p-4"
          :class="
            reconcileResult.matched
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
              : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
          "
        >
          <div class="text-base font-bold">
            {{
              reconcileResult.matched
                ? '100% 完全一致（无持仓差异）'
                : `发现 ${reconcileResult.diffCount} 项持仓差异`
            }}
          </div>
          <div class="mt-1 text-xs">
            券商真实持仓：{{ reconcileResult.brokerPositionCount }} 只 ·
            本地核算持仓：{{ reconcileResult.dbOpenHoldingCount }} 只
          </div>
        </div>

        <div
          v-for="diff in reconcileResult.diffs"
          :key="diff.symbol"
          class="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700"
        >
          <div>
            <div class="font-semibold">{{ diff.symbol }}</div>
            <div class="text-xs text-slate-400">{{ diff.stockName }}</div>
          </div>
          <div class="text-right text-xs">
            <div>券商：{{ diff.brokerQty }} / 本地：{{ diff.dbQty }}</div>
            <div class="font-semibold text-rose-600 dark:text-rose-400">
              差异：{{ diff.diffQty }}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  </Page>
</template>

<style>
.trade-reconcile-modal .ant-modal-content {
  background-color: #ffffff !important;
  opacity: 1 !important;
}

.dark .trade-reconcile-modal .ant-modal-content {
  background-color: #141925 !important;
  border: 1px solid rgba(148, 163, 184, 0.2);
}
</style>
