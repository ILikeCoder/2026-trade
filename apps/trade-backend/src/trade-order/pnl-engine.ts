import type {
  AccountType,
  BrokerType,
  InstrumentType,
  TradeOrder,
} from './entities/trade-order.entity';
import type { TradeCashEvent } from './entities/trade-cash-event.entity';
import {
  getContractMultiplier,
  inferInstrumentType,
  inferMarketFromSymbol,
  inferUnderlyingSymbol,
  normalizeSymbol,
  roundHalfUp,
  type SyncMarket,
} from '../sync/sync.utils';

export type QuoteMap = Map<string, number>;

export interface PnlEngineOptions {
  startAt?: Date;
  endAt?: Date;
  includeShortInterest?: boolean;
  includeSplitResidual?: boolean;
}

export interface ContractSummary {
  broker: BrokerType;
  accountType: AccountType;
  symbol: string;
  underlyingSymbol: string;
  stockName: string;
  market: SyncMarket;
  currency: string;
  instrumentType: InstrumentType;
  contractMultiplier: number;

  orderCount: number;
  buyAmount: number;
  sellAmount: number;

  tradeFee: number;
  dividendGross: number;
  dividendFee: number;
  dividendNet: number;
  corpActionFee: number;
  corpActionProceeds: number;
  splitResidualAmount: number;
  shortInterest: number;
  totalFee: number;

  holdingQty: number;
  holdingCost: number;
  avgHoldingPrice: number;
  currentPrice: number;
  marketValue: number;
  quoteUnavailable: boolean;

  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;

  lastTradeTime: string | null;
}

export interface UnderlyingSummary {
  underlyingSymbol: string;
  displayName: string;
  market: SyncMarket;
  currency: string;

  stockOrderCount: number;
  derivativeOrderCount: number;
  orderCount: number;
  cashEventCount: number;

  buyAmount: number;
  sellAmount: number;

  stockPnl: number;
  derivativePnl: number;
  dividendGross: number;
  dividendFee: number;
  dividendNet: number;
  tradeFee: number;
  corpActionFee: number;
  splitResidualAmount: number;
  totalFee: number;
  shortInterest: number;

  holdingQty: number;
  holdingCost: number;
  avgHoldingPrice: number;
  currentPrice: number;
  marketValue: number;
  lastExitPrice: number | null;
  lastExitTime: string | null;
  postExitChangePct: number | null;
  derivativeOpenCount: number;

  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;

  hasStock: boolean;
  hasDerivatives: boolean;
  derivativeType: 'OPTION' | 'CBBC' | null;
  derivativeContractCount: number;
  lastTradeTime: string | null;

  contracts: ContractSummary[];
}

export interface MarketOverview {
  market: SyncMarket;
  currency: string;
  underlyingCount: number;
  orderCount: number;
  stockOrderCount: number;
  derivativeOrderCount: number;
  openHoldingCount: number;

  buyAmount: number;
  sellAmount: number;

  stockPnl: number;
  derivativePnl: number;
  dividendGross: number;
  dividendFee: number;
  dividendNet: number;
  tradeFee: number;
  corpActionFee: number;
  splitResidualAmount: number;
  totalFee: number;
  shortInterest: number;

  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
}

type Lot = {
  qty: number; // > 0 long, < 0 short
  totalCost: number; // positive total monetary cost
};

type TimelineEvent =
  | {
      kind: 'ORDER';
      timeMs: number;
      sortOrder: number;
      id: number;
      order: TradeOrder;
    }
  | {
      kind: 'CLOSE_CASH';
      timeMs: number;
      sortOrder: number;
      id: number;
      event: TradeCashEvent;
    };

function isInWindow(timeMs: number, startMs?: number, endMs?: number): boolean {
  if (startMs !== undefined && timeMs < startMs) return false;
  if (endMs !== undefined && timeMs > endMs) return false;
  return true;
}

