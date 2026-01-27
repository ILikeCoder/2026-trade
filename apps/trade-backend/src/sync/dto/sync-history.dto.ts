import { IsIn } from 'class-validator';

export class SyncHistoryDto {
  @IsIn(['US', 'HK'])
  market!: 'US' | 'HK';
}
