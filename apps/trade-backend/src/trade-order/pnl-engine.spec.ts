import type { TradeOrder } from './entities/trade-order.entity';
import type { TradeCashEvent } from './entities/trade-cash-event.entity';
import {
  aggregateByUnderlying,
  buildMarketOverview,
  computeContractSummaries,
} from './pnl-engine';
import {
  computeExactExecutionAmount,
  computeOrderAmount,
  inferUnderlyingSymbol,
  parseCashFlowToEvent,
  roundHalfUp,
} from '../sync/sync.utils';

function makeOrder(partial: Partial<TradeOrder>): TradeOrder {
  return {
    id: 1,
    broker: 'LONGPORT',
    accountType: 'MAIN',
    orderId: '1',
    market: 'US',
    symbol: 'TSLA.US',
    underlyingSymbol: 'TSLA.US',
    stockName: 'Tesla',
    side: 'BUY',
    currency: 'USD',
    quantity: 10,
    price: 100,
    amount: 1000,
    instrumentType: 'STOCK',
    contractMultiplier: 1,
    feeTotal: 1,
    tradeTime: new Date('2026-01-10T10:00:00Z'),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  };
}

function makeCashEvent(partial: Partial<TradeCashEvent>): TradeCashEvent {
  return {
    id: 1,
    broker: 'LONGPORT',
    accountType: 'MAIN',
    eventKey: 'k1',
    market: 'US',
    symbol: 'TSLQ.US',
    underlyingSymbol: 'TSLQ.US',
    eventType: 'DIVIDEND',
    flowName: 'Cash Dividend',
    amount: 10,
    currency: 'USD',
    settledQuantity: null,
    closeRemainingPosition: false,
    description: '',
    eventTime: new Date('2026-01-15T10:00:00Z'),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  };
}

