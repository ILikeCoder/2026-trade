import { generateKeyPairSync } from 'node:crypto';
import type { TradeCashEvent } from './entities/trade-cash-event.entity';
import type { TradeOrder } from './entities/trade-order.entity';
import {
  buildHindsightReview,
  buildRoundTripCampaigns,
} from './hindsight-review';
import { aggregateByUnderlying, computeContractSummaries } from './pnl-engine';
import {
  buildTigerOccOptionSymbol,
  patchTigerLargeIntegers,
  signTigerParams,
} from '../sync/tiger-sync.service';

function makeOrder(partial: Partial<TradeOrder>): TradeOrder {
  return {
    id: 1,
    broker: 'LONGPORT',
    accountType: 'MAIN',
    orderId: 'o1',
    market: 'US',
    symbol: 'BYND.US',
    underlyingSymbol: 'BYND.US',
    stockName: 'Beyond Meat',
    side: 'BUY',
    currency: 'USD',
    quantity: 100,
    price: 10,
    amount: 1000,
    instrumentType: 'STOCK',
    contractMultiplier: 1,
    feeTotal: 2,
    tradeTime: new Date('2026-01-01T10:00:00Z'),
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
    eventKey: 'e1',
    market: 'HK',
    symbol: '57176.HK',
    underlyingSymbol: '1810.HK',
    eventType: 'CBBC_SETTLEMENT',
    flowName: 'Credit Corporate Action Funds',
    amount: 3744,
    currency: 'HKD',
    settledQuantity: -208000,
    closeRemainingPosition: false,
    description: 'MCE settlement',
    eventTime: new Date('2026-07-23T02:53:08Z'),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  };
}

