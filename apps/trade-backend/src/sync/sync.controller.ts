import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { normalizeBroker } from '../trade-order/entities/trade-order.entity';
import { SyncHistoryDto } from './dto/sync-history.dto';
import { HstongSyncService } from './hstong-sync.service';
import { IbkrSyncService } from './ibkr-sync.service';
import { SyncService } from './sync.service';
import { TigerSyncService } from './tiger-sync.service';

class ReconcileDto {
  @IsOptional()
  @IsIn(['LONGPORT', 'TIGER', 'HSTONG', 'IBKR'])
  broker?: string;

  @IsOptional()
  @IsIn(['MAIN', 'SUB'])
  account?: 'MAIN' | 'SUB';
}

@Controller('sync')
export class SyncController {
  constructor(
    private readonly syncService: SyncService,
    private readonly tigerSyncService: TigerSyncService,
    private readonly hstongSyncService: HstongSyncService,
    private readonly ibkrSyncService: IbkrSyncService,
  ) {}

  @Get('brokers-status')
  async getBrokersStatus() {
    const [longport, tiger, hstong, ibkr] = await Promise.all([
      this.syncService.getStatus(),
      this.tigerSyncService.getStatus(),
      this.hstongSyncService.getStatus(),
      this.ibkrSyncService.getStatus(),
    ]);
    return {
      LONGPORT: longport,
      TIGER: tiger,
      HSTONG: hstong,
      IBKR: ibkr,
    };
  }

  @Get('history')
  async syncHistory(@Query() query: SyncHistoryDto) {
    const broker = normalizeBroker(query.broker);
    if (broker === 'TIGER') {
      return this.tigerSyncService.syncHistory({
        market: query.market ?? 'ALL',
        mode: query.mode ?? 'incremental',
        startAt: query.startAt,
        endAt: query.endAt,
      });
    }
    if (broker === 'HSTONG') {
      return this.hstongSyncService.syncHistory({
        market: query.market ?? 'ALL',
        mode: query.mode ?? 'incremental',
        startAt: query.startAt,
        endAt: query.endAt,
      });
    }
    if (broker === 'IBKR') {
      return this.ibkrSyncService.syncHistory();
    }
    return this.syncService.syncHistory({
      account: query.account ?? 'ALL',
      market: query.market ?? 'ALL',
      mode: query.mode ?? 'incremental',
      startAt: query.startAt,
      endAt: query.endAt,
    });
  }

  @Post('hstong/import-excel')
  async importHstongExcel(@Body('folderPath') folderPath?: string) {
    return this.hstongSyncService.importFromExcelFolder(folderPath);
  }

  @Post('ibkr/import-xml')
  async importIbkrXml(@Body('folderPath') folderPath: string) {
    return this.ibkrSyncService.importXmlFolder(folderPath);
  }

  @Get('cash-events')
  async repairAndSyncCashEvents(@Query('account') account?: 'MAIN' | 'SUB' | 'ALL') {
    return this.syncService.repairHistoricalOrdersAndSyncCashEvents(account ?? 'ALL');
  }

  @Get('reconcile')
  async reconcile(@Query() query: ReconcileDto) {
    const broker = normalizeBroker(query.broker);
    if (broker === 'TIGER') {
      return this.tigerSyncService.reconcilePositions();
    }
    if (broker === 'HSTONG') {
      return this.hstongSyncService.reconcilePositions();
    }
    if (broker === 'IBKR') {
      return this.ibkrSyncService.reconcilePositions();
    }
    return this.syncService.reconcilePositions(query.account ?? 'MAIN');
  }
}
