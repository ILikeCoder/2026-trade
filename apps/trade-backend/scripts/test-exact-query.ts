import 'dotenv/config';
import { DataSource } from 'typeorm';
import { TradeOrder } from '../src/trade-order/entities/trade-order.entity';
import { TradeOrderQueryBuilder } from '../src/trade-order/trade-order.query';
import { buildAccountSummary } from '../src/trade-order/utils';

async function testExactQuery() {
  const dbConfig = {
    type: 'postgres' as any,
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || '5432'),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    entities: ['src/**/*.entity.ts'],
    synchronize: false,
  };

  const AppDataSource = new DataSource(dbConfig);

  try {
    await AppDataSource.initialize();

    const repo = AppDataSource.getRepository(TradeOrder);

    // 精确模拟前端查询：market=US&instrumentType=STOCK
    const query = {
      market: 'US',
      instrumentType: 'STOCK',
    };

    const qb = TradeOrderQueryBuilder.build(repo, query);
    qb.orderBy('o.tradeTime', 'ASC');

    const orders = await qb.getMany();

    console.log('📊 前端精确查询结果\n');
    console.log(
      `查询参数: market=${query.market}&instrumentType=${query.instrumentType}`,
    );
    console.log(`返回订单数: ${orders.length}`);

    // 查看返回的订单都是什么
    console.log('\n订单符号列表:');
    const symbolSet = new Set<string>();
    for (const o of orders) {
      symbolSet.add(o.symbol);
    }
    for (const symbol of Array.from(symbolSet).sort()) {
      const count = orders.filter((o) => o.symbol === symbol).length;
      console.log(`  ${symbol}: ${count} 条`);
    }

    // 计算持仓
    const account = await buildAccountSummary(orders);

    console.log('\n结果:');
    console.log(JSON.stringify(account, null, 2));
  } catch (error) {
    console.error('❌ 错误:', error);
  } finally {
    await AppDataSource.destroy();
  }
}

testExactQuery();
