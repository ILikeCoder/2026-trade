<script setup lang="ts">
import type { UnderlyingSummary } from './types';

import { computed, ref, watch } from 'vue';

import { Button, Empty, Spin, Tag } from 'ant-design-vue';

import {
  formatMoney,
  formatPrice,
  formatSignedMoney,
  formatSignedPercent,
  hasExitComparison,
  pnlClass,
} from './config';

const props = defineProps<{
  items: UnderlyingSummary[];
  loading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'openDetail', symbol: string): void;
}>();

const flippedSet = ref<Set<string>>(new Set());

watch(
  () => props.items.map((i) => i.underlyingSymbol).join(','),
  () => {
    flippedSet.value = new Set();
  },
);

function isFlipped(sym: string): boolean {
  return flippedSet.value.has(sym);
}

function flipOpen(sym: string) {
  const next = new Set(flippedSet.value);
  next.add(sym);
  flippedSet.value = next;
}

function flipClose(sym: string) {
  const next = new Set(flippedSet.value);
  next.delete(sym);
  flippedSet.value = next;
}

const allFlipped = computed(
  () => props.items.length > 0 && flippedSet.value.size >= props.items.length,
);

function flipAll() {
  flippedSet.value = allFlipped.value
    ? new Set()
    : new Set(props.items.map((i) => i.underlyingSymbol));
}

function suitChar(market: string): string {
  return market === 'US' ? '♠' : '♦';
}

function isHolding(item: UnderlyingSummary): boolean {
  return item.holdingQty !== 0 || item.derivativeOpenCount > 0;
}

function handleOpenDetail(sym: string) {
  emit('openDetail', sym);
}
</script>

