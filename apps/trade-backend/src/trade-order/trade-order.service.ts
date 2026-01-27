import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { TradeOrder } from './entities/trade-order.entity';
import type { Repository } from 'typeorm';
import type { QueryTradeOrderDto } from './dto/query-trade-order.dto';
import { QuoteService } from '../quote/quote.service';
import {
  buildAccountSummary,
  buildSymbolSummary,
  calculatePnlWithShortSupport,
} from './utils';
import { TradeOrderQueryBuilder } from './trade-order.query';
import type { SymbolSummary } from './types';

@Injectable()
export class TradeOrderService {
  constructor(
    @InjectRepository(TradeOrder)
    private readonly repo: Repository<TradeOrder>,

    // 实时行情服务
    private readonly quoteService: QuoteService,
  ) {}

  /**
   * ============================
   * 订单列表（分页 + 查询）
   * ============================
   */
  async list(query: QueryTradeOrderDto) {
    const { page = '1', pageSize = '20' } = query;

    const take = Number(pageSize);
    const skip = (Number(page) - 1) * take;

    const qb = TradeOrderQueryBuilder.build(this.repo, query);

    qb.orderBy('o.tradeTime', 'DESC').skip(skip).take(take);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      total,
      page,
      pageSize,
    };
  }

  /**
   * ======================================
   * 汇总接口（顶部统计栏）
   * ======================================
   */
  async summary(query: QueryTradeOrderDto) {
    const qb = TradeOrderQueryBuilder.build(this.repo, query);
    qb.orderBy('o.tradeTime', 'ASC');

    const orders = await qb.getMany();

    const account = await buildAccountSummary(orders);

    let symbol: SymbolSummary | undefined = {
      /** 股票代码 */
      symbol: '',

      /** 订单数量 */
      orderCount: 0,
      /** 买入金额 */
      buyAmount: 0,
      /** 卖出金额 */
      sellAmount: 0,
      /** 总手续费 */
      totalFee: 0,

      /** 持仓数量 */
      holdingQty: 0,
      /** 持仓成本 */
      holdingCost: 0,
      /** 平均持仓价格 */
      avgHoldingPrice: 0,

      /** 当前价格 */
      currentPrice: 0,
      /** 市值 */
      marketValue: 0,

      /** 已实现盈亏 */
      realizedPnl: 0,
      /** 未实现盈亏 */
      unrealizedPnl: 0,
      /** 总盈亏 */
      totalPnl: 0,
    };

    if (query.symbol) {
      symbol = await buildSymbolSummary(orders, query.symbol);
    }

    return {
      account,
      symbol,
    };
  }

  /**
   * ============================
   * 股票 / 期权下拉选项
   * ============================
   */
  async symbolOptions(query: QueryTradeOrderDto) {
    const qb = TradeOrderQueryBuilder.build(this.repo, query);

    qb.select([
      'o.symbol AS "symbol"',
      'MAX(o.stockName) AS "stockName"', // ⭐ 关键点
    ])
      .groupBy('o.symbol')
      .orderBy('o.symbol', 'ASC');

    return qb.getRawMany();
  }
}
