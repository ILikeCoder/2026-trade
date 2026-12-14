<script setup lang="ts">
defineProps<{
  summary: {
    holdingCount: number;
    orderCount: number;
    realizedPnl: number;
    totalFee: number;
    totalPnl: number;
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
  <div class="mb-4 grid grid-cols-5 gap-4">
    <div class="card">
      <div class="label">成交笔数</div>
      <div class="value">{{ summary.orderCount }}</div>
    </div>

    <div class="card">
      <div class="label">持仓标的</div>
      <div class="value">{{ summary.holdingCount }}</div>
    </div>

    <div class="card">
      <div class="label">累计手续费</div>
      <div class="value text-orange-500">
        {{ money(summary.totalFee) }}
      </div>
    </div>

    <div class="card">
      <div class="label">已实现盈亏</div>
      <div class="value" :class="pnlClass(summary.realizedPnl)">
        {{ money(summary.realizedPnl) }}
      </div>
    </div>

    <div class="card">
      <div class="label">账户总盈亏</div>
      <div class="value text-xl font-bold" :class="pnlClass(summary.totalPnl)">
        {{ money(summary.totalPnl) }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.card {
  @apply rounded bg-white p-4 shadow;
}

.label {
  @apply text-sm text-gray-500;
}

.value {
  @apply text-2xl font-bold;
}
</style>
