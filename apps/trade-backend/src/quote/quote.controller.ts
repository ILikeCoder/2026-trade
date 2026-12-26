import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { QuoteService } from './quote.service';
@Controller('quotes')
export class QuoteController {
  constructor(private readonly quoteService: QuoteService) {}

  @Get()
  async getQuotes(
    @Query('symbol') symbol?: string,
    @Query('symbols') symbols?: string,
  ) {
    if (typeof symbols === 'string' && symbols.trim()) {
      return this.quoteService.getQuotes(symbols.split(','));
    }

    if (typeof symbol !== 'string' || !symbol.trim()) {
      throw new BadRequestException('symbol or symbols is required');
    }

    return this.quoteService.getQuote(symbol);
  }
}