/** FIFO 与战役回放必须共用同一份券商、账户和合约维度。 */
export function contractKey(
  row: Pick<TradeOrder, 'broker' | 'accountType' | 'symbol'>,
): string {
  const account = row.accountType === 'SUB' ? 'SUB' : 'MAIN';
  return `${row.broker || 'LONGPORT'}::${account}::${normalizeSymbol(row.symbol)}`;
}

/**
 * 第一步：仅扫描时间线得出当前仍有净持仓的合约代码，方便上层精准批量拉取行情
 */
export function findOpenContractSymbols(
  orders: TradeOrder[],
  cashEvents: TradeCashEvent[],
  endAt?: Date,
): string[] {
  const contracts = computeContractSummaries(orders, cashEvents, new Map(), {
    endAt,
  });
  return contracts.filter((c) => c.holdingQty !== 0).map((c) => c.symbol);
}

/**
 * 核心纯函数：按单合约（symbol）进行完整历史 FIFO 回放 + 公司行动结算 + 分红/费用聚合
 */
export function computeContractSummaries(
  orders: TradeOrder[],
  cashEvents: TradeCashEvent[],
  quotes: QuoteMap,
  options: PnlEngineOptions = {},
): ContractSummary[] {
  const startMs = options.startAt?.getTime();
  const endMs = options.endAt?.getTime();
  const includeShortInterest = options.includeShortInterest ?? false;
  const includeSplitResidual = options.includeSplitResidual ?? true;

  const ordersByKey = new Map<string, TradeOrder[]>();
  const eventsByKey = new Map<string, TradeCashEvent[]>();
  const allKeys = new Set<string>();

  for (const o of orders) {
    const t = new Date(o.tradeTime).getTime();
    if (endMs !== undefined && t > endMs) continue;
    const key = contractKey(o);
    allKeys.add(key);
    const list = ordersByKey.get(key) ?? [];
    list.push(o);
    ordersByKey.set(key, list);
  }

  for (const ev of cashEvents) {
    const t = new Date(ev.eventTime).getTime();
    if (endMs !== undefined && t > endMs) continue;
    const sym = normalizeSymbol(ev.symbol);
    // 账户级融资利息 / 借股印花税 / 非交易资金项单独统计，不生成虚拟股票标的
    if (
      sym === 'ACCOUNT' ||
      ev.eventType === 'DEBIT_INTEREST' ||
      ev.eventType === 'IPO_INTEREST' ||
      ev.eventType === 'SBL_FEE' ||
      ev.eventType === 'IPO_HANDLING_FEE' ||
      ev.eventType === 'MMF_FLOW' ||
      ev.eventType === 'PROMO_REWARD' ||
      ev.eventType === 'FX_CONVERSION'
    ) {
      continue;
    }
    const key = contractKey(ev);
    allKeys.add(key);
    const list = eventsByKey.get(key) ?? [];
    list.push(ev);
    eventsByKey.set(key, list);
  }

  const results: ContractSummary[] = [];

  for (const compositeKey of allKeys) {
    const [broker, accountType, symbol] = compositeKey.split('::') as [
      BrokerType,
      AccountType,
      string,
    ];
    const symOrders = ordersByKey.get(compositeKey) ?? [];
    const symEvents = eventsByKey.get(compositeKey) ?? [];

    const firstOrder = symOrders[0];
    const firstEvent = symEvents[0];
    const stockName = firstOrder?.stockName ?? symbol;
    const market =
      (firstOrder?.market as SyncMarket) ??
      (firstEvent?.market as SyncMarket) ??
      inferMarketFromSymbol(symbol);
    const currency =
      firstOrder?.currency ??
      firstEvent?.currency ??
      (market === 'HK' ? 'HKD' : 'USD');
    const instrumentType =
      firstOrder?.instrumentType ?? inferInstrumentType(symbol, stockName);
    const underlyingSymbol =
      firstOrder?.underlyingSymbol ??
      firstEvent?.underlyingSymbol ??
      inferUnderlyingSymbol(symbol, stockName, instrumentType);
    const contractMultiplier =
      firstOrder?.contractMultiplier || getContractMultiplier(instrumentType);

    // 构建时间线（订单 + 清仓类公司行动事件）
    const timeline: TimelineEvent[] = [];
    for (const o of symOrders) {
      timeline.push({
        kind: 'ORDER',
        timeMs: new Date(o.tradeTime).getTime(),
        sortOrder: 0,
        id: o.id ?? 0,
        order: o,
      });
    }
    for (const ev of symEvents) {
      if (
        ev.eventType === 'CBBC_SETTLEMENT' ||
        ev.eventType === 'SPLIT_RESIDUAL'
      ) {
        timeline.push({
          kind: 'CLOSE_CASH',
          timeMs: new Date(ev.eventTime).getTime(),
          sortOrder: 1,
          id: ev.id ?? 0,
          event: ev,
        });
      }
    }

    timeline.sort(
      (a, b) =>
        a.timeMs - b.timeMs || a.sortOrder - b.sortOrder || a.id - b.id,
    );

    const lots: Lot[] = [];
    let orderCount = 0;
    let buyAmount = 0;
    let sellAmount = 0;
    let tradeFee = 0;
    let realizedPnl = 0;
    let corpActionProceeds = 0;
    let splitResidualAmount = 0;
    let lastTradeTimeMs: number | null = null;

    for (const item of timeline) {
      const inWin = isInWindow(item.timeMs, startMs, endMs);

      if (item.kind === 'ORDER') {
        const o = item.order;
        const signedQty = Number(o.quantity);
        if (signedQty === 0) continue;

        const absAmount = Math.abs(Number(o.amount));
        const fee = Number(o.feeTotal ?? 0);

        if (inWin) {
          orderCount++;
          if (signedQty > 0) {
            buyAmount += absAmount;
          } else {
            sellAmount += absAmount;
          }
          tradeFee += fee;
          if (lastTradeTimeMs === null || item.timeMs > lastTradeTimeMs) {
            lastTradeTimeMs = item.timeMs;
          }
        }

        let remainQty = signedQty;
        let remainAmount = absAmount;

        while (remainQty !== 0 && lots.length > 0) {
          const head = lots[0];
          if (Math.sign(head.qty) === Math.sign(remainQty)) {
            break;
          }

          const headAbsQty = Math.abs(head.qty);
          const remainAbsQty = Math.abs(remainQty);
          const matchedQty = Math.min(headAbsQty, remainAbsQty);

          const headMatchedCost =
            matchedQty === headAbsQty
              ? head.totalCost
              : (head.totalCost * matchedQty) / headAbsQty;
          const closeMatchedAmount =
            matchedQty === remainAbsQty
              ? remainAmount
              : (remainAmount * matchedQty) / remainAbsQty;

          const pnlDelta =
            head.qty > 0
              ? closeMatchedAmount - headMatchedCost
              : headMatchedCost - closeMatchedAmount;

          if (inWin) {
            realizedPnl += pnlDelta;
          }

          head.qty += matchedQty * Math.sign(remainQty);
          head.totalCost -= headMatchedCost;
          remainQty -= matchedQty * Math.sign(remainQty);
          remainAmount -= closeMatchedAmount;

          if (head.qty === 0) {
            lots.shift();
          }
        }

        if (remainQty !== 0) {
          lots.push({ qty: remainQty, totalCost: remainAmount });
        }
      } else {
        // CLOSE_CASH: CBBC_SETTLEMENT / SPLIT_RESIDUAL
        const ev = item.event;
        const rawProceeds = Number(ev.amount);
        const isSplitResidual = ev.eventType === 'SPLIT_RESIDUAL';
        const effectiveProceeds =
          isSplitResidual && !includeSplitResidual ? 0 : rawProceeds;

        if (inWin) {
          if (isSplitResidual) {
            splitResidualAmount += rawProceeds;
          }
          corpActionProceeds += effectiveProceeds;
          if (lastTradeTimeMs === null || item.timeMs > lastTradeTimeMs) {
            lastTradeTimeMs = item.timeMs;
          }
        }

        const totalOpenQty = lots.reduce((s, l) => s + l.qty, 0);
        if (totalOpenQty === 0) {
          if (inWin) {
            realizedPnl += effectiveProceeds;
          }
          continue;
        }

        if (ev.closeRemainingPosition || ev.settledQuantity == null) {
          const totalOpenCost = lots.reduce((s, l) => s + l.totalCost, 0);
          const pnlDelta =
            totalOpenQty > 0
              ? effectiveProceeds - totalOpenCost
              : totalOpenCost - effectiveProceeds;
          if (inWin) {
            realizedPnl += pnlDelta;
          }
          lots.length = 0;
        } else {
          let remainCloseQty = Math.abs(Number(ev.settledQuantity));
          let remainProceeds = effectiveProceeds;

          while (remainCloseQty > 0 && lots.length > 0) {
            const head = lots[0];
            const headAbsQty = Math.abs(head.qty);
            const matchedQty = Math.min(headAbsQty, remainCloseQty);

            const headMatchedCost =
              matchedQty === headAbsQty
                ? head.totalCost
                : (head.totalCost * matchedQty) / headAbsQty;
            const matchedProceeds =
              matchedQty === remainCloseQty
                ? remainProceeds
                : (remainProceeds * matchedQty) / remainCloseQty;

            const pnlDelta =
              head.qty > 0
                ? matchedProceeds - headMatchedCost
                : headMatchedCost - matchedProceeds;

            if (inWin) {
              realizedPnl += pnlDelta;
            }

            head.qty -= matchedQty * Math.sign(head.qty);
            head.totalCost -= headMatchedCost;
            remainCloseQty -= matchedQty;
            remainProceeds -= matchedProceeds;

            if (head.qty === 0) {
              lots.shift();
            }
          }
        }
      }
    }

    // 汇总非清仓类现金事件（分红、红利税、公司行动费、做空利息）
    let dividendGross = 0;
    let dividendFee = 0;
    let corpActionFee = 0;
    let shortInterest = 0;

    for (const ev of symEvents) {
      const t = new Date(ev.eventTime).getTime();
      if (!isInWindow(t, startMs, endMs)) continue;
      if (lastTradeTimeMs === null || t > lastTradeTimeMs) {
        lastTradeTimeMs = t;
      }

      const amt = Number(ev.amount);
      if (ev.eventType === 'DIVIDEND') {
        dividendGross += amt;
      } else if (ev.eventType === 'DIVIDEND_FEE') {
        dividendFee += Math.abs(amt);
      } else if (ev.eventType === 'CORP_ACTION_FEE') {
        corpActionFee += Math.abs(amt);
      } else if (ev.eventType === 'SHORT_INTEREST') {
        shortInterest += Math.abs(amt);
      }
    }

    // 如果设置了时间窗口，且该合约在窗口内既无交易也无现金事件也无持仓，跳过
    const holdingQty = lots.reduce((s, l) => s + l.qty, 0);
    if (
      startMs !== undefined &&
      orderCount === 0 &&
      dividendGross === 0 &&
      dividendFee === 0 &&
      corpActionFee === 0 &&
      corpActionProceeds === 0 &&
      holdingQty === 0
    ) {
      continue;
    }

    const holdingCostRaw = lots.reduce((s, l) => s + l.totalCost, 0);
    const holdingCost = roundHalfUp(holdingCostRaw, 2);
    const avgHoldingPrice =
      holdingQty !== 0
        ? roundHalfUp(
            holdingCostRaw / (Math.abs(holdingQty) * contractMultiplier),
            4,
          )
        : 0;

    let currentPrice = 0;
    let marketValue = 0;
    let unrealizedPnl = 0;
    let quoteUnavailable = false;

    if (holdingQty !== 0) {
      const q = quotes.get(symbol);
      if (q !== undefined && Number.isFinite(q)) {
        currentPrice = q;
        marketValue = roundHalfUp(
          Math.abs(holdingQty) * currentPrice * contractMultiplier,
          2,
        );
        unrealizedPnl = roundHalfUp(
          holdingQty > 0
            ? marketValue - holdingCostRaw
            : holdingCostRaw - marketValue,
          2,
        );
      } else {
        quoteUnavailable = true;
      }
    }

    const buyAmountR = roundHalfUp(buyAmount, 2);
    const sellAmountR = roundHalfUp(sellAmount, 2);
    const tradeFeeR = roundHalfUp(tradeFee, 2);
    const dividendGrossR = roundHalfUp(dividendGross, 2);
    const dividendFeeR = roundHalfUp(dividendFee, 2);
    const dividendNetR = roundHalfUp(dividendGrossR - dividendFeeR, 2);
    const corpActionFeeR = roundHalfUp(corpActionFee, 2);
    const corpActionProceedsR = roundHalfUp(corpActionProceeds, 2);
    const splitResidualAmountR = roundHalfUp(splitResidualAmount, 2);
    const shortInterestR = roundHalfUp(shortInterest, 2);
    const totalFeeR = roundHalfUp(tradeFeeR + dividendFeeR + corpActionFeeR, 2);
    const realizedPnlR = roundHalfUp(realizedPnl, 2);
    const totalPnlR = roundHalfUp(
      realizedPnlR +
        unrealizedPnl +
        dividendGrossR -
        totalFeeR -
        (includeShortInterest ? shortInterestR : 0),
      2,
    );

    results.push({
      broker,
      accountType,
      symbol,
      underlyingSymbol,
      stockName,
      market,
      currency,
      instrumentType,
      contractMultiplier,
      orderCount,
      buyAmount: buyAmountR,
      sellAmount: sellAmountR,
      tradeFee: tradeFeeR,
      dividendGross: dividendGrossR,
      dividendFee: dividendFeeR,
      dividendNet: dividendNetR,
      corpActionFee: corpActionFeeR,
      corpActionProceeds: corpActionProceedsR,
      splitResidualAmount: splitResidualAmountR,
      shortInterest: shortInterestR,
      totalFee: totalFeeR,
      holdingQty,
      holdingCost,
      avgHoldingPrice,
      currentPrice,
      marketValue,
      quoteUnavailable,
      realizedPnl: realizedPnlR,
      unrealizedPnl,
      totalPnl: totalPnlR,
      lastTradeTime:
        lastTradeTimeMs !== null
          ? new Date(lastTradeTimeMs).toISOString()
          : null,
    });
  }

  return results;
}