describe('pnl-engine & cashFlow precision', () => {
  it('keeps broker identity and weights all open lots even if the first broker exited', () => {
    const contracts = computeContractSummaries(
      [
        makeOrder({}),
        makeOrder({ id: 2, side: 'SELL', quantity: -10 }),
        makeOrder({ id: 3, broker: 'TIGER' }),
        makeOrder({
          id: 4,
          broker: 'IBKR',
          quantity: 20,
          price: 70,
          amount: 1400,
        }),
      ],
      [
        makeCashEvent({
          broker: 'HSTONG',
          symbol: 'TSLA.US',
          underlyingSymbol: 'TSLA.US',
        }),
      ],
      new Map([['TSLA.US', 120]]),
    );
    expect(contracts.map((c) => c.broker)).toEqual([
      'LONGPORT',
      'TIGER',
      'IBKR',
      'HSTONG',
    ]);
    expect(aggregateByUnderlying(contracts)[0]).toMatchObject({
      holdingQty: 30,
      holdingCost: 2400,
      avgHoldingPrice: 80,
      currentPrice: 120,
    });
  });

  it('fixes HWH 0.01 multi-fill precision and TSLA 439.055 half-up rounding', () => {
    const hwhBuyAmount = computeExactExecutionAmount(
      [
        { price: 6.45, quantity: 277 },
        { price: 6.44, quantity: 21 },
        { price: 6.44, quantity: 1 },
        { price: 6.44, quantity: 1 },
      ],
      1,
    );
    expect(hwhBuyAmount).toBe(1934.77);

    const tslaSellAmount = computeOrderAmount(439.055, 15, 1);
    expect(tslaSellAmount).toBe(6585.83);
    expect(roundHalfUp(6585.825, 2)).toBe(6585.83);

    const contracts = computeContractSummaries(
      [
        makeOrder({
          id: 1,
          symbol: 'HWH.US',
          underlyingSymbol: 'HWH.US',
          side: 'BUY',
          quantity: 300,
          price: 6.4492,
          amount: hwhBuyAmount,
          feeTotal: 2.41,
          tradeTime: new Date('2025-09-02T15:24:21Z'),
        }),
        makeOrder({
          id: 2,
          symbol: 'HWH.US',
          underlyingSymbol: 'HWH.US',
          side: 'SELL',
          quantity: -300,
          price: 6.88,
          amount: 2064,
          feeTotal: 2.46,
          tradeTime: new Date('2025-09-02T15:28:23Z'),
        }),
      ],
      [],
      new Map(),
    );

    expect(contracts[0].realizedPnl).toBe(129.23);
    expect(contracts[0].totalFee).toBe(4.87);
    expect(contracts[0].totalPnl).toBe(124.36);
  });

  it('handles short selling unrealized & realized PnL accurately', () => {
    const openShort = computeContractSummaries(
      [
        makeOrder({
          id: 1,
          symbol: 'TSLA.US',
          side: 'SELL',
          quantity: -10,
          price: 400,
          amount: 4000,
          feeTotal: 1.05,
        }),
      ],
      [],
      new Map([['TSLA.US', 380]]),
    );

    // Short 10 @ 400, now 380 => unrealized profit = +200
    expect(openShort[0].holdingQty).toBe(-10);
    expect(openShort[0].marketValue).toBe(3800);
    expect(openShort[0].unrealizedPnl).toBe(200);
    expect(openShort[0].totalPnl).toBe(198.95);
  });

  it('handles HK CBBC knock-out settlement (57176.HK & 60536.HK) and groups under 1810.HK', () => {
    const orders: TradeOrder[] = [
      makeOrder({
        id: 1,
        market: 'HK',
        currency: 'HKD',
        symbol: '60536.HK',
        underlyingSymbol: '1810.HK',
        stockName: '小米汇丰六乙牛F',
        instrumentType: 'CBBC',
        side: 'BUY',
        quantity: 40000,
        price: 0.037,
        amount: 1480,
        feeTotal: 15.19,
        tradeTime: new Date('2026-09-30T06:08:54Z'),
      }),
    ];

    const cashEvents: TradeCashEvent[] = [
      makeCashEvent({
        id: 1,
        market: 'HK',
        currency: 'HKD',
        symbol: '60536.HK',
        underlyingSymbol: '1810.HK',
        eventType: 'CBBC_SETTLEMENT',
        amount: 112,
        settledQuantity: -40000,
        eventTime: new Date('2026-10-08T03:33:54Z'),
      }),
      makeCashEvent({
        id: 2,
        market: 'HK',
        currency: 'HKD',
        symbol: '60536.HK',
        underlyingSymbol: '1810.HK',
        eventType: 'CORP_ACTION_FEE',
        amount: -33.2,
        eventTime: new Date('2026-10-08T03:33:56Z'),
      }),
    ];

    const contracts = computeContractSummaries(orders, cashEvents, new Map());
    expect(contracts[0].holdingQty).toBe(0);
    expect(contracts[0].realizedPnl).toBe(-1368); // 112 - 1480
    expect(contracts[0].totalFee).toBe(48.39); // 15.19 + 33.20
    expect(contracts[0].totalPnl).toBe(-1416.39);

    const underlyings = aggregateByUnderlying(contracts, cashEvents);
    expect(underlyings).toHaveLength(1);
    expect(underlyings[0].underlyingSymbol).toBe('1810.HK');
    expect(underlyings[0].derivativePnl).toBe(-1416.39);
    expect(underlyings[0].totalPnl).toBe(-1416.39);
  });

  it('handles reverse-split cash residual (CRWG.US) and dividends with withholding tax', () => {
    const orders: TradeOrder[] = [
      makeOrder({
        id: 1,
        symbol: 'CRWG.US',
        underlyingSymbol: 'CRWG.US',
        side: 'BUY',
        quantity: 1,
        price: 9.5,
        amount: 9.5,
        feeTotal: 1,
        tradeTime: new Date('2025-11-06T10:00:00Z'),
      }),
    ];

    const cashEvents: TradeCashEvent[] = [
      makeCashEvent({
        id: 1,
        symbol: 'CRWG.US',
        underlyingSymbol: 'CRWG.US',
        eventType: 'DIVIDEND',
        amount: 360.68,
        eventTime: new Date('2026-01-05T10:06:01Z'),
      }),
      makeCashEvent({
        id: 2,
        symbol: 'CRWG.US',
        underlyingSymbol: 'CRWG.US',
        eventType: 'DIVIDEND_FEE',
        amount: -36.07,
        eventTime: new Date('2026-01-05T10:06:03Z'),
      }),
      makeCashEvent({
        id: 3,
        symbol: 'CRWG.US',
        underlyingSymbol: 'CRWG.US',
        eventType: 'SPLIT_RESIDUAL',
        amount: 6.02,
        closeRemainingPosition: true,
        eventTime: new Date('2026-05-07T03:41:47Z'),
      }),
    ];

    const contracts = computeContractSummaries(orders, cashEvents, new Map());
    expect(contracts[0].holdingQty).toBe(0);
    expect(contracts[0].realizedPnl).toBe(-3.48); // 6.02 - 9.50
    expect(contracts[0].dividendNet).toBe(324.61); // 360.68 - 36.07
    expect(contracts[0].totalPnl).toBe(320.13); // -3.48 + 360.68 - (1 + 36.07)
  });

  it('groups US options under underlying stock and computes market overview', () => {
    expect(inferUnderlyingSymbol('QCOM260612C225000.US')).toBe('QCOM.US');
    expect(inferUnderlyingSymbol('57176.HK', '小米法兴八乙熊R')).toBe('1810.HK');

    const orders: TradeOrder[] = [
      makeOrder({
        id: 1,
        symbol: 'TSLA.US',
        underlyingSymbol: 'TSLA.US',
        side: 'BUY',
        quantity: 10,
        price: 300,
        amount: 3000,
        feeTotal: 1,
      }),
      makeOrder({
        id: 2,
        symbol: 'TSLA.US',
        underlyingSymbol: 'TSLA.US',
        side: 'SELL',
        quantity: -10,
        price: 320,
        amount: 3200,
        feeTotal: 1,
      }),
      makeOrder({
        id: 3,
        symbol: 'TSLA260717C445000.US',
        underlyingSymbol: 'TSLA.US',
        instrumentType: 'OPTION',
        contractMultiplier: 100,
        side: 'BUY',
        quantity: 1,
        price: 5,
        amount: 500,
        feeTotal: 2,
      }),
      makeOrder({
        id: 4,
        symbol: 'TSLA260717C445000.US',
        underlyingSymbol: 'TSLA.US',
        instrumentType: 'OPTION',
        contractMultiplier: 100,
        side: 'SELL',
        quantity: -1,
        price: 3,
        amount: 300,
        feeTotal: 2,
      }),
    ];

    const contracts = computeContractSummaries(orders, [], new Map());
    const underlyings = aggregateByUnderlying(contracts);
    expect(underlyings).toHaveLength(1);
    expect(underlyings[0].stockPnl).toBe(198); // 200 - 2
    expect(underlyings[0].derivativePnl).toBe(-204); // -200 - 4
    expect(underlyings[0].totalPnl).toBe(-6);

    const overview = buildMarketOverview('US', underlyings);
    expect(overview.totalPnl).toBe(-6);
    expect(overview.totalFee).toBe(6);
  });

  it('parses real LongPort cashFlow descriptions accurately', () => {
    const cbbc = parseCashFlowToEvent({
      transactionFlowName: 'Credit Corporate Action Funds',
      businessTime: '2026-07-23T02:53:08+00:00',
      balance: '3744.00',
      currency: 'HKD',
      symbol: null,
      description:
        '#57176.HK SG#XIAMIRP2812R: PAYMENT FOLLOWING MCE ... , Held:2080000',
    });
    expect(cbbc?.symbol).toBe('57176.HK');
    expect(cbbc?.underlyingSymbol).toBe('1810.HK');
    expect(cbbc?.eventType).toBe('CBBC_SETTLEMENT');
    expect(cbbc?.settledQuantity).toBe(-2080000);

    const split = parseCashFlowToEvent({
      transactionFlowName: 'Others',
      businessTime: '2026-05-07T03:41:47+00:00',
      balance: '6.02',
      currency: 'USD',
      symbol: null,
      description:
        'CRWG(US88340C8753) Split 1 for 10 (CRWG, LEVERAGE SHARES 2X CRWV) - cash residual',
    });
    expect(split?.symbol).toBe('CRWG.US');
    expect(split?.eventType).toBe('SPLIT_RESIDUAL');
    expect(split?.closeRemainingPosition).toBe(true);

    const hkDivFee = parseCashFlowToEvent({
      transactionFlowName: 'CO Other FEE',
      businessTime: '2025-10-24T03:04:30+00:00',
      balance: '-30.00',
      currency: 'HKD',
      symbol: null,
      description: 'Handling Fee 03288.HK HAITIAN FLAV',
    });
    expect(hkDivFee?.symbol).toBe('3288.HK');
    expect(hkDivFee?.eventType).toBe('DIVIDEND_FEE');
  });

  it('isolates FIFO cost basis between MAIN and SUB accounts for identical symbols', () => {
    const orders: TradeOrder[] = [
      makeOrder({
        id: 1,
        accountType: 'MAIN',
        symbol: 'TSLA.US',
        underlyingSymbol: 'TSLA.US',
        side: 'BUY',
        quantity: 10,
        price: 200,
        amount: 2000,
        feeTotal: 1,
        tradeTime: new Date('2026-01-01T10:00:00Z'),
      }),
      makeOrder({
        id: 2,
        accountType: 'SUB',
        symbol: 'TSLA.US',
        underlyingSymbol: 'TSLA.US',
        side: 'SELL',
        quantity: -5,
        price: 250,
        amount: 1250,
        feeTotal: 1,
        tradeTime: new Date('2026-01-02T10:00:00Z'),
      }),
      makeOrder({
        id: 3,
        accountType: 'SUB',
        symbol: 'TSLA.US',
        underlyingSymbol: 'TSLA.US',
        side: 'BUY',
        quantity: 5,
        price: 240,
        amount: 1200,
        feeTotal: 1,
        tradeTime: new Date('2026-01-02T11:00:00Z'),
      }),
      makeOrder({
        id: 4,
        accountType: 'MAIN',
        symbol: 'TSLA.US',
        underlyingSymbol: 'TSLA.US',
        side: 'SELL',
        quantity: -10,
        price: 220,
        amount: 2200,
        feeTotal: 1,
        tradeTime: new Date('2026-01-03T10:00:00Z'),
      }),
    ];

    const contracts = computeContractSummaries(orders, [], new Map());
    expect(contracts).toHaveLength(2);
    const mainC = contracts.find((c) => c.accountType === 'MAIN')!;
    const subC = contracts.find((c) => c.accountType === 'SUB')!;
    expect(mainC.holdingQty).toBe(0);
    expect(mainC.realizedPnl).toBe(200); // (220 - 200) * 10
    expect(mainC.totalPnl).toBe(198); // 200 - 2
    expect(subC.holdingQty).toBe(0);
    expect(subC.realizedPnl).toBe(50); // (250 - 240) * 5 short profit
    expect(subC.totalPnl).toBe(48); // 50 - 2

    const underlyings = aggregateByUnderlying(contracts);
    expect(underlyings).toHaveLength(1);
    expect(underlyings[0].totalPnl).toBe(246);
    expect(underlyings[0].contracts).toHaveLength(2);
  });
});
