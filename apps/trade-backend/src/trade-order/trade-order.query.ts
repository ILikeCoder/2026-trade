import type { SelectQueryBuilder, Repository } from 'typeorm';
import type { TradeOrder } from './entities/trade-order.entity';
import type { QueryTradeOrderDto } from './dto/query-trade-order.dto';

export class TradeOrderQueryBuilder {
  static build(
    repo: Repository<TradeOrder>,
    query: QueryTradeOrderDto,
  ): SelectQueryBuilder<TradeOrder> {
    const qb = repo.createQueryBuilder('o');

    /** market：必传 → 用 where */
    qb.where('o.market = :market', { market: query.market });

    /** 股票 / 期权 */
    if (query.instrumentType) {
      qb.andWhere('o.instrumentType = :instrumentType', {
        instrumentType: query.instrumentType,
      });
    }

    /** 买 / 卖 */
    if (query.side) {
      qb.andWhere('o.side = :side', { side: query.side });
    }

    /** 股票代码 / 名称 模糊 */
    const symbol = query.symbol?.trim();
    if (symbol) {
      qb.andWhere('(o.symbol ILIKE :kw OR o.stockName ILIKE :kw)', {
        kw: `%${symbol}%`,
      });
    }

    /** 成交时间区间 */
    if (query.startAt) {
      qb.andWhere('o.tradeTime >= :startAt', {
        startAt: new Date(query.startAt),
      });
    }

    if (query.endAt) {
      qb.andWhere('o.tradeTime <= :endAt', {
        endAt: new Date(query.endAt),
      });
    }

    return qb;
  }
}