const UNDERLYING_FALLBACK_NAMES: Record<string, string> = {
  '1810.HK': '小米集团-W',
};

/**
 * 按正股标的（underlyingSymbol）聚合正股 + 衍生品（期权/牛熊证）+ 分红/公司行动
 */
export function aggregateByUnderlying(
  contracts: ContractSummary[],
  cashEvents: TradeCashEvent[] = [],
): UnderlyingSummary[] {
  const grouped = new Map<string, ContractSummary[]>();
  for (const c of contracts) {
    const key = c.underlyingSymbol;
    const list = grouped.get(key) ?? [];
    list.push(c);
    grouped.set(key, list);
  }

  const cashCountByUnderlying = new Map<string, number>();
  for (const ev of cashEvents) {
    if (ev.eventType === 'SHORT_INTEREST') continue;
    const key = normalizeSymbol(ev.underlyingSymbol);
    cashCountByUnderlying.set(key, (cashCountByUnderlying.get(key) ?? 0) + 1);
  }

  const summaries: UnderlyingSummary[] = [];

  for (const [underlyingSymbol, list] of grouped.entries()) {
    const stockContracts = list.filter((c) => c.instrumentType === 'STOCK');
    const derivativeContracts = list.filter((c) => c.instrumentType !== 'STOCK');
    const primaryStock = stockContracts[0];
    const primary = primaryStock ?? list[0];
    const holdingQty = stockContracts.reduce((s, c) => s + c.holdingQty, 0);
    const holdingCost = roundHalfUp(
      stockContracts.reduce((s, c) => s + c.holdingCost, 0),
      2,
    );

    const displayName =
      primaryStock?.stockName ??
      UNDERLYING_FALLBACK_NAMES[underlyingSymbol] ??
      underlyingSymbol.replace(/\.(US|HK)$/i, '');

    const stockOrderCount = stockContracts.reduce(
      (s, c) => s + c.orderCount,
      0,
    );
    const derivativeOrderCount = derivativeContracts.reduce(
      (s, c) => s + c.orderCount,
      0,
    );

    const buyAmount = roundHalfUp(
      list.reduce((s, c) => s + c.buyAmount, 0),
      2,
    );
    const sellAmount = roundHalfUp(
      list.reduce((s, c) => s + c.sellAmount, 0),
      2,
    );
    const stockPnl = roundHalfUp(
      stockContracts.reduce((s, c) => s + c.totalPnl, 0),
      2,
    );
    const derivativePnl = roundHalfUp(
      derivativeContracts.reduce((s, c) => s + c.totalPnl, 0),
      2,
    );
    const dividendGross = roundHalfUp(
      list.reduce((s, c) => s + c.dividendGross, 0),
      2,
    );
    const dividendFee = roundHalfUp(
      list.reduce((s, c) => s + c.dividendFee, 0),
      2,
    );
    const dividendNet = roundHalfUp(dividendGross - dividendFee, 2);
    const tradeFee = roundHalfUp(
      list.reduce((s, c) => s + c.tradeFee, 0),
      2,
    );
    const corpActionFee = roundHalfUp(
      list.reduce((s, c) => s + c.corpActionFee, 0),
      2,
    );
    const splitResidualAmount = roundHalfUp(
      list.reduce((s, c) => s + c.splitResidualAmount, 0),
      2,
    );
    const totalFee = roundHalfUp(
      list.reduce((s, c) => s + c.totalFee, 0),
      2,
    );
    const shortInterest = roundHalfUp(
      list.reduce((s, c) => s + c.shortInterest, 0),
      2,
    );
    const realizedPnl = roundHalfUp(
      list.reduce((s, c) => s + c.realizedPnl, 0),
      2,
    );
    const unrealizedPnl = roundHalfUp(
      list.reduce((s, c) => s + c.unrealizedPnl, 0),
      2,
    );
    const totalPnl = roundHalfUp(
      list.reduce((s, c) => s + c.totalPnl, 0),
      2,
    );

    const lastTimes = list
      .map((c) => (c.lastTradeTime ? new Date(c.lastTradeTime).getTime() : 0))
      .filter((t) => t > 0);
    const lastTradeTime =
      lastTimes.length > 0
        ? new Date(Math.max(...lastTimes)).toISOString()
        : null;

    const derivativeType =
      derivativeContracts.length > 0
        ? (derivativeContracts[0].instrumentType as 'OPTION' | 'CBBC')
        : null;

    const sortedContracts = [...list].sort((a, b) => {
      if (a.instrumentType === 'STOCK' && b.instrumentType !== 'STOCK') {
        return -1;
      }
      if (a.instrumentType !== 'STOCK' && b.instrumentType === 'STOCK') {
        return 1;
      }
      return Math.abs(b.totalPnl) - Math.abs(a.totalPnl);
    });

    summaries.push({
      underlyingSymbol,
      displayName,
      market: primary.market,
      currency: primary.currency,
      stockOrderCount,
      derivativeOrderCount,
      orderCount: stockOrderCount + derivativeOrderCount,
      cashEventCount: cashCountByUnderlying.get(underlyingSymbol) ?? 0,
      buyAmount,
      sellAmount,
      stockPnl,
      derivativePnl,
      dividendGross,
      dividendFee,
      dividendNet,
      tradeFee,
      corpActionFee,
      splitResidualAmount,
      totalFee,
      shortInterest,
      holdingQty,
      holdingCost,
      avgHoldingPrice:
        holdingQty !== 0 ? roundHalfUp(holdingCost / Math.abs(holdingQty), 4) : 0,
      currentPrice:
        stockContracts.find((c) => c.currentPrice > 0)?.currentPrice ?? 0,
      marketValue: roundHalfUp(
        stockContracts.reduce((s, c) => s + c.marketValue, 0),
        2,
      ),
      lastExitPrice: null,
      lastExitTime: null,
      postExitChangePct: null,
      derivativeOpenCount: derivativeContracts.filter(
        (c) => c.holdingQty !== 0,
      ).length,
      realizedPnl,
      unrealizedPnl,
      totalPnl,
      hasStock: stockOrderCount > 0,
      hasDerivatives: derivativeContracts.length > 0,
      derivativeType,
      derivativeContractCount: derivativeContracts.length,
      lastTradeTime,
      contracts: sortedContracts,
    });
  }

  return summaries;
}

