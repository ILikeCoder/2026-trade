import { IsOptional, IsString, IsNumberString } from 'class-validator';

export class QueryTradeOrderDto {
  @IsOptional()
  @IsNumberString()
  page?: string;

  @IsOptional()
  @IsNumberString()
  pageSize?: string;

  @IsOptional()
  @IsString()
  broker?: string; // 'LONGPORT' | 'TIGER' | 'HSTONG'

  @IsOptional()
  @IsString()
  account?: string; // 'COMBINED' | 'MAIN' | 'SUB'

  @IsOptional()
  @IsString()
  market?: string; // 'ALL' | 'US' | 'HK'

  @IsOptional()
  @IsString()
  instrumentType?: string; // 'STOCK' | 'OPTION' | 'CBBC'

  @IsOptional()
  @IsString()
  side?: string; // 'BUY' | 'SELL'

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @IsString()
  underlyingSymbol?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  startAt?: string; // YYYY-MM-DD or ISO

  @IsOptional()
  @IsString()
  endAt?: string; // YYYY-MM-DD or ISO

  @IsOptional()
  @IsString()
  usdToHkd?: string;

  @IsOptional()
  @IsString()
  includeShortInterest?: string;

  @IsOptional()
  @IsString()
  includeSplitResidual?: string;
}
