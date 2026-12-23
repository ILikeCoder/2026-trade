import type { SelectQueryBuilder, Repository } from 'typeorm';
import {
  normalizeBrokerFilter,
  type TradeOrder,
} from './entities/trade-order.entity';
import type { QueryTradeOrderDto } from './dto/query-trade-order.dto';
import { normalizeSymbol } from '../sync/sync.utils';

export function parseStartDate(input?: string): Date | undefined {
  if (!input?.trim()) return undefined;
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T00:00:00.000`);
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function parseEndDate(input?: string): Date | undefined {
  if (!input?.trim()) return undefined;
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T23:59:59.999`);
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export class TradeOrderQueryBuilder {
  static build(
    repo: Repository<TradeOrder>,
    query: QueryTradeOrderDto,
  ): SelectQueryBuilder<TradeOrder> {
    const qb = repo.createQueryBuilder('o');
    const broker = normalizeBrokerFilter(query.broker);
    if (broker !== 'ALL') {
      qb.andWhere('o.broker = :broker', { broker });
    }

    if (query.account === 'MAIN' || query.account === 'SUB') {
      qb.andWhere('o.accountType = :account', { account: query.account });
    }

    if (query.market && query.market !== 'ALL') {
      qb.andWhere('o.market = :market', { market: query.market });
    }

    if (query.instrumentType && query.instrumentType !== 'ALL') {
      qb.andWhere('o.instrumentType = :instrumentType', {
        instrumentType: query.instrumentType,
      });
    }

    if (query.side) {
      qb.andWhere('o.side = :side', { side: query.side });
    }

    const underlying = query.underlyingSymbol?.trim();
    if (underlying) {
      qb.andWhere('o.underlyingSymbol = :underlying', {
        underlying: normalizeSymbol(underlying),
      });
    }

    const symbol = query.symbol?.trim();
    if (symbol) {
      qb.andWhere('o.symbol = :exactSym', {
        exactSym: normalizeSymbol(symbol),
      });
    }

    const search = query.search?.trim();
    if (search) {
      qb.andWhere(
        '(o.symbol ILIKE :kw OR o.underlyingSymbol ILIKE :kw OR o.stockName ILIKE :kw)',
        { kw: `%${search}%` },
      );
    }

    const startDate = parseStartDate(query.startAt);
    if (startDate) {
      qb.andWhere('o.tradeTime >= :startAt', { startAt: startDate });
    }

    const endDate = parseEndDate(query.endAt);
    if (endDate) {
      qb.andWhere('o.tradeTime <= :endAt', { endAt: endDate });
    }

    return qb;
  }
}
