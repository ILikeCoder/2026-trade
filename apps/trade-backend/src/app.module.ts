import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TradeOrderModule } from './trade-order/trade-order.module';
import { SyncModule } from './sync/sync.module';
import { UserModule } from './user/user.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeOrder } from './trade-order/entities/trade-order.entity';
import { QuoteModule } from './quote/quote.module';
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env', // 👈 明确指定
    }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
      username: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      autoLoadEntities: true,
      synchronize: true,
      // ⭐ 关键配置
      logging: ['query', 'error'], // 或 true
    }),

    TypeOrmModule.forFeature([TradeOrder]),
    TradeOrderModule,
    SyncModule,
    UserModule,
    QuoteModule,
  ],
})
export class AppModule {}