describe('hindsight-review & multi-broker helpers', () => {
  it('isolates concurrent stock campaigns and split residuals by broker and account', () => {
    const orders = [
      makeOrder({}),
      makeOrder({ id: 2, broker: 'TIGER', price: 8, amount: 800 }),
      makeOrder({ id: 3, broker: 'TIGER', accountType: 'SUB' }),
      makeOrder({
        id: 4,
        side: 'SELL',
        quantity: -100,
        price: 11,
        amount: 1100,
      }),
    ];
    const events = [
      makeCashEvent({
        broker: 'TIGER',
        symbol: 'BYND.US',
        underlyingSymbol: 'BYND.US',
        eventType: 'SPLIT_RESIDUAL',
        closeRemainingPosition: true,
        amount: 600,
      }),
    ];
    const contracts = computeContractSummaries(
      orders,
      events,
      new Map([['BYND.US', 10]]),
    );
    const [summary] = aggregateByUnderlying(contracts, events);
    const campaigns = buildRoundTripCampaigns(
      summary,
      contracts,
      orders,
      events,
    );
    expect(campaigns).toHaveLength(3);
    expect(campaigns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          broker: 'LONGPORT',
          status: 'CLOSED',
          netPnl: 96,
          addCount: 0,
        }),
        expect.objectContaining({
          broker: 'TIGER',
          accountType: 'MAIN',
          status: 'CLOSED',
          netPnl: -202,
          tags: expect.arrayContaining(['合股现金清退']),
        }),
        expect.objectContaining({
          broker: 'TIGER',
          accountType: 'SUB',
          status: 'OPEN',
          netPnl: -2,
        }),
      ]),
    );
  });

  it('isolates derivative fills and knock-out tags for identical CBBC symbols', () => {
    const cbbc = makeOrder({
      instrumentType: 'CBBC',
      symbol: '57176.HK',
      underlyingSymbol: '1810.HK',
      market: 'HK',
      currency: 'HKD',
    });
    const orders = [
      cbbc,
      makeOrder({ ...cbbc, id: 2, broker: 'TIGER', quantity: 50, amount: 500 }),
    ];
    const events = [makeCashEvent({ settledQuantity: -100, amount: 200 })];
    const contracts = computeContractSummaries(orders, events, new Map());
    const [summary] = aggregateByUnderlying(contracts, events);
    const campaigns = buildRoundTripCampaigns(
      summary,
      contracts,
      orders,
      events,
    );
    expect(campaigns).toHaveLength(2);
    expect(campaigns.find((c) => c.broker === 'LONGPORT')).toMatchObject({
      status: 'CLOSED',
      maxQty: 100,
      avgEntryPrice: 10,
      tags: expect.arrayContaining(['打靶爆证强赎']),
    });
    expect(campaigns.find((c) => c.broker === 'TIGER')).toMatchObject({
      status: 'OPEN',
      maxQty: 50,
      avgEntryPrice: 10,
      initialCapital: 500,
      tags: expect.not.arrayContaining(['打靶爆证强赎']),
    });
  });

  it('detects averaging down into losers and panic selling before rebound', () => {
    const orders: TradeOrder[] = [
      makeOrder({
        id: 1,
        orderId: '1',
        side: 'BUY',
        quantity: 100,
        price: 10,
        amount: 1000,
        feeTotal: 2,
        tradeTime: new Date('2026-02-01T10:00:00Z'),
      }),
      makeOrder({
        id: 2,
        orderId: '2',
        side: 'BUY',
        quantity: 200,
        price: 8,
        amount: 1600,
        feeTotal: 3,
        tradeTime: new Date('2026-02-02T10:00:00Z'),
      }),
      makeOrder({
        id: 3,
        orderId: '3',
        side: 'BUY',
        quantity: 300,
        price: 6,
        amount: 1800,
        feeTotal: 4,
        tradeTime: new Date('2026-02-03T10:00:00Z'),
      }),
      makeOrder({
        id: 4,
        orderId: '4',
        side: 'SELL',
        quantity: -600,
        price: 5,
        amount: 3000,
        feeTotal: 5,
        tradeTime: new Date('2026-02-05T15:00:00Z'),
      }),
    ];

    const quotes = new Map([['BYND.US', 12]]);
    const contracts = computeContractSummaries(orders, [], quotes);
    const underlyings = aggregateByUnderlying(contracts);
    const summary = underlyings[0]!;
    summary.currentPrice = 12;
    summary.lastExitPrice = 5;
    summary.postExitChangePct = 140;

    const review = buildHindsightReview(summary, contracts, orders, []);
    expect(review.campaigns).toHaveLength(1);
    expect(review.campaigns[0]!.averagingDownCount).toBe(2);
    expect(review.findings.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        'AVERAGING_DOWN_TRAP',
        'PANIC_SOLD_BEFORE_RALLY',
      ]),
    );
    expect(review.whatIfScenarios.length).toBeGreaterThanOrEqual(1);
    expect(review.grade).toMatch(/C|D/);
  });

  it('detects stock profit wiped out by derivative losses and quantifies no-derivative what-if', () => {
    const orders: TradeOrder[] = [
      makeOrder({
        id: 1,
        orderId: 's1',
        market: 'HK',
        currency: 'HKD',
        symbol: '1810.HK',
        underlyingSymbol: '1810.HK',
        stockName: '小米集团-W',
        side: 'BUY',
        quantity: 1000,
        price: 40,
        amount: 40000,
        feeTotal: 50,
      }),
      makeOrder({
        id: 2,
        orderId: 's2',
        market: 'HK',
        currency: 'HKD',
        symbol: '1810.HK',
        underlyingSymbol: '1810.HK',
        stockName: '小米集团-W',
        side: 'SELL',
        quantity: -1000,
        price: 45,
        amount: 45000,
        feeTotal: 50,
      }),
      makeOrder({
        id: 3,
        orderId: 'c1',
        market: 'HK',
        currency: 'HKD',
        symbol: '57176.HK',
        underlyingSymbol: '1810.HK',
        stockName: '小米法兴八乙熊R',
        instrumentType: 'CBBC',
        side: 'BUY',
        quantity: 208000,
        price: 0.25,
        amount: 52000,
        feeTotal: 100,
      }),
    ];
    const events = [
      makeCashEvent({}),
      makeCashEvent({
        id: 2,
        symbol: '1810.HK',
        eventType: 'DIVIDEND',
        amount: 80,
      }),
      makeCashEvent({
        id: 3,
        symbol: '1810.HK',
        eventType: 'DIVIDEND_FEE',
        amount: -5,
      }),
    ];

    const contracts = computeContractSummaries(orders, events, new Map());
    const summary = aggregateByUnderlying(contracts, events)[0]!;
    const review = buildHindsightReview(summary, contracts, orders, events);

    expect(summary.dividendNet).toBe(75);
    expect(summary.stockPnl).toBe(4975);
    expect(summary.derivativePnl).toBeLessThan(-40000);
    expect(review.findings.map((f) => f.id)).toContain(
      'DERIVATIVE_WIPED_STOCK_GAIN',
    );
    const noDeriv = review.whatIfScenarios.find(
      (w) => w.id === 'WHATIF_NO_DERIVATIVES',
    );
    expect(noDeriv).toBeDefined();
    expect(noDeriv!.simulatedPnl).toBe(4975);
    expect(noDeriv!.simulatedPnl).toBe(
      noDeriv!.actualPnl + noDeriv!.deltaAmount,
    );
  });

  it('praises great escape when post-exit price crashes >30%', () => {
    const orders: TradeOrder[] = [
      makeOrder({
        id: 1,
        symbol: 'SMX.US',
        underlyingSymbol: 'SMX.US',
        side: 'BUY',
        quantity: 5,
        price: 295,
        amount: 1475,
        feeTotal: 1,
      }),
      makeOrder({
        id: 2,
        symbol: 'SMX.US',
        underlyingSymbol: 'SMX.US',
        side: 'SELL',
        quantity: -5,
        price: 324,
        amount: 1620,
        feeTotal: 1,
      }),
    ];
    const contracts = computeContractSummaries(orders, [], new Map());
    const summary = aggregateByUnderlying(contracts)[0]!;
    summary.currentPrice = 2.92;
    summary.lastExitPrice = 324;
    summary.postExitChangePct = -99.1;

    const review = buildHindsightReview(summary, contracts, orders, []);
    expect(review.findings.map((f) => f.id)).toContain(
      'GREAT_ESCAPE_BEFORE_CRASH',
    );
    expect(review.score).toBeGreaterThanOrEqual(80);
  });

  it('preserves Tiger 64-bit order IDs, formats OCC options, and signs RSA payloads', () => {
    const rawJson =
      '{"code":0,"data":{"items":[{"id":288686462345789441,"symbol":"TSLA","price":250.5}]}}';
    const parsed = JSON.parse(patchTigerLargeIntegers(rawJson));
    expect(parsed.data.items[0].id).toBe('288686462345789441');
    expect(parsed.data.items[0].price).toBe(250.5);

    expect(
      buildTigerOccOptionSymbol({
        underlying: 'TSLA',
        expiry: '20260717',
        strike: 445,
        right: 'CALL',
      }),
    ).toBe('TSLA260717C445000.US');

    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 1024,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const sig = signTigerParams(
      { tiger_id: '1001', method: 'positions', charset: 'UTF-8' },
      privateKey,
    );
    expect(typeof sig).toBe('string');
    expect(sig.length).toBeGreaterThan(40);
  });
});
