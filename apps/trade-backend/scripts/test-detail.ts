import * as fs from 'fs';
import { calculatePnlWithShortSupport } from '../src/trade-order/utils';

// 读取导出的JSON数据
const dataPath = './test/fixtures/orders-all-1769422814854.json';
const rawOrders = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));

// 转换为TradeOrder格式
const orders = rawOrders.map((o: any) => ({
  ...o,
  tradeTime: new Date(o.tradeTime),
}));

const { holdingMap } = calculatePnlWithShortSupport(orders);

console.log('📊 所有持仓详情（包括空头）\n');
console.log(`总持仓数: ${holdingMap.size}`);
console.log('\n明细：');

for (const [symbol, holding] of holdingMap.entries()) {
  const type = holding.qty > 0 ? '多头' : '空头';
  console.log(
    `[${type}] ${symbol.padEnd(30)} | qty: ${String(holding.qty).padStart(
      8,
    )} | cost: ${String(holding.cost.toFixed(2)).padStart(12)}`,
  );
}

// 只统计多头
const longHoldings = Array.from(holdingMap.values()).filter((h) => h.qty > 0);
console.log(`\n多头持仓数: ${longHoldings.length}`);
for (const h of longHoldings) {
  console.log(`  ${h.symbol.padEnd(30)} | qty: ${String(h.qty).padStart(8)}`);
}
