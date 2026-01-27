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

console.log('📊 =================================');
console.log('📊 所有市场持仓统计');
console.log('📊 =================================\n');

// 按市场分类
const marketMap = new Map<string, any[]>();

for (const o of orders) {
  let market = '未知';
  if (o.symbol.endsWith('.US')) market = '美股';
  else if (o.symbol.endsWith('.HK')) market = '港股';
  else if (o.symbol.includes('C') || o.symbol.includes('P')) market = '期权';

  if (!marketMap.has(market)) {
    marketMap.set(market, []);
  }
  marketMap.get(market)!.push(o);
}

for (const [market, marketOrders] of marketMap.entries()) {
  console.log(`\n${market} (${marketOrders.length} 条订单)`);
  console.log('-'.repeat(50));

  const { holdingMap } = calculatePnlWithShortSupport(marketOrders);

  console.log(`持仓数量: ${holdingMap.size}`);
  for (const [symbol, holding] of holdingMap.entries()) {
    console.log(
      `  ${symbol.padEnd(20)} | qty: ${String(holding.qty).padStart(
        6,
      )} | cost: ${String(holding.cost.toFixed(2)).padStart(10)}`,
    );
  }
}

// 计算总的持仓
console.log('\n\n📊 =================================');
console.log('📊 全部订单的持仓统计（所有市场）');
console.log('📊 =================================\n');

const { holdingMap: allHoldings } = calculatePnlWithShortSupport(orders);
console.log(`总持仓数量: ${allHoldings.size}`);
console.log('\n所有持仓符号：');
for (const [symbol, holding] of allHoldings.entries()) {
  let market = '未知';
  if (symbol.endsWith('.US')) market = '美股';
  else if (symbol.endsWith('.HK')) market = '港股';
  else market = '期权';

  console.log(
    `  ${symbol.padEnd(30)} [${market}] | qty: ${String(holding.qty).padStart(
      6,
    )} | cost: ${String(holding.cost.toFixed(2)).padStart(10)}`,
  );
}
