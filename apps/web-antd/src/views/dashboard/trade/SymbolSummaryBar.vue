<script setup lang="ts">
defineProps<{
  summary: {
    avgHoldingPrice: number;
    currentPrice: number;
    holdingQty: number;
    realizedPnl: number;
    totalPnl: number;
    unrealizedPnl: number;
  };
}>();

function money(v: number) {
  return v.toLocaleString(undefined, { minimumFractionDigits: 2 });
}

function pnlClass(v: number) {
  if (v > 0) return 'text-red-600';
  if (v < 0) return 'text-green-600';
  return 'text-gray-500';
}
</script>

<template>
  <div class="mb-4 grid grid-cols-6 gap-4">
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">成交笔数</div>
      <div class="text-2xl font-bold">
        {{ summary.avgHoldingPrice }}
      </div>
    </div>

    <!-- 买入金额 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">买入金额</div>
      <div class="text-2xl font-bold text-green-500">
        {{ money(summary.avgHoldingPrice) }}
      </div>
    </div>

    <!-- 卖出金额 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">卖出金额</div>
      <div class="text-2xl font-bold text-red-600">
        {{ money(summary.avgHoldingPrice) }}
      </div>
    </div>

    <!-- 手续费 -->
    <div class="rounded bg-white p-4 shadow">
      <div class="text-sm text-gray-500">手续费</div>
      <div class="text-2xl font-bold text-orange-500">
        {{ money(summary.avgHoldingPrice) }}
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
  </div>
</template>
