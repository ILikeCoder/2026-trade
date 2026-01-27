import 'dotenv/config';
import { DataSource } from 'typeorm';
import { TradeOrder } from '../src/trade-order/entities/trade-order.entity';

async function testMarketValue() {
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

    // 查看所有 market 的值
    const qb = repo.createQueryBuilder('o');
    qb.select(['DISTINCT o.market as market']).orderBy('o.market', 'ASC');

    const markets = await qb.getRawMany();

    console.log('📊 数据库中所有 market 值:\n');
    for (const row of markets) {
      console.log(`  "${row.market}"`);
    }

    // 查看美股的记录数
    const usCount = await repo.count({ where: { market: 'US' } });
    console.log(`\nmarket='US' 的记录数: ${usCount}`);

    // 检查 1810.HK 的 market 值
    const hk1810 = await repo.findOne({
      where: { symbol: '1810.HK' },
    });
    if (hk1810) {
      console.log(`\n1810.HK 的 market 值: "${hk1810.market}"`);
    }
  } catch (error) {
    console.error('❌ 错误:', error);
  } finally {
    await AppDataSource.destroy();
  }
}

testMarketValue();
