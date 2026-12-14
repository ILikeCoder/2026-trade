<script setup lang="ts">
defineProps<{
  summary: {
    avgHoldingPrice: number;
    buyAmount: number;
    currentPrice: number;
    holdingCost: number;
    holdingQty: number;
    marketValue: number;
    orderCount: number;
    realizedPnl: number;
    sellAmount: number;
    symbol: string;
    totalFee: number;
    totalPnl: number;
    unrealizedPnl: number;
  };
}>();

function money(v: number | undefined) {
  if (v === undefined || v === null) return '0.00';
  return v.toLocaleString(undefined, { minimumFractionDigits: 2 });
}

function pnlClass(v: number) {
  if (v > 0) return 'text-red-600';
  if (v < 0) return 'text-green-600';
  return 'text-gray-500';
}
</script>

<template>
  <div class="mb-4 grid grid-cols-7 gap-4">
    <!-- 标的代码 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">标的代码</div>
      <div class="text-2xl font-bold">{{ summary.symbol }}</div>
    </div>

    <!-- 成交笔数 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">成交笔数</div>
      <div class="text-2xl font-bold">{{ summary.orderCount }}</div>
    </div>

    <!-- 买入金额 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">买入金额</div>
      <div class="text-2xl font-bold text-green-500">
        {{ money(summary.buyAmount) }}
      </div>
    </div>

    <!-- 卖出金额 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">卖出金额</div>
      <div class="text-2xl font-bold text-red-600">
        {{ money(summary.sellAmount) }}
      </div>
    </div>

    <!-- 手续费 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">手续费</div>
      <div class="text-2xl font-bold text-orange-500">
        {{ money(summary.totalFee) }}
      </div>
    </div>

    <!-- 已实现盈亏 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">已实现盈亏</div>
      <div class="text-2xl font-bold" :class="pnlClass(summary.realizedPnl)">
        {{ money(summary.realizedPnl) }}
      </div>
    </div>

    <!-- 未实现盈亏 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">未实现盈亏</div>
      <div class="text-2xl font-bold" :class="pnlClass(summary.unrealizedPnl)">
        {{ money(summary.unrealizedPnl) }}
      </div>
    </div>

    <!-- 总盈亏 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">总盈亏</div>
      <div class="text-2xl font-bold" :class="pnlClass(summary.totalPnl)">
        {{ money(summary.totalPnl) }}
      </div>
    </div>

    <!-- 持仓数量 (holdingQty !== 0 时才显示) -->
    <div v-if="summary.holdingQty !== 0" class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">持仓数量</div>
      <div class="text-2xl font-bold">{{ summary.holdingQty }}</div>
    </div>

    <!-- 成本 (holdingQty !== 0 时才显示) -->
    <div v-if="summary.holdingQty !== 0" class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">持仓成本</div>
      <div class="text-2xl font-bold">{{ money(summary.holdingCost) }}</div>
    </div>

    <!-- 平均成本价 (holdingQty !== 0 时才显示) -->
    <div v-if="summary.holdingQty !== 0" class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">平均成本价</div>
      <div class="text-2xl font-bold">{{ money(summary.avgHoldingPrice) }}</div>
    </div>

    <!-- 当前价格 (holdingQty !== 0 时才显示) -->
    <div v-if="summary.holdingQty !== 0" class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">当前价格</div>
      <div class="text-2xl font-bold">{{ money(summary.currentPrice) }}</div>
    </div>

    <!-- 市值 (holdingQty !== 0 时才显示) -->
    <div v-if="summary.holdingQty !== 0" class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">市值</div>
      <div class="text-2xl font-bold">{{ money(summary.marketValue) }}</div>
    </div>
  </div>
</template>
