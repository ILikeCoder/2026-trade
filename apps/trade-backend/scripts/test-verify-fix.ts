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

console.log('📊 验证修复后的结果\n');

buildAccountSummary(orders).then((account) => {
  console.log(JSON.stringify(account, null, 2));
});
