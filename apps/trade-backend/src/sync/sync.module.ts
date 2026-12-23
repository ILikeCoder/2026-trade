import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QuoteModule } from '../quote/quote.module';
import { TradeCashEvent } from '../trade-order/entities/trade-cash-event.entity';
import { TradeFundingRecord } from '../trade-order/entities/trade-funding-record.entity';
import { TradeOrderFee } from '../trade-order/entities/trade-order-fee.entity';
import { TradeOrder } from '../trade-order/entities/trade-order.entity';
import { HstongSyncService } from './hstong-sync.service';
import { IbkrSyncService } from './ibkr-sync.service';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { TigerSyncService } from './tiger-sync.service';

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
  providers: [SyncService, TigerSyncService, HstongSyncService, IbkrSyncService],
})
export class SyncModule {}
