import { Controller, Get, Query } from '@nestjs/common';
import { TradeOrderService } from './trade-order.service';
import { QueryTradeOrderDto } from './dto/query-trade-order.dto';

@Controller('trade-orders')
export class TradeOrderController {
  constructor(private readonly tradeOrderService: TradeOrderService) {}

  @Get('list')
  async list(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.list(query);
  }
  @Get('summary')
  async summary(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.summary(query);
  }

  @Get('symbol-options')
  async symbolOptions(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.symbolOptions(query);
  }
}
