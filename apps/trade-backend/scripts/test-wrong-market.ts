import 'dotenv/config';
import { DataSource } from 'typeorm';
import { TradeOrder } from '../src/trade-order/entities/trade-order.entity';

async function testWrongMarket() {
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

    // 找出 market=US 但 symbol 以 .HK 结尾的记录
    const wrongRecords = await repo
      .createQueryBuilder('o')
      .where("o.market = 'US'")
      .andWhere("o.symbol LIKE '%.HK'")
      .getMany();

    console.log('📊 数据错误：market=US 但应该是 HK 的记录\n');
    console.log(`总数: ${wrongRecords.length}\n`);

    const symbolMap = new Map<string, number>();
    for (const o of wrongRecords) {
      symbolMap.set(o.symbol, (symbolMap.get(o.symbol) || 0) + 1);
    }

    console.log('符号列表:');
    for (const [symbol, count] of symbolMap.entries()) {
      console.log(`  ${symbol}: ${count} 条`);
    }
  } catch (error) {
    console.error('❌ 错误:', error);
  } finally {
    await AppDataSource.destroy();
  }
}

testWrongMarket();
