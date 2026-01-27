import { Controller, Get, Query } from '@nestjs/common';
import { SyncService } from './sync.service';

@Controller('sync')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Get('history')
  async syncHistory(@Query('market') market: 'US' | 'HK') {
    return this.syncService.syncHistory({
      market,
    });
  }
}
