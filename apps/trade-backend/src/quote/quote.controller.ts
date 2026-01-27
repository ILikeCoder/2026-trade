import { Controller, Get, Query } from '@nestjs/common';
import { QuoteService } from './quote.service';
@Controller('quotes')
export class QuoteController {
  constructor(private readonly quoteService: QuoteService) {}

  @Get()
  async getQuotes(@Query('symbol') symbol: string) {
    return this.quoteService.getQuote(symbol);
  }
}
