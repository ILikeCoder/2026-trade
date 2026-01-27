import { Module } from '@nestjs/common';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TradeOrder } from '../trade-order/entities/trade-order.entity';
import { TradeOrderFee } from '../trade-order/entities/trade-order-fee.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([TradeOrder]), // ✅ 关键
    TypeOrmModule.forFeature([TradeOrderFee]), // ✅ 关键
  ],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
