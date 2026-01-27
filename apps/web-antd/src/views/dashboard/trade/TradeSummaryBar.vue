<script setup lang="ts">
defineProps<{
  mode: string;
  summary: {
    buyAmount: number;
    currentPrice: number;
    holdingCost: number;
    holdingQty: number;
    marketValue: number;
    orderCount: number;
    realizedPnl: number;
    sellAmount: number;
    totalFee: number;
    totalPnl: number;
    unrealizedPnl: number;
  };
}>();

/**
 * 金额格式化
 */
function formatMoney(v: number) {
  return v?.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * 盈亏颜色
 */
function pnlClass(v: number) {
  if (v > 0) return 'text-red-500';
  if (v < 0) return 'text-green-600';
  return 'text-gray-600';
}
</script>

<template>
  <div>
    <div v-if="mode === 'portfolio'">
      <!-- 总交易笔数 / 总手续费 / 总盈亏 / 持仓股票数 -->
      123
    </div>

    <div class="mb-4 grid grid-cols-5 gap-4" v-else>
      <!-- 成交笔数 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">成交笔数</div>
        <div class="text-2xl font-bold">
          {{ summary.orderCount }}
        </div>
      </div>

      <!-- 买入金额 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">买入金额</div>
        <div class="text-2xl font-bold text-green-500">
          {{ formatMoney(summary.buyAmount) }}
        </div>
      </div>

      <!-- 卖出金额 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">卖出金额</div>
        <div class="text-2xl font-bold text-red-600">
          {{ formatMoney(summary.sellAmount) }}
        </div>
      </div>

      <!-- 手续费 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">手续费</div>
        <div class="text-2xl font-bold text-orange-500">
          {{ formatMoney(summary.totalFee) }}
        </div>
      </div>

      <!-- 持仓数量 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">当前持仓数量</div>
        <div class="text-2xl font-bold">{{ summary.holdingQty }}股</div>
      </div>

      <!-- 最新股价 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">最新股价</div>
        <div class="text-2xl font-bold text-red-500">
          {{ summary.currentPrice }}
        </div>
      </div>

      <!-- 已实现盈亏 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">已实现盈亏</div>
        <div class="text-2xl font-bold" :class="pnlClass(summary.realizedPnl)">
          {{ formatMoney(summary.realizedPnl) }}
        </div>
      </div>

      <!-- 未实现盈亏 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">未实现盈亏</div>
        <div
          class="text-2xl font-bold"
          :class="pnlClass(summary.unrealizedPnl)"
        >
          {{ formatMoney(summary.unrealizedPnl) }}
        </div>
      </div>

      <!-- 总盈亏 -->
      <div class="rounded bg-white p-4 shadow">
        <div class="text-sm text-gray-500">总盈亏</div>
        <div class="text-2xl font-bold" :class="pnlClass(summary.totalPnl)">
          {{ formatMoney(summary.totalPnl) }}
        </div>
      </div>
    </div>
  </div>
</template>