export function buildMarketOverview(
  market: SyncMarket,
  underlyings: UnderlyingSummary[],
): MarketOverview {
  const list = underlyings.filter((u) => u.market === market);
  const currency = market === 'HK' ? 'HKD' : 'USD';

  return {
    market,
    currency,
    underlyingCount: list.length,
    orderCount: list.reduce((s, u) => s + u.orderCount, 0),
    stockOrderCount: list.reduce((s, u) => s + u.stockOrderCount, 0),
    derivativeOrderCount: list.reduce((s, u) => s + u.derivativeOrderCount, 0),
    openHoldingCount: list.reduce(
      (s, u) =>
        s + (u.holdingQty !== 0 ? 1 : 0) + u.derivativeOpenCount,
      0,
    ),
    buyAmount: roundHalfUp(
      list.reduce((s, u) => s + u.buyAmount, 0),
      2,
    ),
    sellAmount: roundHalfUp(
      list.reduce((s, u) => s + u.sellAmount, 0),
      2,
    ),
    stockPnl: roundHalfUp(
      list.reduce((s, u) => s + u.stockPnl, 0),
      2,
    ),
    derivativePnl: roundHalfUp(
      list.reduce((s, u) => s + u.derivativePnl, 0),
      2,
    ),
    dividendGross: roundHalfUp(
      list.reduce((s, u) => s + u.dividendGross, 0),
      2,
    ),
    dividendFee: roundHalfUp(
      list.reduce((s, u) => s + u.dividendFee, 0),
      2,
    ),
    dividendNet: roundHalfUp(
      list.reduce((s, u) => s + u.dividendNet, 0),
      2,
    ),
    tradeFee: roundHalfUp(
      list.reduce((s, u) => s + u.tradeFee, 0),
      2,
    ),
    corpActionFee: roundHalfUp(
      list.reduce((s, u) => s + u.corpActionFee, 0),
      2,
    ),
    splitResidualAmount: roundHalfUp(
      list.reduce((s, u) => s + u.splitResidualAmount, 0),
      2,
    ),
    totalFee: roundHalfUp(
      list.reduce((s, u) => s + u.totalFee, 0),
      2,
    ),
    shortInterest: roundHalfUp(
      list.reduce((s, u) => s + u.shortInterest, 0),
      2,
    ),
    realizedPnl: roundHalfUp(
      list.reduce((s, u) => s + u.realizedPnl, 0),
      2,
    ),
    unrealizedPnl: roundHalfUp(
      list.reduce((s, u) => s + u.unrealizedPnl, 0),
      2,
    ),
    totalPnl: roundHalfUp(
      list.reduce((s, u) => s + u.totalPnl, 0),
      2,
    ),
  };
}
