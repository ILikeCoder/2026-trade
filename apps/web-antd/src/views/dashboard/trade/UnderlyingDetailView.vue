<script setup lang="ts">
import type { UnderlyingDetailResponse } from './types';

import { computed, ref } from 'vue';

import { Button, Segmented, Spin, Table, Tag } from 'ant-design-vue';

import { formatTime } from '#/utils/trade-format';

import {
  brokerName,
  cashEventMeta,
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
import HindsightReviewCard from './HindsightReviewCard.vue';

const props = defineProps<{
  detail: null | UnderlyingDetailResponse;
  loading?: boolean;
  showBroker: boolean;
}>();

const emit = defineEmits<{
  (e: 'back'): void;
}>();

const orderTypeFilter = ref<'ALL' | 'DERIVATIVE' | 'STOCK'>('ALL');

const totalMarketValue = computed(() => {
  const list = props.detail?.contracts ?? [];
  return list.reduce((s, c) => s + Number(c.marketValue || 0), 0);
});

const totalExtraInflow = computed(() => {
  const list = props.detail?.contracts ?? [];
  const corp = list.reduce((s, c) => s + Number(c.corpActionProceeds || 0), 0);
  const div = props.detail?.summary.dividendGross ?? 0;
  return Number((corp + div).toFixed(2));
});

const totalInflowAmount = computed(() => {
  const sell = props.detail?.summary.sellAmount ?? 0;
  return Number((sell + totalExtraInflow.value).toFixed(2));
});

const filteredOrders = computed(() => {
  const list = props.detail?.orders ?? [];
  if (orderTypeFilter.value === 'STOCK') {
    return list.filter((o) => o.instrumentType === 'STOCK');
  }
  if (orderTypeFilter.value === 'DERIVATIVE') {
    return list.filter((o) => o.instrumentType !== 'STOCK');
  }
  return list;
});

const contractColumns = [
  { dataIndex: 'symbol', key: 'symbol', title: '合约 / 标的', width: 163 },
  {
    dataIndex: 'instrumentType',
    key: 'instrumentType',
    title: '品类',
    width: 72,
  },
  {
    align: 'right' as const,
    dataIndex: 'orderCount',
    key: 'orderCount',
    title: '笔数',
    width: 51,
  },
  {
    align: 'right' as const,
    dataIndex: 'buyAmount',
    key: 'buyAmount',
    title: '累计买入',
    width: 110,
  },
  {
    align: 'right' as const,
    dataIndex: 'sellAmount',
    key: 'sellAmount',
    title: '累计卖出',
    width: 110,
  },
  {
    align: 'right' as const,
    dataIndex: 'corpActionProceeds',
    key: 'corpActionProceeds',
    title: '爆证/合股回收',
    width: 101,
  },
  {
    align: 'right' as const,
    dataIndex: 'dividendNet',
    key: 'dividendNet',
    title: '净分红',
    width: 82,
  },
  {
    align: 'right' as const,
    dataIndex: 'totalFee',
    key: 'totalFee',
    title: '手续费(含税)',
    width: 90,
  },
  {
    align: 'right' as const,
    dataIndex: 'holdingQty',
    key: 'holdingQty',
    title: '当前持仓',
    width: 68,
  },
  {
    align: 'right' as const,
    dataIndex: 'totalPnl',
    key: 'totalPnl',
    title: '净盈亏',
    width: 120,
  },
];

const orderColumns = [
  { dataIndex: 'tradeTime', key: 'tradeTime', title: '成交时间', width: 154 },
  {
    dataIndex: 'instrumentType',
    key: 'instrumentType',
    title: '类型',
    width: 75,
  },
  { dataIndex: 'symbol', key: 'symbol', title: '合约 / 代码', width: 190 },
  { dataIndex: 'side', key: 'side', title: '方向', width: 63 },
  {
    align: 'right' as const,
    dataIndex: 'price',
    key: 'price',
    title: '成交价',
    width: 86,
  },
  {
    align: 'right' as const,
    dataIndex: 'quantity',
    key: 'quantity',
    title: '数量/张数',
    width: 82,
  },
  {
    align: 'right' as const,
    dataIndex: 'amount',
    key: 'amount',
    title: '成交金额',
    width: 120,
  },
  {
    align: 'right' as const,
    dataIndex: 'feeTotal',
    key: 'feeTotal',
    title: '手续费',
    width: 88,
  },
  { dataIndex: 'orderType', key: 'orderType', title: '订单类型', width: 105 },
];
</script>

<template>
  <Spin :spinning="!!loading">
    <div v-if="detail" class="space-y-5">
      <!-- 顶部返回 + 标的头 -->
      <div
        class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
      >
        <div class="flex min-w-0 flex-1 items-center gap-4">
          <Button class="shrink-0" @click="emit('back')">← 返回总览</Button>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="text-2xl font-bold text-slate-900 dark:text-slate-100"
              >
                {{ detail.summary.underlyingSymbol }}
              </span>
              <span class="text-base text-slate-500 dark:text-slate-400">
                {{ detail.summary.displayName }}
              </span>
              <Tag
                :color="detail.summary.market === 'US' ? 'geekblue' : 'orange'"
              >
                {{ detail.summary.market === 'US' ? '美股' : '港股' }}
              </Tag>
              <Tag v-if="detail.summary.hasDerivatives" color="purple">
                含 {{ detail.summary.derivativeContractCount }} 个{{
                  detail.summary.derivativeType === 'CBBC' ? '牛熊证' : '期权'
                }}合约
              </Tag>
              <Tag
                v-if="
                  detail.summary.holdingQty === 0 &&
                  detail.summary.derivativeOpenCount === 0
                "
                color="default"
              >
                已清仓
              </Tag>
              <Tag v-else color="processing"> 持仓中 </Tag>
            </div>
            <div
              class="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400"
            >
              <span v-if="detail.summary.currentPrice > 0">
                当前现价：
                <strong class="text-slate-800 dark:text-slate-200">
                  {{ formatPrice(detail.summary.currentPrice) }}
                  {{ detail.summary.currency }}
                </strong>
              </span>
              <template v-if="hasExitComparison(detail.summary)">
                <span>
                  末次卖出价：
                  <strong class="text-slate-700 dark:text-slate-300">
                    {{ formatPrice(detail.summary.lastExitPrice) }}
                  </strong>
                </span>
                <Tag
                  :color="
                    detail.summary.postExitChangePct >= 0 ? 'volcano' : 'green'
                  "
                  class="!m-0"
                >
                  清仓后
                  {{ formatSignedPercent(detail.summary.postExitChangePct) }}
                </Tag>
              </template>
            </div>
          </div>
        </div>

        <div class="ml-auto shrink-0 text-right">
          <div class="text-xs text-slate-500 dark:text-slate-400">
            标的合计净盈亏
          </div>
          <div
            class="whitespace-nowrap text-3xl font-bold tabular-nums"
            :class="pnlClass(detail.summary.totalPnl)"
          >
            {{
              formatSignedMoney(
                detail.summary.totalPnl,
                detail.summary.currency,
              )
            }}
          </div>
        </div>
      </div>

      <!-- 5 宫格核心指标（持仓市值 / 累计入账 / 累计出账 / 费用合计 / 盈亏总计） -->
      <div
        class="grid grid-cols-2 gap-4 tabular-nums sm:grid-cols-3 xl:grid-cols-5 [&>div]:[container-type:inline-size]"
      >
        <div
          class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">持仓市值</div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold text-slate-900 dark:text-slate-100"
          >
            {{ formatMoney(totalMarketValue, detail.summary.currency) }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            <template
              v-if="
                detail.summary.holdingQty === 0 &&
                detail.summary.derivativeOpenCount === 0
              "
            >
              当前已清仓
            </template>
            <template v-else>
              正股持仓 {{ detail.summary.holdingQty }} 股
              <span v-if="detail.summary.currentPrice > 0">
                × {{ formatPrice(detail.summary.currentPrice) }}
              </span>
              <span v-if="detail.summary.derivativeOpenCount > 0">
                · 衍生品 {{ detail.summary.derivativeOpenCount }} 合约
              </span>
            </template>
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            累计入账金额（卖出）
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold text-rose-600 dark:text-rose-400"
          >
            {{ formatMoney(totalInflowAmount, detail.summary.currency) }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            <template v-if="totalExtraInflow > 0">
              卖出
              {{
                formatMoney(detail.summary.sellAmount, detail.summary.currency)
              }}
              <span class="text-sky-600 dark:text-sky-400">
                + 分红/回收
                {{ formatMoney(totalExtraInflow, detail.summary.currency) }}
              </span>
            </template>
            <template v-else>全部来自卖出回款</template>
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">
            累计出账金额（买入）
          </div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold text-emerald-600 dark:text-emerald-400"
          >
            {{ formatMoney(detail.summary.buyAmount, detail.summary.currency) }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            共 {{ detail.summary.orderCount }} 笔成交（正股
            {{ detail.summary.stockOrderCount }} / 衍生品
            {{ detail.summary.derivativeOrderCount }}）
          </div>
        </div>

        <div
          class="rounded-xl border border-amber-200 bg-amber-50/40 p-4 shadow-sm dark:border-amber-500/25 dark:bg-amber-500/10"
        >
          <div class="text-xs text-amber-700 dark:text-amber-300">费用合计</div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold text-amber-600 dark:text-amber-400"
          >
            {{ formatMoney(detail.summary.totalFee, detail.summary.currency) }}
          </div>
          <div class="mt-0.5 text-xs text-amber-700/70 dark:text-amber-300/70">
            交易费
            {{ formatMoney(detail.summary.tradeFee, detail.summary.currency) }}
            <span
              v-if="
                detail.summary.dividendFee + detail.summary.corpActionFee > 0
              "
            >
              + 税/行动费
              {{
                formatMoney(
                  detail.summary.dividendFee + detail.summary.corpActionFee,
                  detail.summary.currency,
                )
              }}
            </span>
          </div>
        </div>

        <div
          class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
        >
          <div class="text-xs text-slate-500 dark:text-slate-400">盈亏总计</div>
          <div
            class="mt-1 whitespace-nowrap text-[clamp(0.75rem,11cqi,1.25rem)] font-bold"
            :class="pnlClass(detail.summary.totalPnl)"
          >
            {{
              formatSignedMoney(
                detail.summary.totalPnl,
                detail.summary.currency,
              )
            }}
          </div>
          <div class="mt-0.5 text-xs text-slate-400">
            正股
            <span
              class="whitespace-nowrap"
              :class="pnlClass(detail.summary.stockPnl)"
            >
              {{
                formatSignedMoney(
                  detail.summary.stockPnl,
                  detail.summary.currency,
                )
              }}
            </span>
            <template v-if="detail.summary.hasDerivatives">
              · {{ detail.summary.market === 'HK' ? '牛熊证' : '期权' }}
              <span
                class="whitespace-nowrap"
                :class="pnlClass(detail.summary.derivativePnl)"
              >
                {{
                  formatSignedMoney(
                    detail.summary.derivativePnl,
                    detail.summary.currency,
                  )
                }}
              </span>
            </template>
          </div>
        </div>
      </div>

      <!-- 单标的盈亏核对公式条 -->
      <div
        class="rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400"
      >
        核对公式：盈亏总计 =
        {{
          detail.summary.holdingQty < 0
            ? '累计入账(卖出+分红/回收) - 累计出账(买入) - 持仓市值(空头负债) - 费用合计'
            : '持仓市值 + 累计入账(卖出+分红/回收) - 累计出账(买入) - 费用合计'
        }}（不含账户级融资/融券利息）
      </div>

      <!-- 费用构成标签条 -->
      <div
        v-if="detail.feeBreakdown.length > 0"
        class="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900/90"
      >
        <span class="font-semibold text-slate-600 dark:text-slate-300">
          费用构成：
        </span>
        <Tag
          v-for="fee in detail.feeBreakdown"
          :key="fee.feeCode"
          color="orange"
          class="!m-0"
        >
          {{ fee.feeName }}: {{ formatMoney(fee.amount, fee.currency) }} ({{
            fee.count
          }}笔)
        </Tag>
        <Tag
          v-if="detail.summary.shortInterest > 0"
          color="default"
          class="!m-0"
        >
          做空融券利息(参考):
          {{
            formatMoney(detail.summary.shortInterest, detail.summary.currency)
          }}
        </Tag>
      </div>

      <!-- 事后诸葛亮：当时买卖复盘与下次操作建议 -->
      <HindsightReviewCard
        v-if="detail.hindsightReview"
        :currency="detail.summary.currency"
        :review="detail.hindsightReview"
        :show-broker="showBroker"
      />

      <!-- 合约拆解表（正股 + 期权/牛熊证逐合约核对） -->
      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
      >
        <div class="mb-3 flex items-center justify-between">
          <div
            class="text-base font-semibold text-slate-900 dark:text-slate-100"
          >
            正股与衍生品合约拆解（共 {{ detail.contracts.length }} 个合约）
          </div>
          <span class="text-xs text-slate-400">
            爆证残值与合股退还已计入对应合约已实现盈亏
          </span>
        </div>
        <Table
          :columns="contractColumns"
          :data-source="detail.contracts"
          :pagination="false"
          :row-key="contractKey"
          :scroll="{ x: 'max-content', y: 480 }"
          class="tabular-nums [&_.ant-table-cell]:!px-1.5 [&_.ant-table]:!text-[13px] [&_.ant-tag]:!mr-0"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'symbol'">
              <div
                class="flex flex-wrap items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100"
              >
                <Tag v-if="showBroker" class="!m-0" color="geekblue">
                  {{ brokerName(record.broker) }}
                </Tag>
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
              <div class="text-xs text-slate-400">{{ record.stockName }}</div>
            </template>
            <template v-else-if="column.key === 'instrumentType'">
              <Tag :color="instrumentTagMeta(record.instrumentType).color">
                {{ instrumentTagMeta(record.instrumentType).label }}
              </Tag>
            </template>
            <template v-else-if="column.key === 'buyAmount'">
              {{ formatMoney(record.buyAmount, record.currency) }}
            </template>
            <template v-else-if="column.key === 'sellAmount'">
              {{ formatMoney(record.sellAmount, record.currency) }}
            </template>
            <template v-else-if="column.key === 'corpActionProceeds'">
              <span
                v-if="record.corpActionProceeds !== 0"
                class="font-medium text-sky-600"
              >
                {{
                  formatSignedMoney(record.corpActionProceeds, record.currency)
                }}
              </span>
              <span v-else class="text-slate-300">-</span>
            </template>
            <template v-else-if="column.key === 'dividendNet'">
              <span
                v-if="record.dividendNet !== 0"
                class="font-medium text-sky-600"
              >
                {{ formatSignedMoney(record.dividendNet, record.currency) }}
              </span>
              <span v-else class="text-slate-300">-</span>
            </template>
            <template v-else-if="column.key === 'totalFee'">
              <span class="text-amber-600">
                {{ formatMoney(record.totalFee, record.currency) }}
              </span>
            </template>
            <template v-else-if="column.key === 'holdingQty'">
              <span
                :class="
                  record.holdingQty === 0
                    ? 'text-slate-400'
                    : 'font-semibold text-indigo-600'
                "
              >
                {{ record.holdingQty }}
              </span>
            </template>
            <template v-else-if="column.key === 'totalPnl'">
              <span class="font-bold" :class="pnlClass(record.totalPnl)">
                {{ formatSignedMoney(record.totalPnl, record.currency) }}
              </span>
            </template>
          </template>
        </Table>
      </div>

      <!-- 分红 / 爆证 / 合股等公司行动流水 -->
      <div
        v-if="detail.cashEvents.length > 0"
        class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
      >
        <div
          class="mb-3 text-base font-semibold text-slate-900 dark:text-slate-100"
        >
          分红 / 爆证结算 / 公司行动流水（{{ detail.cashEvents.length }} 条）
        </div>
        <div class="space-y-2">
          <div
            v-for="ev in detail.cashEvents"
            :key="ev.eventKey"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-4 py-2.5 text-sm dark:border-slate-800 dark:bg-slate-800/70"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs text-slate-400">
                {{ formatTime(ev.eventTime) }}
              </span>
              <Tag :color="cashEventMeta(ev.eventType).color" class="!m-0">
                {{ cashEventMeta(ev.eventType).label }}
              </Tag>
              <span class="font-medium text-slate-700 dark:text-slate-200">
                {{ ev.symbol }}
              </span>
              <span class="text-xs text-slate-500 dark:text-slate-400">
                {{ ev.description }}
              </span>
            </div>
            <div class="font-bold" :class="pnlClass(Number(ev.amount))">
              {{ formatSignedMoney(ev.amount, ev.currency) }}
            </div>
          </div>
        </div>
      </div>

      <!-- 完整订单明细表 -->
      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
      >
        <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div
            class="text-base font-semibold text-slate-900 dark:text-slate-100"
          >
            成交订单明细（{{ filteredOrders.length }} 笔）
            <span class="ml-2 text-xs font-normal text-slate-400">
              时间按浏览器本地时区显示
            </span>
          </div>
          <Segmented
            v-model:value="orderTypeFilter"
            :options="[
              { label: '全部', value: 'ALL' },
              { label: '仅正股', value: 'STOCK' },
              {
                label: detail.summary.market === 'HK' ? '仅牛熊证' : '仅期权',
                value: 'DERIVATIVE',
              },
            ]"
            size="small"
          />
        </div>
        <Table
          :columns="orderColumns"
          :data-source="filteredOrders"
          :pagination="{ pageSize: 20, showSizeChanger: true }"
          :scroll="{ x: 'max-content', y: 480 }"
          class="tabular-nums [&_.ant-table-cell]:!px-1.5 [&_.ant-table]:!text-[13px] [&_.ant-tag]:!mr-0"
          :row-key="orderKey"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'tradeTime'">
              <span class="text-xs text-slate-600 dark:text-slate-300">
                {{ formatTime(record.tradeTime) }}
              </span>
            </template>
            <template v-else-if="column.key === 'instrumentType'">
              <Tag :color="instrumentTagMeta(record.instrumentType).color">
                {{ instrumentTagMeta(record.instrumentType).label }}
              </Tag>
            </template>
            <template v-else-if="column.key === 'symbol'">
              <div
                class="flex flex-wrap items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100"
              >
                <Tag v-if="showBroker" class="!m-0" color="geekblue">
                  {{ brokerName(record.broker) }}
                </Tag>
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
                class="text-xs text-slate-400"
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
              <span class="font-medium">
                {{ formatMoney(record.amount, record.currency) }}
              </span>
            </template>
            <template v-else-if="column.key === 'feeTotal'">
              <span class="text-amber-600">
                {{ formatMoney(record.feeTotal, record.currency) }}
              </span>
            </template>
            <template v-else-if="column.key === 'orderType'">
              <span class="text-xs text-slate-500">
                {{ record.orderType || '-' }}
                <template v-if="record.orderTag === 'NonExercise'">
                  · 到期放弃
                </template>
                <template v-else-if="record.orderTag === 'MarginCall'">
                  · 强平
                </template>
              </span>
            </template>
          </template>
        </Table>
      </div>
    </div>
  </Spin>
</template>
