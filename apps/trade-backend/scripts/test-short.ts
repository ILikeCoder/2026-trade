import * as fs from 'fs';

// 读取导出的JSON数据
const dataPath = './test/fixtures/orders-all-1769422814854.json';
const rawOrders = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));

// 转换为TradeOrder格式
const orders = rawOrders.map((o: any) => ({
  ...o,
  tradeTime: new Date(o.tradeTime),
}));

console.log('📊 检查异常持仓：6693.HK 和 3750.HK\n');

// 检查 6693.HK
console.log('=== 6693.HK 订单序列 ===');
const orders6693 = orders.filter((o: any) => o.symbol === '6693.HK');
console.log(`总订单数: ${orders6693.length}`);
let qty6693 = 0;
for (const o of orders6693) {
  qty6693 += o.quantity;
  console.log(
    `${o.side.padEnd(4)} | qty: ${String(o.quantity).padStart(
      6,
    )} | price: ${String(o.price).padStart(8)} | time: ${
      o.tradeTime.toISOString().split('T')[0]
    } | 累计: ${qty6693}`,
  );
}

// 检查 3750.HK
console.log('\n=== 3750.HK 订单序列 ===');
const orders3750 = orders.filter((o: any) => o.symbol === '3750.HK');
console.log(`总订单数: ${orders3750.length}`);
let qty3750 = 0;
for (const o of orders3750) {
  qty3750 += o.quantity;
  console.log(
    `${o.side.padEnd(4)} | qty: ${String(o.quantity).padStart(
      6,
    )} | price: ${String(o.price).padStart(8)} | time: ${
      o.tradeTime.toISOString().split('T')[0]
    } | 累计: ${qty3750}`,
  );
}
