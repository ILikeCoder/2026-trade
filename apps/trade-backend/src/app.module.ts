import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TradeOrderModule } from './trade-order/trade-order.module';
import { SyncModule } from './sync/sync.module';
import { AuthModule } from './auth/auth.module';
import { UserModule } from './user/user.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeOrder } from './trade-order/entities/trade-order.entity';
import { TradeCashEvent } from './trade-order/entities/trade-cash-event.entity';
import { TradeOrderFee } from './trade-order/entities/trade-order-fee.entity';
import { TradeFundingRecord } from './trade-order/entities/trade-funding-record.entity';
import { QuoteModule } from './quote/quote.module';
import { BrokerConfigModule } from './broker-config/broker-config.module';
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

    TypeOrmModule.forFeature([
      TradeOrder,
      TradeOrderFee,
      TradeCashEvent,
      TradeFundingRecord,
    ]),
    TradeOrderModule,
    SyncModule,
    AuthModule,
    UserModule,
    QuoteModule,
    BrokerConfigModule,
  ],
})
export class AppModule {}
