// src/trade-order/dto/query-trade-order.dto.ts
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
  market?: string;

  @IsOptional()
  @IsString()
  instrumentType?: string;
  @IsOptional()
  @IsString()
  side?: string;

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @IsString()
  startAt?: string; // YYYY-MM-DD or ISO

  @IsOptional()
  @IsString()
  endAt?: string;
}
