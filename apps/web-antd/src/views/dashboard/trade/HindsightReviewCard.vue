<script setup lang="ts">
import type {
  HindsightCampaign,
  HindsightFinding,
  HindsightReview,
} from './types';

import { computed, h, ref } from 'vue';

import { Button, Tag } from 'ant-design-vue';

import { formatTime } from '#/utils/trade-format';

import {
  brokerName,
  contractKey,
  formatMoney,
  formatOptionSymbol,
  formatPrice,
  formatSignedMoney,
  formatSignedPercent,
  instrumentTagMeta,
  pnlClass,
} from './config';

const props = defineProps<{
  currency: string;
  review: HindsightReview;
  showBroker: boolean;
}>();

const showAllCampaigns = ref(false);

const displayedCampaigns = computed(() => {
  if (showAllCampaigns.value || props.review.campaigns.length <= 5) {
    return props.review.campaigns;
  }
  return props.review.campaigns.slice(0, 5);
});

const gradeTheme = computed(() => {
  switch (props.review.grade) {
    case 'A':
    case 'S': {
      return {
        badgeBg:
          'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300',
        ring: 'from-rose-500 to-orange-500',
      };
    }
    case 'B': {
      return {
        badgeBg:
          'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300',
        ring: 'from-indigo-500 to-sky-500',
      };
    }
    case 'C': {
      return {
        badgeBg:
          'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300',
        ring: 'from-amber-500 to-orange-600',
      };
    }
    default: {
      return {
        badgeBg:
          'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300',
        ring: 'from-emerald-600 to-teal-700',
      };
    }
  }
});

// 复盘正文是后端生成的整段文本，只让其中的金额和百分比保持为一个整体。
function ReviewText({ text }: { text: string }) {
  return text
    .split(/([+-]?(?:(?:HK)?\$\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?%))/g)
    .map((part, i) =>
      i % 2 === 0
        ? part
        : h('span', { class: 'whitespace-nowrap tabular-nums' }, part),
    );
}

function campaignTags(c: HindsightCampaign) {
  if (
    c.status === 'CLOSED' &&
    c.instrumentType !== 'STOCK' &&
    c.avgExitPrice === 0
  ) {
    return c.tags;
  }
  return c.tags.filter((tag) => tag !== '到期归零');
}

function findingStyle(severity: HindsightFinding['severity']) {
  switch (severity) {
    case 'critical': {
      return {
        border:
          'border-emerald-300/80 bg-emerald-50/50 dark:border-emerald-500/30 dark:bg-emerald-500/10',
        tagColor: 'green',
        tagText: '致命败笔',
      };
    }
    case 'positive': {
      return {
        border:
          'border-rose-200/80 bg-rose-50/50 dark:border-rose-500/30 dark:bg-rose-500/10',
        tagColor: 'volcano',
        tagText: '高光操作',
      };
    }
    case 'warning': {
      return {
        border:
          'border-amber-200/80 bg-amber-50/50 dark:border-amber-500/30 dark:bg-amber-500/10',
        tagColor: 'orange',
        tagText: '隐患提醒',
      };
    }
    default: {
      return {
        border:
          'border-sky-200/80 bg-sky-50/50 dark:border-sky-500/30 dark:bg-sky-500/10',
        tagColor: 'blue',
        tagText: '复盘观察',
      };
    }
  }
}
</script>

