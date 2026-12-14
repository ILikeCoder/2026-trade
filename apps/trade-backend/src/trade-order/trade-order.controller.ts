import { Controller, Get, Query } from '@nestjs/common';
import { TradeOrderService } from './trade-order.service';
import { QueryTradeOrderDto } from './dto/query-trade-order.dto';

@Controller('trade-orders')
export class TradeOrderController {
  constructor(private readonly tradeOrderService: TradeOrderService) {}

  @Get('overview')
  async overview(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.overview(query);
  }

  @Get('funding')
  async funding(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.fundingSummary(query);
  }

  @Get('interest')
  async interest(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.interestSummary(query);
  }

  @Get('underlyings')
  async underlyings(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.underlyings(query);
  }

  @Get('underlying-detail')
  async underlyingDetail(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.underlyingDetail(query);
  }

  @Get('list')
  async list(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.list(query);
  }

  @Get('account-summary')
  async accountSummary(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.accountSummary(query);
  }

  @Get('symbol-summary')
  async symbolSummary(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.symbolSummary(query);
  }

  @Get('symbol-options')
  async symbolOptions(@Query() query: QueryTradeOrderDto) {
    return this.tradeOrderService.symbolOptions(query);
  }
}
