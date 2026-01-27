import * as fs from 'fs';
import { buildAccountSummary } from '../src/trade-order/utils';

// 读取导出的JSON数据
const dataPath = './test/fixtures/orders-all-1769422814854.json';
const rawOrders = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));

// 转换为TradeOrder格式
const orders = rawOrders.map((o: any) => ({
  ...o,
  tradeTime: new Date(o.tradeTime),
}));

console.log('📊 前端调用不同 market 参数的结果\n');

// 1. 调用全部数据（无market过滤）
console.log('=== 调用全部数据（无market过滤）===');
buildAccountSummary(orders).then((account) => {
  console.log(`holdingCount: ${account.holdingCount}`);
  console.log(JSON.stringify(account, null, 2));
});

// 2. 模拟前端传 market=US 过滤
console.log('\n=== 模拟前端传 market=US 过滤 ===');
const usOrders = orders.filter((o: any) => o.symbol.endsWith('.US'));
console.log(`美股订单数: ${usOrders.length}`);
buildAccountSummary(usOrders).then((account) => {
  console.log(`holdingCount: ${account.holdingCount}`);
  console.log(JSON.stringify(account, null, 2));
});

// 3. 模拟前端传 market=HK 过滤
console.log('\n=== 模拟前端传 market=HK 过滤 ===');
const hkOrders = orders.filter((o: any) => o.symbol.endsWith('.HK'));
console.log(`港股订单数: ${hkOrders.length}`);
buildAccountSummary(hkOrders).then((account) => {
  console.log(`holdingCount: ${account.holdingCount}`);
  console.log(JSON.stringify(account, null, 2));
});