<template>
  <Spin :spinning="!!loading">
    <!-- 炫彩极光牌桌控制条 -->
    <div
      class="mb-8 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gradient-to-r from-indigo-600 via-fuchsia-600 to-cyan-500 px-4 py-2.5 text-xs text-white shadow-md shadow-indigo-500/20"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span
          class="inline-flex h-2 w-2 animate-pulse rounded-full bg-amber-300"
        ></span>
        <span class="font-semibold text-white">
          AI 炫彩标的牌组（共 {{ items.length }} 张有效标的）
        </span>
        <span class="text-white/85">
          · 点击牌背 3D 翻转放大看摘要，再点「进入深度复盘」查看全量明细与 AI
          诊断
        </span>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-[11px] text-white/85">
          已翻开 {{ flippedSet.size }} / {{ items.length }}
        </span>
        <Button
          size="small"
          class="!border-white/50 !bg-white/20 !font-medium !text-white hover:!border-white hover:!bg-white/30"
          @click="flipAll"
        >
          {{ allFlipped ? '全部盖牌' : '一键全部翻开' }}
        </Button>
      </div>
    </div>

    <div
      v-if="items.length === 0 && !loading"
      class="rounded-2xl border border-dashed border-slate-300 py-14 dark:border-slate-700"
    >
      <Empty description="当前筛选下暂无有效标的" />
    </div>

    <!-- 3D 艳丽炫彩扑克牌阵列 -->
    <div v-else class="poker-grid grid gap-x-5 gap-y-10">
      <div
        v-for="item in items"
        :key="item.underlyingSymbol"
        class="poker-scene group relative"
        :class="{ 'is-flipped': isFlipped(item.underlyingSymbol) }"
      >
        <div
          class="poker-card"
          :class="{ 'is-flipped': isFlipped(item.underlyingSymbol) }"
        >
          <!-- ================= 扑克牌背面（艳丽霓虹渐变：点击牌背才翻开） ================= -->
          <div
            class="poker-face poker-back"
            :class="item.market === 'US' ? 'poker-back-us' : 'poker-back-hk'"
            @click="flipOpen(item.underlyingSymbol)"
          >
            <!-- 全息流光扫过层 -->
            <div class="poker-sheen"></div>
            <!-- 内嵌金色/霓虹牌框 -->
            <div class="poker-inner-frame">
              <!-- 左上角牌角 -->
              <div class="flex items-start justify-between">
                <div class="flex flex-col leading-none text-white drop-shadow">
                  <span class="text-lg font-black">
                    {{ suitChar(item.market) }}
                  </span>
                  <span
                    class="mt-0.5 text-[10px] font-extrabold uppercase tracking-widest text-white/90"
                  >
                    {{ item.market }}
                  </span>
                </div>

                <div class="flex items-center gap-1">
                  <span
                    v-if="isHolding(item)"
                    class="inline-flex items-center gap-1 rounded-full bg-white/25 px-2.5 py-0.5 text-[10px] font-bold text-white shadow-sm ring-1 ring-white/50 backdrop-blur-md"
                  >
                    <span
                      class="h-1.5 w-1.5 animate-ping rounded-full bg-amber-200"
                    ></span>
                    持仓中
                  </span>
                  <span
                    v-else
                    class="rounded-full bg-black/20 px-2 py-0.5 text-[10px] font-medium text-white/90 ring-1 ring-white/25 backdrop-blur-sm"
                  >
                    已清仓
                  </span>
                </div>
              </div>

              <!-- 中央标的炫彩徽章 -->
              <div
                class="my-auto flex flex-col items-center px-2 py-4 text-center"
              >
                <div
                  class="mb-2.5 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/40 bg-white/20 text-2xl font-black text-white shadow-lg backdrop-blur-md"
                >
                  {{ suitChar(item.market) }}
                </div>

                <div
                  class="text-xl font-black tracking-tight text-white drop-shadow-md"
                >
                  {{ item.underlyingSymbol }}
                </div>

                <div
                  class="mt-1 max-w-full text-xs font-semibold text-white/95 drop-shadow-sm"
                  :title="item.displayName"
                >
                  {{ item.displayName }}
                </div>

                <!-- 仅展示非 0 有效标签 -->
                <div class="mt-2.5 flex flex-wrap justify-center gap-1.5">
                  <span
                    class="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm"
                  >
                    {{ item.orderCount }} 笔成交
                  </span>
                  <span
                    v-if="item.hasDerivatives"
                    class="rounded-full bg-amber-300/30 px-2 py-0.5 text-[10px] font-bold text-amber-100 ring-1 ring-amber-200/60"
                  >
                    {{
                      item.derivativeType === 'CBBC'
                        ? `牛熊证×${item.derivativeContractCount}`
                        : `期权×${item.derivativeContractCount}`
                    }}
                  </span>
                  <span
                    v-if="item.dividendNet !== 0"
                    class="rounded-full bg-cyan-300/30 px-2 py-0.5 text-[10px] font-bold text-cyan-50 ring-1 ring-cyan-200/60"
                  >
                    含分红
                  </span>
                </div>
              </div>

              <!-- 底部交互提示 + 右下角牌角 -->
              <div class="flex items-end justify-between">
                <span
                  class="rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-semibold tracking-wide text-white backdrop-blur-sm transition group-hover:bg-white/30"
                >
                  ✦ 点击翻牌预览
                </span>
                <div
                  class="flex rotate-180 flex-col leading-none text-white drop-shadow"
                >
                  <span class="text-lg font-black">
                    {{ suitChar(item.market) }}
                  </span>
                  <span
                    class="mt-0.5 text-[10px] font-extrabold uppercase tracking-widest text-white/90"
                  >
                    {{ item.market }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- ================= 扑克牌正面（明亮通透炫彩琉璃面：点卡片不会误翻回） ================= -->
          <div
            class="poker-face poker-front"
            :class="item.totalPnl >= 0 ? 'poker-front-win' : 'poker-front-loss'"
          >
            <!-- 顶部艳丽渐变光带 -->
            <div
              class="h-1.5 w-full"
              :class="
                item.totalPnl >= 0
                  ? 'bg-gradient-to-r from-rose-500 via-orange-400 to-amber-400'
                  : 'bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-500'
              "
            ></div>

            <div
              class="poker-summary flex flex-1 flex-col justify-between p-4 tabular-nums"
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <Tag
                        :color="item.market === 'US' ? 'geekblue' : 'orange'"
                        class="!m-0 !px-1.5 !text-[10px] !font-bold !leading-4"
                      >
                        {{ item.market }}
                      </Tag>
                      <span
                        class="text-sm font-black text-slate-900 dark:text-white"
                      >
                        {{ item.underlyingSymbol }}
                      </span>
                    </div>
                    <div
                      class="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-300"
                      :title="item.displayName"
                    >
                      {{ item.displayName }}
                    </div>
                  </div>
                  <button
                    type="button"
                    class="shrink-0 cursor-pointer rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-600 transition hover:bg-indigo-100 dark:border-indigo-400/30 dark:bg-indigo-500/20 dark:text-indigo-200 dark:hover:bg-indigo-500/35"
                    @click.stop.prevent="flipClose(item.underlyingSymbol)"
                  >
                    盖牌 ↺
                  </button>
                </div>

                <!-- 核心净盈亏 -->
                <div
                  class="poker-pnl mt-3 rounded-xl px-3 py-2.5 ring-1"
                  :class="
                    item.totalPnl >= 0
                      ? 'bg-gradient-to-r from-rose-50 to-amber-50/80 ring-rose-200/80 dark:from-rose-500/15 dark:to-amber-500/10 dark:ring-rose-400/30'
                      : 'bg-gradient-to-r from-emerald-50 to-cyan-50/80 ring-emerald-200/80 dark:from-emerald-500/15 dark:to-cyan-500/10 dark:ring-emerald-400/30'
                  "
                >
                  <div
                    class="flex flex-wrap items-center justify-between text-[10px] font-medium text-slate-500 dark:text-slate-300"
                  >
                    <span>合计净盈亏</span>
                    <span
                      v-if="isHolding(item)"
                      class="font-bold text-indigo-600 dark:text-cyan-300"
                    >
                      持仓 {{ item.holdingQty }} 股
                    </span>
                    <span v-else>已清仓</span>
                  </div>
                  <div
                    class="poker-total mt-0.5 whitespace-nowrap font-black tracking-tight"
                    :class="pnlClass(item.totalPnl)"
                  >
                    {{ formatSignedMoney(item.totalPnl, item.currency) }}
                  </div>
                </div>

                <!-- 金额不拆行；两列放不下时让整个指标换行。 -->
                <div
                  class="poker-metrics mt-2.5 flex flex-wrap gap-1.5 whitespace-nowrap text-[11px]"
                >
                  <div
                    class="grow basis-2/5 rounded-lg bg-amber-50/90 px-2.5 py-1.5 ring-1 ring-amber-200/70 dark:bg-amber-500/15 dark:ring-amber-400/25"
                  >
                    <div
                      class="text-[10px] text-amber-700/80 dark:text-amber-200/80"
                    >
                      累计费用
                    </div>
                    <div class="font-bold text-amber-600 dark:text-amber-300">
                      {{ formatMoney(item.totalFee, item.currency) }}
                    </div>
                  </div>

                  <div
                    class="grow basis-2/5 rounded-lg bg-indigo-50/80 px-2.5 py-1.5 ring-1 ring-indigo-200/70 dark:bg-indigo-500/15 dark:ring-indigo-400/25"
                  >
                    <div
                      class="text-[10px] text-indigo-600/80 dark:text-indigo-200/80"
                    >
                      成交笔数
                    </div>
                    <div class="font-bold text-indigo-900 dark:text-white">
                      {{ item.orderCount }} 笔
                    </div>
                  </div>

                  <div
                    v-if="item.hasDerivatives"
                    class="grow basis-2/5 rounded-lg bg-fuchsia-50/90 px-2.5 py-1.5 ring-1 ring-fuchsia-200/70 dark:bg-fuchsia-500/15 dark:ring-fuchsia-400/25"
                  >
                    <div
                      class="text-[10px] text-fuchsia-700 dark:text-fuchsia-200"
                    >
                      {{
                        item.derivativeType === 'CBBC'
                          ? '牛熊证盈亏'
                          : '期权盈亏'
                      }}
                    </div>
                    <div
                      class="font-bold"
                      :class="pnlClass(item.derivativePnl)"
                    >
                      {{ formatSignedMoney(item.derivativePnl, item.currency) }}
                    </div>
                  </div>

                  <div
                    v-if="item.dividendNet !== 0"
                    class="grow basis-2/5 rounded-lg bg-sky-50/90 px-2.5 py-1.5 ring-1 ring-sky-200/70 dark:bg-sky-500/15 dark:ring-sky-400/25"
                  >
                    <div class="text-[10px] text-sky-700 dark:text-sky-200">
                      分红净额
                    </div>
                    <div class="font-bold text-sky-600 dark:text-sky-300">
                      {{ formatSignedMoney(item.dividendNet, item.currency) }}
                    </div>
                  </div>

                  <div
                    v-if="item.currentPrice > 0"
                    class="flex basis-full flex-wrap items-center justify-between gap-1 rounded-lg bg-slate-100/90 px-2.5 py-1.5 dark:bg-white/10"
                  >
                    <span
                      class="text-[10px] text-slate-600 dark:text-slate-300"
                    >
                      现价
                      <strong class="ml-1 text-slate-900 dark:text-white">
                        {{ formatPrice(item.currentPrice) }}
                      </strong>
                    </span>
                    <span
                      v-if="hasExitComparison(item)"
                      class="rounded-md px-1.5 py-0.5 text-[10px] font-bold"
                      :class="
                        item.postExitChangePct >= 0
                          ? 'bg-rose-100 text-rose-600 dark:bg-rose-500/25 dark:text-rose-200'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/25 dark:text-emerald-200'
                      "
                    >
                      清仓后 {{ formatSignedPercent(item.postExitChangePct) }}
                    </span>
                  </div>
                </div>
              </div>

              <!-- 底部进入深度复盘按钮 -->
              <button
                type="button"
                class="mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 via-fuchsia-500 to-pink-500 px-3 py-2 text-xs font-bold text-white shadow-md shadow-fuchsia-500/30 transition hover:brightness-110 active:scale-[0.98]"
                @click.stop.prevent="handleOpenDetail(item.underlyingSymbol)"
              >
                <span>进入深度复盘 · 看详情</span>
                <span>→</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Spin>
</template>

<style scoped>
.poker-grid {
  /* 根据侧栏、面板等占用后的实际可用宽度排牌。 */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
}

.poker-scene {
  z-index: 1;
  display: grid;
  container-type: inline-size;

  /* 限制旋转时近侧边缘的放大幅度，避免遮住相邻行。 */
  perspective: 4500px;
  transition: transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}

.poker-scene:hover {
  transform: translateY(-6px);
  z-index: 15;
}

.poker-scene.is-flipped {
  transform: translateY(-8px) scale(1.04);
  z-index: 25;
}

.poker-card {
  display: grid;
  min-height: 322px;
  transform-style: preserve-3d;
  transition: transform 0.65s cubic-bezier(0.22, 1, 0.36, 1);
}

.poker-card.is-flipped {
  transform: rotateY(180deg);
}

.poker-card:not(.is-flipped) .poker-front {
  pointer-events: none;
}

.poker-card.is-flipped .poker-back {
  pointer-events: none;
}

.poker-card.is-flipped .poker-front {
  pointer-events: auto;
  z-index: 5;
}

.poker-face {
  /* 两面占用同一网格，由较高的一面撑开整张牌，翻转时行高不变。 */
  position: relative;
  display: flex;
  flex-direction: column;
  grid-area: 1 / 1;
  min-width: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  border-radius: 1.1rem;
  -webkit-backface-visibility: hidden;
  backface-visibility: hidden;
}

.poker-pnl {
  container-type: inline-size;
}

.poker-total {
  /* 按净盈亏区域的实际内容宽度缩放，给符号、币种和千分位留足空间。 */
  font-size: clamp(0.75rem, 8.5cqi, 1.5rem);
}

@container (max-width: 17rem) {
  .poker-summary {
    padding: 0.75rem;
  }

  .poker-pnl,
  .poker-metrics > div {
    padding-inline: 0.375rem;
  }
}

.poker-back {
  padding: 10px;
  cursor: pointer;
  border: 1px solid rgba(255, 255, 255, 0.35);
}

/* 美股：电光紫 → 极光蓝 → 霓虹青 */
.poker-back-us {
  background:
    radial-gradient(
      circle at 18% 12%,
      rgba(244, 114, 182, 0.45),
      transparent 48%
    ),
    radial-gradient(
      circle at 86% 88%,
      rgba(34, 211, 238, 0.55),
      transparent 52%
    ),
    linear-gradient(145deg, #4f46e5 0%, #7c3aed 48%, #0284c7 100%);
  box-shadow:
    0 16px 34px -10px rgba(99, 102, 241, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

/* 港股：瑰丽玫红 → 落日珊瑚橙 → 耀眼琥珀金 */
.poker-back-hk {
  background:
    radial-gradient(
      circle at 18% 12%,
      rgba(253, 224, 71, 0.45),
      transparent 48%
    ),
    radial-gradient(
      circle at 86% 88%,
      rgba(217, 70, 239, 0.42),
      transparent 52%
    ),
    linear-gradient(145deg, #e11d48 0%, #f97316 52%, #f59e0b 100%);
  box-shadow:
    0 16px 34px -10px rgba(249, 115, 22, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

.poker-inner-frame {
  position: relative;
  z-index: 2;
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: space-between;
  border-radius: 0.8rem;
  border: 1.5px solid rgba(255, 255, 255, 0.38);
  background: repeating-linear-gradient(
    45deg,
    rgba(255, 255, 255, 0.05) 0px,
    rgba(255, 255, 255, 0.05) 2px,
    transparent 2px,
    transparent 10px
  );
  padding: 12px;
}

.poker-sheen {
  position: absolute;
  inset: -40%;
  background: linear-gradient(
    115deg,
    transparent 36%,
    rgba(255, 255, 255, 0.32) 50%,
    transparent 64%
  );
  transform: translateX(-120%) rotate(12deg);
  transition: transform 0.75s ease;
  pointer-events: none;
  z-index: 3;
}

.poker-scene:hover .poker-sheen {
  transform: translateX(120%) rotate(12deg);
}

/* 明亮通透琉璃牌面（适配浅色与深色模式） */
.poker-front {
  transform: rotateY(180deg);
  background: linear-gradient(160deg, #ffffff 0%, #f8f7ff 58%, #eef6ff 100%);
  border: 1.5px solid rgba(129, 140, 248, 0.35);
}

.dark .poker-front {
  background: linear-gradient(160deg, #1e1b4b 0%, #272262 55%, #172554 100%);
  border: 1.5px solid rgba(165, 180, 252, 0.4);
}

.poker-front-win {
  box-shadow:
    0 20px 40px -10px rgba(244, 63, 94, 0.35),
    0 0 0 1.5px rgba(251, 113, 133, 0.45);
}

.poker-front-loss {
  box-shadow:
    0 20px 40px -10px rgba(16, 185, 129, 0.32),
    0 0 0 1.5px rgba(52, 211, 153, 0.42);
}
</style>
