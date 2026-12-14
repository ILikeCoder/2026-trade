/**
 * LongPort 订单详情 → Excel（按市场分 Sheet）
 *
 * node export-order-details-by-market.js
 *
 * 依赖：
 *   npm install longport xlsx dotenv
 *
 * 环境变量：
 *   LONGPORT_APP_KEY
 *   LONGPORT_APP_SECRET
 *   LONGPORT_ACCESS_TOKEN
 */

import { Config, Market, OrderStatus, TradeContext } from 'longport';
import * as XLSX from 'xlsx';

import 'dotenv/config';

function debug(label, data) {
  console.log(`\n==== ${label} ====`, JSON.stringify(data, null, 2));
}

/* =========================
   手续费英文 → 中文映射
========================= */
const FEE_NAME_MAP = {
  Commission: '佣金',
  FRCTransactionLevy: '综合审计跟踪费用',
  PlatformFee: '平台费',
  ClearingFee: '交收费',
  TransactionLevy: '证券交易委员会费',
  TradingFee: '交易活动收费',
  CATFee: '其他交易费用',
};

/* =========================
   时间格式化
   yyyy-MM-dd HH:mm:ss
========================= */
function formatDateTime(date) {
  if (!date) return null;
  const d = new Date(date);
  const pad = (n) => String(n).padStart(2, '0');

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function main() {
  const config = Config.fromEnv();
  const ctx = await TradeContext.new(config);

  const wb = XLSX.utils.book_new();

  // 🔥 两个市场分别处理
  await processMarket(ctx, wb, Market.US, '美股');
  // await processMarket(ctx, wb, Market.HK, "港股");

  XLSX.writeFile(wb, 'longport-order-details.xlsx');
  console.log('✅ 已生成：longport-order-details.xlsx');
}

/* =========================
   单一市场处理
========================= */
async function processMarket(ctx, workbook, market, sheetName) {
  console.log(`📥 拉取 ${sheetName} 订单…`);

  const orders = await ctx.historyOrders({
    symbol: 'TSLA.US',
    startAt: new Date(2025, 0, 1),
    endAt: new Date(2026, 0, 31),
    status: [OrderStatus.Filled, OrderStatus.New],
    market, // 👈 关键参数
  });

  console.log(`📄 ${sheetName} 共 ${orders.length} 笔订单`);

  const rows = [];

  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    console.log(`→ [${sheetName}] ${i + 1}/${orders.length} ${o.orderId}`);

    const detail = await ctx.orderDetail(o.orderId);
    const d = detail.toJSON();
    debug('orderDetail', detail.toJSON());
    rows.push(buildRowFromOrderDetail(d, market));
  }

  if (rows.length === 0) {
    console.log(`⚠️ ${sheetName} 无数据，跳过`);
    return;
  }

  const sheet = XLSX.utils.json_to_sheet(rows);

  // 设置列宽
  sheet['!cols'] = Object.keys(rows[0]).map((key) => {
    if (key.includes('时间')) return { wch: 22 };
    if (key.includes('金额') || key.includes('费用') || key.includes('股票')) return { wch: 18 };
    if (key.includes('订单号')) return { wch: 20 };
    return { wch: 15 };
  });

  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
}

/* =========================
   订单详情 → Excel 行
========================= */
function buildRowFromOrderDetail(d, market) {
  const isBuy = d.side === 'Buy' || d.side === 'BUY';
  const isSell = d.side === 'Sell' || d.side === 'SELL';

  const price = d.executedPrice == null ? null : Number(d.executedPrice);

  let quantity = d.executedQuantity === null ? null : Number(d.executedQuantity);

  // 数量：买入正，卖出负
  if (quantity != null && isSell) {
    quantity = -quantity;
  }

  // 成交金额：买入负，卖出正（与数量相反）
  const amount = price != null && quantity != null ? price * -quantity : null;

  const feeItems =
    d.chargeDetail?.items?.flatMap((group) =>
      group.fees.map((f) => ({
        code: f.code,
        amount: Number(f.amount),
      })),
    ) ?? [];

  const feeSum = (code) =>
    feeItems.filter((f) => f.code === code).reduce((s, f) => s + f.amount, 0);

  const totalFee = d.chargeDetail?.totalAmount == null ? 0 : Number(d.chargeDetail.totalAmount);

  // =========================
  // 🔑 港股 / 美股手续费模型
  // =========================
  const hkFees =
    market === Market.HK
      ? {
          佣金: feeSum('Commission'),
          印花税: feeSum('StampDuty'),
          平台费: feeSum('PlatformFee'),
          交收费: feeSum('ClearingFee'),
          交易征费: feeSum('TransactionLevy'),
          交易费: feeSum('TradingFee'),
          会财局交易征费: feeSum('FRCTransactionLevy'),
          其他交易费用: 0,
        }
      : {
          佣金: 0,
          印花税: 0,
          平台费: 0,
          交收费: 0,
          交易征费: 0,
          交易费: 0,
          会财局交易征费: 0,
          其他交易费用: 0,
        };

  const usFees =
    market === Market.US
      ? {
          佣金: feeSum('Commission'),
          综合审计跟踪费用: feeSum('CATFee'),
          平台费: feeSum('PlatformFee'),
          交收费: feeSum('ClearingFee'),
          证券交易委员会费: feeSum('TradingActivityFee'),
          交易活动收费: feeSum('TradingFee'),
          其他交易费用: 0,
        }
      : {
          佣金: 0,
          综合审计跟踪费用: 0,
          平台费: 0,
          交收费: 0,
          证券交易委员会费: 0,
          交易活动收费: 0,
          其他交易费用: 0,
        };

  return {
    订单号: d.orderId,
    股票名称: d.stockName,
    股票代码: d.symbol,
    买卖方向: isBuy ? '买入' : isSell ? '卖出' : d.side,
    数量: quantity,
    成交价格: price,
    成交金额: amount,
    币种: d.currency,

    // ✅ 分市场手续费列
    ...(market === Market.HK ? hkFees : usFees),

    手续费合计: totalFee,

    下单时间: formatDateTime(d.submittedAt),
    成交时间: formatDateTime(d.updatedAt),
  };
}
/* =========================
   启动
========================= */
main().catch((error) => {
  console.error('❌ 执行失败');
  console.error(error);
});