<template>
  <div
    class="overflow-hidden rounded-2xl border border-indigo-200/80 bg-white shadow-sm dark:border-indigo-500/25 dark:bg-slate-900/95"
  >
    <!-- 顶部横幅：事后诸葛亮总评 + 评分徽章 -->
    <div
      class="border-b border-slate-100 bg-gradient-to-r from-indigo-50/80 via-slate-50 to-white px-5 py-4 dark:border-slate-800 dark:from-indigo-950/50 dark:via-slate-900 dark:to-slate-900"
    >
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0 flex-1 space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center rounded-md bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white"
            >
              事后诸葛亮 · 买卖深度复盘
            </span>
            <span
              class="rounded-md border px-2 py-0.5 text-xs font-semibold"
              :class="gradeTheme.badgeBg"
            >
              {{ review.grade }} 级 · {{ review.badgeText }}
            </span>
            <span class="text-xs text-slate-400">
              共拆解 {{ review.metrics.campaignCount }} 轮操作战役 · 轮次胜率
              {{ review.metrics.campaignWinRate }}%
              <template v-if="review.metrics.payoffRatio !== null">
                · 盈亏比 {{ review.metrics.payoffRatio }}:1
              </template>
            </span>
          </div>

          <div class="text-lg font-bold text-slate-900 dark:text-slate-100">
            {{ review.headline }}
          </div>

          <p
            class="!mb-0 text-sm leading-relaxed text-slate-600 dark:text-slate-300"
          >
            <ReviewText :text="review.verdict" />
          </p>
        </div>

        <!-- 右侧操作纪律评分卡 -->
        <div
          class="flex shrink-0 items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 shadow-sm dark:border-slate-700 dark:bg-slate-800/90"
        >
          <div
            class="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br text-xl font-black text-white shadow-sm"
            :class="gradeTheme.ring"
          >
            {{ review.grade }}
          </div>
          <div>
            <div class="text-[11px] text-slate-400">操作纪律评分</div>
            <div class="text-xl font-bold text-slate-900 dark:text-slate-100">
              {{ review.score }}
              <span class="text-xs font-normal text-slate-400">/ 100</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 主体双栏：左侧当时操作症结剖析 / 右侧反事实推演 + 下次实战铁律 -->
    <div class="grid grid-cols-1 gap-5 p-5 lg:grid-cols-12">
      <!-- 左栏：当时买卖情况归因诊断 -->
      <div class="space-y-3 lg:col-span-7">
        <div
          class="flex items-center justify-between text-sm font-semibold text-slate-800 dark:text-slate-100"
        >
          <span>当时买卖情况与亏损/盈利根因剖析</span>
          <span class="text-xs font-normal text-slate-400">
            毛利
            {{ formatSignedMoney(review.metrics.grossPnlBeforeFee, currency) }}
            · 费用占比 {{ review.metrics.feeDragPctOfCapital }}%
          </span>
        </div>

        <div class="space-y-2.5">
          <div
            v-for="item in review.findings"
            :key="item.id"
            class="rounded-xl border p-3.5"
            :class="findingStyle(item.severity).border"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <Tag
                  :color="findingStyle(item.severity).tagColor"
                  class="!m-0 !text-[11px]"
                >
                  {{ findingStyle(item.severity).tagText }}
                </Tag>
                <span
                  class="text-sm font-bold text-slate-900 dark:text-slate-100"
                >
                  {{ item.title }}
                </span>
              </div>
              <span
                v-if="item.impactAmount !== undefined"
                class="whitespace-nowrap text-xs font-bold tabular-nums"
                :class="pnlClass(item.impactAmount)"
              >
                影响 {{ formatSignedMoney(item.impactAmount, currency) }}
              </span>
            </div>
            <div
              class="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300"
            >
              <ReviewText :text="item.detail" />
            </div>
          </div>
        </div>
      </div>

      <!-- 右栏：反事实推演（如果当时这样做） + 下次操作铁律 -->
      <div class="space-y-4 lg:col-span-5">
        <div v-if="review.whatIfScenarios.length > 0" class="space-y-2.5">
          <div class="text-sm font-semibold text-slate-800 dark:text-slate-100">
            事后反事实推演（如果当时这样操作）
          </div>
          <div
            v-for="w in review.whatIfScenarios"
            :key="w.id"
            class="rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-3.5 dark:border-indigo-500/25 dark:bg-indigo-500/10"
          >
            <div class="text-xs font-bold text-indigo-900 dark:text-indigo-200">
              {{ w.title }}
            </div>
            <div class="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              <span class="text-slate-500 dark:text-slate-400">
                实际
                <strong
                  class="whitespace-nowrap tabular-nums"
                  :class="pnlClass(w.actualPnl)"
                >
                  {{ formatSignedMoney(w.actualPnl, currency) }}
                </strong>
              </span>
              <span class="text-slate-400">→</span>
              <span class="text-slate-700 dark:text-slate-200">
                推演结果
                <strong
                  class="whitespace-nowrap tabular-nums"
                  :class="pnlClass(w.simulatedPnl)"
                >
                  {{ formatSignedMoney(w.simulatedPnl, currency) }}
                </strong>
              </span>
              <Tag class="!m-0 !text-[11px]" color="volcano">
                可少亏/多赚 {{ formatSignedMoney(w.deltaAmount, currency) }}
              </Tag>
            </div>
            <div
              class="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400"
            >
              <ReviewText :text="w.description" />
            </div>
          </div>
        </div>

        <div class="space-y-2">
          <div class="text-sm font-semibold text-slate-800 dark:text-slate-100">
            下次实战改进处方（防重蹈覆辙铁律）
          </div>
          <div
            class="space-y-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/70"
          >
            <div
              v-for="(rule, idx) in review.prescriptions"
              :key="idx"
              class="flex items-start gap-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200"
            >
              <span
                class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-bold text-white"
              >
                {{ idx + 1 }}
              </span>
              <span><ReviewText :text="rule" /></span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部分轮次战役时间轴（建仓 → 加减仓 → 清仓） -->
    <div
      v-if="review.campaigns.length > 0"
      class="border-t border-slate-100 bg-slate-50/50 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/50"
    >
      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 pr-14">
        <div class="text-xs font-semibold text-slate-600 dark:text-slate-300">
          分轮次买卖战役回放（共 {{ review.campaigns.length }} 轮：正股
          {{ review.metrics.stockCampaignCount }} 轮 / 衍生品
          {{ review.metrics.derivativeCampaignCount }} 轮）
        </div>
        <Button
          v-if="review.campaigns.length > 5"
          size="small"
          type="link"
          class="!px-0 !text-xs"
          @click="showAllCampaigns = !showAllCampaigns"
        >
          {{
            showAllCampaigns
              ? '收起多余轮次'
              : `展开全部 ${review.campaigns.length} 轮战役`
          }}
        </Button>
      </div>

      <div class="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
        <div
          v-for="c in displayedCampaigns"
          :key="`${contractKey(c)}-${c.roundIndex}`"
          class="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-3 text-xs dark:border-slate-800 dark:bg-slate-800/80"
        >
          <div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                <Tag
                  v-if="showBroker"
                  class="!m-0 !text-[11px]"
                  color="geekblue"
                >
                  {{ brokerName(c.broker) }}
                </Tag>
                <span
                  class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-200"
                >
                  第{{ c.roundIndex }}轮
                </span>
                <Tag
                  :color="instrumentTagMeta(c.instrumentType).color"
                  class="!m-0 !text-[10px]"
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
              </div>
              <span class="shrink-0 font-bold" :class="pnlClass(c.netPnl)">
                {{ formatSignedMoney(c.netPnl, currency) }}
                <span class="text-[10px] font-normal">
                  ({{ formatSignedPercent(c.returnPct) }})
                </span>
              </span>
            </div>

            <div class="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {{ c.direction === 'SHORT' ? '均空' : '均买' }}
                {{ formatPrice(c.avgEntryPrice) }} →
                <template v-if="c.status === 'CLOSED'">
                  {{ c.direction === 'SHORT' ? '均平' : '均卖' }}
                  {{ formatPrice(c.avgExitPrice) }}
                </template>
                <template v-else>持仓中</template>
              </span>
              <span class="mx-1">·</span>
              <span>峰值 {{ formatMoney(c.maxCapital, currency) }}</span>
              <span class="mx-1">·</span>
              <span>{{ c.orderCount }}笔</span>
              <template v-if="c.averagingDownCount > 0">
                <span class="mx-1 text-amber-600 dark:text-amber-400">
                  · 浮亏补仓{{ c.averagingDownCount }}次
                </span>
              </template>
            </div>
          </div>

          <div
            class="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-slate-100 pt-1.5 text-[11px] text-slate-400 dark:border-slate-700/70"
          >
            <span>
              {{ formatTime(c.startTime).slice(0, 10) }} · {{ c.holdingLabel }}
            </span>
            <div class="flex flex-wrap gap-1">
              <Tag
                v-for="t in campaignTags(c)"
                :key="t"
                class="!m-0 !text-[10px]"
                :color="
                  t.includes('补仓割肉') ||
                  t.includes('爆证') ||
                  t.includes('归零') ||
                  t.includes('重伤')
                    ? 'green'
                    : t.includes('漂亮') || t.includes('获利')
                      ? 'volcano'
                      : t === '日内融'
                        ? 'purple'
                        : 'default'
                "
              >
                {{ t }}
              </Tag>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
