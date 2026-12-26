import type { Repository } from 'typeorm';
import type { QuoteService } from '../quote/quote.service';
import type { TradeCashEvent } from './entities/trade-cash-event.entity';
import type { TradeFundingRecord } from './entities/trade-funding-record.entity';
import type { TradeOrderFee } from './entities/trade-order-fee.entity';
import { TradeOrder } from './entities/trade-order.entity';
import { TradeOrderService } from './trade-order.service';

jest.mock('../quote/quote.service', () => ({ QuoteService: class {} }));

function order(id: number, quantity: number, price: number, symbol = 'XYZ.US') {
  return Object.assign(new TradeOrder(), {
    id,
    broker: 'LONGPORT' as const,
    accountType: 'MAIN' as const,
    instrumentType: 'STOCK' as const,
    side: quantity > 0 ? 'BUY' : 'SELL',
    quantity,
    price,
    amount: Math.abs(quantity) * price,
    market: 'US',
    symbol,
    underlyingSymbol: symbol,
    tradeTime: new Date(Date.UTC(2026, 0, id)),
  });
}

function mockRepository<T extends TradeOrder | TradeCashEvent>(rows: Partial<T>[]) {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
    getManyAndCount: jest.fn().mockResolvedValue([rows, rows.length]),
  };
  const repo = { createQueryBuilder: () => qb } as unknown as Repository<T>;
  return { repo, qb };
}

function setup(orders: TradeOrder[] = [], events: Partial<TradeCashEvent>[] = []) {
  const { repo, qb } = mockRepository<TradeOrder>(orders);
  const quotes = {
    getQuotes: jest.fn().mockResolvedValue([{ symbol: 'XYZ.US', price: 15 }]),
  };
  const service = new TradeOrderService(
    repo,
    {} as Repository<TradeOrderFee>,
    mockRepository<TradeCashEvent>(events).repo,
    {} as Repository<TradeFundingRecord>,
    quotes as unknown as QuoteService,
  );
  return { service, qb };
}

describe('TradeOrderService', () => {
  it.each([
    ['0', '10', 1, 10],
    ['abc', 'NaN', 1, 50],
    ['-3', '-5', 1, 1],
    ['2.8', '999', 2, 200],
    ['3', '20', 3, 20],
  ] as const)('normalizes page %s and size %s before querying', async (page, pageSize, p, size) => {
    const { service, qb } = setup();
    expect(await service.list({ page, pageSize })).toMatchObject({
      page: p,
      pageSize: size,
    });
    expect(qb.skip).toHaveBeenCalledWith((p - 1) * size);
    expect(qb.take).toHaveBeenCalledWith(size);
  });

  it('does not report an exit on a buy, partial sale, reopened position or offsetting brokers', async () => {
    const buy = order(1, 100, 10);
    const sell = order(2, -100, 12);
    for (const orders of [
      [buy],
      [buy, order(2, -50, 12)],
      [buy, sell, order(3, 25, 11)],
      [buy, { ...sell, broker: 'TIGER' as const }],
      [order(1, -100, 10), order(2, 100, 9)],
    ]) {
      const { service } = setup(orders);
      const { items } = await service.underlyings({ broker: 'ALL' });
      expect(items[0]).toMatchObject({
        currentPrice: 15,
        lastExitPrice: null,
        lastExitTime: null,
        postExitChangePct: null,
      });
    }
  });

  it('distinguishes a genuine final sale from a subsequent cash settlement', async () => {
    const buy = order(1, 100, 10);
    const sell = order(2, -100, 12);
    const closed = await setup([buy, sell]).service.underlyings({});
    expect(closed.items[0]).toMatchObject({
      holdingQty: 0,
      lastExitPrice: 12,
      lastExitTime: sell.tradeTime.toISOString(),
      postExitChangePct: 25,
    });
    const settled = await setup(
      [buy, order(2, -50, 12)],
      [
        {
          eventType: 'SPLIT_RESIDUAL',
          symbol: 'XYZ.US',
          underlyingSymbol: 'XYZ.US',
          eventTime: new Date('2026-01-03T00:00:00Z'),
          closeRemainingPosition: true,
          amount: 400,
        },
      ],
    ).service.underlyings({});
    expect(settled.items[0]).toMatchObject({
      holdingQty: 0,
      lastExitPrice: null,
      postExitChangePct: null,
    });
  });

  it('excludes flat underlyings from the win rate denominator', async () => {
    const { service } = setup([
      order(1, 1, 10),
      order(2, -1, 12),
      order(3, 1, 10, 'LOSS.US'),
      order(4, -1, 8, 'LOSS.US'),
      order(5, 1, 10, 'FLAT.US'),
      order(6, -1, 10, 'FLAT.US'),
    ]);
    expect(await service.underlyings({})).toMatchObject({
      total: 3,
      winCount: 1,
      lossCount: 1,
      winRate: 50,
    });
    expect((await service.underlyings({ search: 'FLAT' })).winRate).toBe(0);
  });

  it('separates short interest by currency and returns converted IPO and SBL totals', async () => {
    const { service } = setup(
      [],
      [
        {
          eventType: 'SHORT_INTEREST',
          symbol: 'ACCOUNT',
          currency: 'USD',
          amount: -2,
        },
        {
          eventType: 'SHORT_INTEREST',
          symbol: 'ACCOUNT',
          currency: 'HKD',
          amount: -7,
        },
        {
          eventType: 'SHORT_INTEREST',
          symbol: 'ACCOUNT',
          currency: 'usd',
          amount: -1,
        },
        { eventType: 'IPO_INTEREST', currency: 'USD', amount: -2 },
        { eventType: 'IPO_INTEREST', currency: 'HKD', amount: -1 },
        { eventType: 'SBL_FEE', currency: 'USD', amount: -3 },
        { eventType: 'SBL_FEE', currency: 'HKD', amount: -2 },
      ],
    );
    const { summary } = await service.interestSummary({ usdToHkd: '7.8' });
    expect(summary.shortInterestBySymbol).toEqual([
      { symbol: 'ACCOUNT', currency: 'HKD', amount: 7, count: 1 },
      { symbol: 'ACCOUNT', currency: 'USD', amount: 3, count: 2 },
    ]);
    expect(summary).toMatchObject({
      shortTotalHkd: 30.4,
      ipoInterestHkd: 1,
      ipoTotalHkd: 16.6,
      sblFeeHkd: 2,
      sblTotalHkd: 25.4,
      totalFinancingHkd: 72.4,
    });
  });
});
