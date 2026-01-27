import { Module } from '@nestjs/common';
import { TradeOrderController } from './trade-order.controller';
import { TradeOrderService } from './trade-order.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeOrder } from './entities/trade-order.entity';
import { QuoteService } from '../quote/quote.service';

@Module({
  imports: [TypeOrmModule.forFeature([TradeOrder])],
  controllers: [TradeOrderController],
  providers: [TradeOrderService, QuoteService],
})
export class TradeOrderModule {}
