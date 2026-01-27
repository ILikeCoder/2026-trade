import * as fs from 'fs';
import * as path from 'path';

// 读取最新导出的JSON数据
const fixturesDir = './test/fixtures';
const files = fs
  .readdirSync(fixturesDir)
  .filter((f) => f.startsWith('orders-all-'));
const latestFile = files.sort().reverse()[0];
const dataPath = path.join(fixturesDir, latestFile);
const rawOrders = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));

console.log('📊 检查 CRWG.US 的订单数据\n');

const crwgOrders = rawOrders.filter((o: any) => o.symbol === 'CRWG.US');
console.log(`总订单数: ${crwgOrders.length}`);
console.log('\n订单详情:');

crwgOrders.forEach((o: any, i: number) => {
  console.log(
    `${i + 1}. ${o.side.padEnd(4)} | qty: ${String(o.quantity).padStart(
      6,
    )} | instrumentType: ${o.instrumentType || 'undefined'}`,
  );
});

// 检查所有美股的 instrumentType
console.log('\n\n📊 所有美股 instrumentType 统计\n');

const usOrders = rawOrders.filter((o: any) => o.symbol.endsWith('.US'));
const typeMap = new Map<string, number>();

for (const o of usOrders) {
  const type = o.instrumentType || 'undefined';
  typeMap.set(type, (typeMap.get(type) || 0) + 1);
}

for (const [type, count] of typeMap.entries()) {
  console.log(`${type}: ${count}`);
}
