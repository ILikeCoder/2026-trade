<!-- eslint-disable no-console -->
<script lang="ts" setup>
import { onMounted, ref, watch } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, message, Tabs } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';

import AccountSummaryBar from './AccountSummaryBar.vue';
import {
  getTradeOrders,
  getTradeOrderSummary,
  getTradeSymbolOptions,
  syncHistory,
} from './api';
import { optionColumns, stockColumns } from './config';
import SymbolSummaryBar from './SymbolSummaryBar.vue';

const { TabPane } = Tabs;

/* =======================
 * 状态
 * ======================= */
const activeMarket = ref<'HK' | 'US'>('US');
const usSubTab = ref<'OPTION' | 'STOCK'>('STOCK');
const symbolOptions = ref<{ label: string; value: string }[]>([]);
const syncLoading = ref(false);

/* =======================
 * Grid
 * ======================= */
const [Grid, gridApi] = useVbenVxeGrid({
  formOptions: {
    collapsed: false,
    showCollapseButton: false,
    submitButtonOptions: { content: '查询' },
    submitOnEnter: true,
    schema: [
      {
        component: 'Select',
        fieldName: 'symbol',
        label: '标的',
        componentProps: {
          showSearch: true,
          allowClear: true,
          placeholder: '选择或搜索',
          options: symbolOptions,
          filterOption: (input: string, option: any) =>
            option.label.toLowerCase().includes(input.toLowerCase()),
        },
      },
      {
        component: 'Select',
        fieldName: 'side',
        label: '方向',
        componentProps: {
          allowClear: true,
          options: [
            { label: '买入', value: 'BUY' },
            { label: '卖出', value: 'SELL' },
          ],
        },
      },
      {
        component: 'RangePicker',
        fieldName: 'tradeTime',
        label: '成交时间',
        componentProps: {
          valueFormat: 'YYYY-MM-DD',
        },
      },
    ],
  },

  gridOptions: {
    border: true,
    height: 700,
    toolbarConfig: { refresh: true, resizable: true },
    pagerConfig: { enabled: true, pageSize: 50 },
    sortConfig: { multiple: true },

    proxyConfig: {
      ajax: {
        query: async ({ page }: any, formValues: any) => {
          loadSummary(formValues);
          isSingleSymbol.value = !formValues.symbol;
          return getTradeOrders({
            market: activeMarket.value,
            instrumentType:
              activeMarket.value === 'US' ? usSubTab.value : 'STOCK',
            page: page.currentPage,
            pageSize: page.pageSize,
            symbol: formValues.symbol,
            side: formValues.side,
            startAt: formValues.tradeTime?.[0],
            endAt: formValues.tradeTime?.[1],
          });
        },
      },
    },
  },
});

async function loadSummary(formValues: any = {}) {
  const res = await getTradeOrderSummary({
    market: activeMarket.value,
    instrumentType: activeMarket.value === 'US' ? usSubTab.value : 'STOCK',
    symbol: formValues.symbol,
    startAt: formValues.tradeTime?.[0],
    endAt: formValues.tradeTime?.[1],
  });
  console.log(res);
  // 如果后端还包了一层 { code, data }
  accountSummary.value = res.account || null;
  symbolSummary.value = res.symbol || null;
}
const accountSummary = ref({
  holdingCount: 0,
  orderCount: 0,
  realizedPnl: 0,
  totalFee: 0,
  totalPnl: 0,
});
const symbolSummary = ref({
  avgHoldingPrice: 0,
  currentPrice: 0,
  holdingQty: 0,
  realizedPnl: 0,
  totalPnl: 0,
  unrealizedPnl: 0,
});
/* =======================
 * Symbol options
 * ======================= */
async function loadSymbolOptions() {
  const res = await getTradeSymbolOptions({
    market: activeMarket.value,
    instrumentType: activeMarket.value === 'US' ? usSubTab.value : 'STOCK',
  });

  symbolOptions.value = res.map((i: any) => ({
    value: i.symbol,
    label:
      activeMarket.value === 'HK' ? `${i.symbol}-${i.stockName}` : i.symbol,
  }));
}

/* =======================
 * Tab 切换逻辑
 * ======================= */
function updateColumns() {
  gridApi.setGridOptions({
    columns:
      activeMarket.value === 'US' && usSubTab.value === 'OPTION'
        ? (optionColumns as any)
        : (stockColumns as any),
  });
}

function reloadAll() {
  updateColumns();
  gridApi.reload();
  loadSymbolOptions();
}

/* =======================
 * 同步
 * ======================= */
async function syncData() {
  syncLoading.value = true;
  const res = await syncHistory({ market: activeMarket.value });
  syncLoading.value = false;
  message.success(`已同步 ${res.total} 条记录`);
  reloadAll();
}

/* =======================
 * Watch
 * ======================= */
watch(activeMarket, () => {
  if (activeMarket.value === 'HK') {
    usSubTab.value = 'STOCK';
  }
  reloadAll();
});

watch(usSubTab, () => {
  reloadAll();
});

onMounted(() => {
  updateColumns();
  loadSymbolOptions();
});

const isSingleSymbol = ref(false);
</script>

<template>
  <Page>
    <template #title>
      <Tabs v-model:active-key="activeMarket" type="card">
        <TabPane key="US" tab="美股 (US)">
          <AccountSummaryBar v-if="isSingleSymbol" :summary="accountSummary" />
          <SymbolSummaryBar v-else :summary="symbolSummary" />
        </TabPane>
        <TabPane key="HK" tab="港股 (HK)">
          <AccountSummaryBar v-if="isSingleSymbol" :summary="accountSummary" />
          <SymbolSummaryBar v-else :summary="symbolSummary" />
        </TabPane>

        <template #rightExtra>
          <Button :loading="syncLoading" type="primary" @click="syncData">
            同步 {{ activeMarket }} 数据
          </Button>
        </template>
      </Tabs>
    </template>

    <!-- 仅 US 显示子 Tab -->
    <Tabs
      v-if="activeMarket === 'US'"
      v-model:active-key="usSubTab"
      size="small"
      class="mb-2"
    >
      <TabPane key="STOCK" tab="股票" />
      <TabPane key="OPTION" tab="期权" />
    </Tabs>

    <Grid />
  </Page>
</template>
