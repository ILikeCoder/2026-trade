import * as fs from 'fs';
import * as path from 'path';
import { calculatePnlWithShortSupport } from '../src/trade-order/utils';

// 读取最新导出的JSON数据
const fixturesDir = './test/fixtures';
const files = fs
  .readdirSync(fixturesDir)
  .filter((f) => f.startsWith('orders-all-'));
const latestFile = files.sort().reverse()[0];
const dataPath = path.join(fixturesDir, latestFile);
const rawOrders = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));

// 转换为TradeOrder格式
const orders = rawOrders.map((o: any) => ({
  ...o,
  tradeTime: new Date(o.tradeTime),
}));

console.log('📊 美股 STOCK 类型持仓分析\n');

// 筛选美股，改为用 instrumentType 判断而非 symbol
const usOrders = rawOrders.filter((o: any) => o.symbol.endsWith('.US'));

// 统计类型
const stockOrders = usOrders.filter((o: any) => o.instrumentType === 'STOCK');
const optionOrders = usOrders.filter((o: any) => o.instrumentType === 'OPTION');

console.log(`美股总订单: ${usOrders.length}`);
console.log(`  - STOCK: ${stockOrders.length}`);
console.log(`  - OPTION: ${optionOrders.length}`);

// 计算持仓
const { holdingMap: allUsHoldings } = calculatePnlWithShortSupport(usOrders);
const { holdingMap: stockHoldings } = calculatePnlWithShortSupport(stockOrders);

console.log(`\n美股总持仓数: ${allUsHoldings.size}`);
console.log(
  '  - 多头: ' +
    Array.from(allUsHoldings.values()).filter((h) => h.qty > 0).length,
);

console.log(`\n美股 STOCK 持仓数: ${stockHoldings.size}`);
const stockLongCount = Array.from(stockHoldings.values()).filter(
  (h) => h.qty > 0,
).length;
console.log(`  - 多头: ${stockLongCount}`);

console.log('\n所有美股持仓详情：');
for (const [symbol, holding] of allUsHoldings.entries()) {
  // 根据原始数据找到 instrumentType
  const order = rawOrders.find((o: any) => o.symbol === symbol);
  const type = holding.qty > 0 ? '多' : '空';
  const instrumentType = order?.instrumentType || '未知';
  console.log(
    `  [${type}] [${instrumentType}] ${symbol.padEnd(30)} | qty: ${String(
      holding.qty,
    ).padStart(6)}`,
  );
}

console.log('\n美股 STOCK 持仓详情：');
for (const [symbol, holding] of stockHoldings.entries()) {
  const type = holding.qty > 0 ? '多' : '空';
  console.log(
    `  [${type}] ${symbol.padEnd(30)} | qty: ${String(holding.qty).padStart(
      6,
    )}`,
  );
}
