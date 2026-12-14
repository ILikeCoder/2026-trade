import { Controller, Get, Query } from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncHistoryDto } from './dto/sync-history.dto';

@Controller('sync')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Get('history')
  async syncHistory(@Query() query: SyncHistoryDto) {
    return this.syncService.syncHistory({
      account: query.account ?? 'ALL',
      market: query.market ?? 'ALL',
      mode: query.mode ?? 'incremental',
      startAt: query.startAt,
      endAt: query.endAt,
    });
  }

  @Get('cash-events')
  async repairAndSyncCashEvents(@Query('account') account?: 'MAIN' | 'SUB' | 'ALL') {
    return this.syncService.repairHistoricalOrdersAndSyncCashEvents(
      account ?? 'ALL',
    );
  }

  @Get('reconcile')
  async reconcile(@Query('account') account?: 'MAIN' | 'SUB') {
    return this.syncService.reconcilePositions(account ?? 'MAIN');
  }
}
