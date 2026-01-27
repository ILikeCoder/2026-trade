import * as fs from 'fs';
import { calculatePnlWithShortSupport } from '../src/trade-order/utils';

// 读取导出的JSON数据
const dataPath = './test/fixtures/orders-all-1769422814854.json';
const rawOrders = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));

// 转换为TradeOrder格式（至少包含需要的字段）
const orders = rawOrders.map((o: any) => ({
  ...o,
  tradeTime: new Date(o.tradeTime),
}));

// 筛选美股订单（symbol以.US结尾）
const usOrders = orders.filter((o: any) => o.symbol.endsWith('.US'));

console.log('📊 =================================');
console.log('📊 美股订单数据统计');
console.log('📊 =================================\n');

console.log(`总订单数: ${usOrders.length}`);
console.log('\n📋 美股订单详情：');
usOrders.forEach((o: any) => {
  console.log(
    `${o.symbol.padEnd(10)} | ${o.side.padEnd(4)} | qty: ${String(
      o.quantity,
    ).padStart(5)} | price: ${String(o.price).padStart(8)} | time: ${
      o.tradeTime.toISOString().split('T')[0]
    }`,
  );
});

// 运行计算函数
console.log('\n\n📊 =================================');
console.log('📊 计算持仓结果');
console.log('📊 =================================\n');

const { realizedPnl, holdingMap } = calculatePnlWithShortSupport(usOrders);

console.log(`已实现盈亏: ${realizedPnl}`);
console.log(`\n当前持仓数量: ${holdingMap.size}`);
console.log('\n持仓明细：');

for (const [symbol, holding] of holdingMap.entries()) {
  console.log(
    `${symbol.padEnd(10)} | qty: ${String(holding.qty).padStart(
      6,
    )} | cost: ${String(holding.cost.toFixed(2)).padStart(
      10,
    )} | avgPrice: ${holding.avgPrice.toFixed(2)}`,
  );
}

// 验证：检查是否有qty为0的情况
console.log('\n\n🔍 问题诊断：');
console.log(`持仓数量应该是 4, 实际返回: ${holdingMap.size}`);

if (holdingMap.size > 4) {
  console.log('\n❌ 发现问题：持仓多出了！');
  console.log('检查是否存在已完全平仓（qty=0）但仍在holdingMap中的symbol...\n');

  // 检查是否有数量为0的持仓
  for (const [symbol, holding] of holdingMap.entries()) {
    if (holding.qty === 0) {
      console.log(`⚠️ 发现异常：${symbol} 的 qty 为 0，但仍在 holdingMap 中！`);
    }
  }
}

// 打印完整的holdingMap用于后续分析
console.log('\n📄 完整holdingMap数据：');
console.log(JSON.stringify(Array.from(holdingMap.entries()), null, 2));
