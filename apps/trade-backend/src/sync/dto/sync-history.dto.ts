import { IsIn, IsOptional, IsString } from 'class-validator';
import type { BrokerType } from '../../trade-order/entities/trade-order.entity';
import type { SyncMarketParam, SyncMode } from '../sync.utils';

export type SyncAccountParam = 'MAIN' | 'SUB' | 'ALL';

export class SyncHistoryDto {
  @IsOptional()
  @IsIn(['LONGPORT', 'TIGER', 'HSTONG', 'IBKR'])
  broker?: BrokerType;

  @IsOptional()
  @IsIn(['MAIN', 'SUB', 'ALL'])
  account?: SyncAccountParam;

  @IsOptional()
  @IsIn(['US', 'HK', 'ALL'])
  market?: SyncMarketParam;

  @IsOptional()
  @IsIn(['incremental', 'full'])
  mode?: SyncMode;

  @IsOptional()
  @IsString()
  startAt?: string;

  @IsOptional()
  @IsString()
  endAt?: string;
}
