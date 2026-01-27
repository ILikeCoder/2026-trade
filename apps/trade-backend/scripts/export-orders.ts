import 'dotenv/config';
import { DataSource } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { TradeOrder } from '../src/trade-order/entities/trade-order.entity';

/**
 * 导出订单数据为 JSON
 *
 * 使用：
 * npx ts-node scripts/export-orders.ts [symbol]
 *
 * 示例：
 * npx ts-node scripts/export-orders.ts AAPL
 * npx ts-node scripts/export-orders.ts  # 导出所有订单
 */
async function exportOrders() {
  // 读取 .env 配置
  const dbConfig = {
    type: (process.env.DB_TYPE || 'postgres') as any,
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || '5432'),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  };

  // 验证必要的配置
  if (
    !dbConfig.host ||
    !dbConfig.username ||
    !dbConfig.password ||
    !dbConfig.database
  ) {
    console.error('❌ 数据库配置不完整，请检查 .env 文件：');
    console.error('   DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME');
    process.exit(1);
  }

  const AppDataSource = new DataSource({
    ...dbConfig,
    entities: ['src/**/*.entity.ts'],
    synchronize: false,
  });

  try {
    await AppDataSource.initialize();

    const symbol = process.argv[2]; // 命令行参数
    const repo = AppDataSource.getRepository(TradeOrder);

    let query = repo.createQueryBuilder('o').orderBy('o.tradeTime', 'ASC');

    if (symbol) {
      query = query.where('o.symbol = :symbol', { symbol });
      console.log(`📊 导出 ${symbol} 的订单...`);
    } else {
      console.log(`📊 导出所有订单...`);
    }

    const orders = await query.getMany();

    if (orders.length === 0) {
      console.log('⚠️ 没有找到订单数据');
      return;
    }

    // 转换为更简洁的格式
    const data = orders.map((o) => ({
      id: o.id,
      symbol: o.symbol,
      stockName: o.stockName,
      side: o.side,
      quantity: o.quantity,
      price: Number(o.price),
      amount: Number(o.amount),
      feeTotal: o.feeTotal ? Number(o.feeTotal) : 0,
      instrumentType: o.instrumentType,
      tradeTime: o.tradeTime.toISOString(),
    }));

    // 保存为 JSON 文件
    const fileName = symbol
      ? `orders-${symbol}-${Date.now()}.json`
      : `orders-all-${Date.now()}.json`;

    const outputPath = path.join(__dirname, '..', 'test', 'fixtures', fileName);
    const dirPath = path.dirname(outputPath);

    // 创建目录
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }

    fs.writeFileSync(outputPath, JSON.stringify(data, null, 2));

    console.log(`✅ 导出成功！`);
    console.log(`📁 文件位置: ${outputPath}`);
    console.log(`📈 订单数量: ${orders.length}`);
    console.log(`\n📋 数据预览（前3条）:`);
    console.log(JSON.stringify(data.slice(0, 3), null, 2));
  } catch (error) {
    console.error('❌ 导出失败:', error);
  } finally {
    await AppDataSource.destroy();
  }
}

exportOrders();
