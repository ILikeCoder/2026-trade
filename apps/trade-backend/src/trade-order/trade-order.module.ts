import { Module } from '@nestjs/common';
import { TradeOrderController } from './trade-order.controller';
import { TradeOrderService } from './trade-order.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeOrder } from './entities/trade-order.entity';
import { TradeOrderFee } from './entities/trade-order-fee.entity';
import { TradeCashEvent } from './entities/trade-cash-event.entity';
import { TradeFundingRecord } from './entities/trade-funding-record.entity';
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
  controllers: [TradeOrderController],
  providers: [TradeOrderService],
})
export class TradeOrderModule {}
