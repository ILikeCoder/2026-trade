import { Module } from '@nestjs/common';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeOrder } from '../trade-order/entities/trade-order.entity';
import { TradeOrderFee } from '../trade-order/entities/trade-order-fee.entity';
import { TradeCashEvent } from '../trade-order/entities/trade-cash-event.entity';
import { TradeFundingRecord } from '../trade-order/entities/trade-funding-record.entity';
import { QuoteModule } from '../quote/quote.module';

@Module({
  imports: [
    QuoteModule,
    TypeOrmModule.forFeature([
      TradeOrder,
      TradeOrderFee,
      TradeCashEvent,
      TradeFundingRecord,
    ]),
  ],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
