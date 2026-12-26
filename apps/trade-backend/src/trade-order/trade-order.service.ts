import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  normalizeBrokerFilter,
  TradeOrder,
  type BrokerFilterType,
} from './entities/trade-order.entity';
import { TradeOrderFee } from './entities/trade-order-fee.entity';
import { TradeCashEvent } from './entities/trade-cash-event.entity';
import { TradeFundingRecord } from './entities/trade-funding-record.entity';
import type { QueryTradeOrderDto } from './dto/query-trade-order.dto';
import { QuoteService } from '../quote/quote.service';
import {
  parseEndDate,
  parseStartDate,
  TradeOrderQueryBuilder,
} from './trade-order.query';
import {
  aggregateByUnderlying,
  buildMarketOverview,
  computeContractSummaries,
  findOpenContractSymbols,
  type QuoteMap,
  type UnderlyingSummary,
} from './pnl-engine';
import { buildHindsightReview } from './hindsight-review';
import {
  normalizeSymbol,
  roundHalfUp,
  type SyncMarket,
} from '../sync/sync.utils';

const DEFAULT_USD_TO_HKD = 7.78;

@Injectable()
export class TradeOrderService {
  private readonly logger = new Logger(TradeOrderService.name);

  constructor(
    @InjectRepository(TradeOrder)
    private readonly repo: Repository<TradeOrder>,

    @InjectRepository(TradeOrderFee)
    private readonly feeRepo: Repository<TradeOrderFee>,

    @InjectRepository(TradeCashEvent)
    private readonly cashEventRepo: Repository<TradeCashEvent>,

    @InjectRepository(TradeFundingRecord)
    private readonly fundingRepo: Repository<TradeFundingRecord>,

    private readonly quoteService: QuoteService,
  ) {}

  /* ============================
     安全逐只/批量获取行情（单只失败不拖垮全局）
  ============================ */
  private async fetchQuotesSafely(symbols: string[]): Promise<QuoteMap> {
    const map: QuoteMap = new Map();
    if (symbols.length === 0) return map;

    try {
      const list = await this.quoteService.getQuotes(symbols);
      for (const q of list) {
        map.set(normalizeSymbol(q.symbol), q.price);
      }
      return map;
    } catch (batchErr) {
      this.logger.warn(
        `Batch quote failed for [${symbols.join(',')}], falling back to per-symbol quotes: ${
          batchErr instanceof Error ? batchErr.message : String(batchErr)
        }`,
      );
    }

    for (const sym of symbols) {
      try {
        const q = await this.quoteService.getQuote(sym);
        map.set(normalizeSymbol(q.symbol), q.price);
      } catch (err) {
        this.logger.warn(
          `Quote unavailable for ${sym}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return map;
  }

  /* ============================
     通用数据装载与核心回放
  ============================ */
  private async loadAndComputeUnderlyings(query: QueryTradeOrderDto): Promise<{
    underlyings: UnderlyingSummary[];
    allOrders: TradeOrder[];
    allCashEvents: TradeCashEvent[];
    startDate?: Date;
    endDate?: Date;
  }> {
    const startDate = parseStartDate(query.startAt);
    const endDate = parseEndDate(query.endAt);
    const includeShortInterest = query.includeShortInterest === 'true';
    const includeSplitResidual = query.includeSplitResidual !== 'false';

    const broker = normalizeBrokerFilter(query.broker);
    const accountFilter =
      query.account === 'MAIN' || query.account === 'SUB'
        ? query.account
        : undefined;

    // 注意：为准确计算期初持仓成本，始终拉取 <= endDate 的完整历史订单做回放
    const orderQb = this.repo.createQueryBuilder('o');
    if (broker !== 'ALL') {
      orderQb.andWhere('o.broker = :broker', { broker });
    }
    if (accountFilter) {
      orderQb.andWhere('o.accountType = :account', { account: accountFilter });
    }
    if (query.market && query.market !== 'ALL') {
      orderQb.andWhere('o.market = :market', { market: query.market });
    }
    if (query.underlyingSymbol?.trim()) {
      orderQb.andWhere('o.underlyingSymbol = :u', {
        u: normalizeSymbol(query.underlyingSymbol),
      });
    }
    if (endDate) {
      orderQb.andWhere('o.tradeTime <= :endAt', { endAt: endDate });
    }
    orderQb.orderBy('o.tradeTime', 'ASC').addOrderBy('o.id', 'ASC');

    const cashQb = this.cashEventRepo.createQueryBuilder('c');
    if (broker !== 'ALL') {
      cashQb.andWhere('c.broker = :broker', { broker });
    }
    if (accountFilter) {
      cashQb.andWhere('c.accountType = :account', { account: accountFilter });
    }
    if (query.market && query.market !== 'ALL') {
      cashQb.andWhere('c.market = :market', { market: query.market });
    }
    if (query.underlyingSymbol?.trim()) {
      cashQb.andWhere('c.underlyingSymbol = :u', {
        u: normalizeSymbol(query.underlyingSymbol),
      });
    }
    if (endDate) {
      cashQb.andWhere('c.eventTime <= :endAt', { endAt: endDate });
    }
    cashQb.orderBy('c.eventTime', 'ASC').addOrderBy('c.id', 'ASC');

    const [allOrders, allCashEvents] = await Promise.all([
      orderQb.getMany(),
      cashQb.getMany(),
    ]);

    const openSymbols = findOpenContractSymbols(
      allOrders,
      allCashEvents,
      endDate,
    );
    const underlyingSymbolsSet = new Set<string>(openSymbols);
    for (const o of allOrders) {
      if (o.underlyingSymbol) {
        underlyingSymbolsSet.add(normalizeSymbol(o.underlyingSymbol));
      }
    }
    const quotes = await this.fetchQuotesSafely(
      Array.from(underlyingSymbolsSet),
    );

    const contracts = computeContractSummaries(allOrders, allCashEvents, quotes, {
      startAt: startDate,
      endAt: endDate,
      includeShortInterest,
      includeSplitResidual,
    });

    let underlyings = aggregateByUnderlying(
      contracts,
      allCashEvents.filter((ev) => {
        const t = new Date(ev.eventTime).getTime();
        if (startDate && t < startDate.getTime()) return false;
        if (endDate && t > endDate.getTime()) return false;
        return true;
      }),
    );

    // 订单已按成交时间和 id 升序排列。只认末笔正股卖出，不能回退到
    // 买入、做空开仓或公司行动清退之前的减仓单。
    const lastStockTrade = new Map<string, TradeOrder>();
    for (const o of allOrders) {
      if (o.instrumentType !== 'STOCK' || !o.underlyingSymbol) continue;
      lastStockTrade.set(normalizeSymbol(o.underlyingSymbol), o);
    }
    for (const ev of allCashEvents) {
      if (ev.eventType !== 'SPLIT_RESIDUAL') continue;
      const symbol = normalizeSymbol(ev.underlyingSymbol);
      const order = lastStockTrade.get(symbol);
      if (order && ev.eventTime >= order.tradeTime) {
        lastStockTrade.delete(symbol);
      }
    }

    for (const u of underlyings) {
      const livePrice = quotes.get(u.underlyingSymbol);
      if (livePrice !== undefined && livePrice > 0) {
        u.currentPrice = livePrice;
      }
      // 不同券商多空相抵时净股数也可能为零，仍非清仓。
      if (u.holdingQty !== 0 || u.contracts.some((c) => c.holdingQty !== 0)) {
        continue;
      }
      const exit = lastStockTrade.get(u.underlyingSymbol);
      if (exit?.side !== 'SELL' || exit.quantity >= 0) continue;
      const price = Number(exit.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      u.lastExitPrice = price;
      u.lastExitTime = new Date(exit.tradeTime).toISOString();
      if (u.currentPrice > 0) {
        u.postExitChangePct = roundHalfUp(
          ((u.currentPrice - price) / price) * 100,
          2,
        );
      }
    }

    // 港股标的名称自动补全为官方中文简称（兜底未翻译的历史或新增记录）
    const hkNeedingCn = underlyings
      .filter((u) => u.market === 'HK' && !/[\u4e00-\u9fff]/.test(u.displayName))
      .map((u) => u.underlyingSymbol);
    if (hkNeedingCn.length > 0) {
      try {
        const cnMap = await this.quoteService.getChineseNames(hkNeedingCn);
        for (const u of underlyings) {
          if (u.market !== 'HK') continue;
          const cn = cnMap.get(u.underlyingSymbol);
          if (cn) {
            u.displayName = cn;
            for (const c of u.contracts) {
              if (c.instrumentType === 'STOCK' && c.symbol === u.underlyingSymbol) {
                c.stockName = cn;
              }
            }
          }
        }
      } catch (err) {
        this.logger.warn(
          `Failed to resolve HK Chinese names: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    // 若指定 search，按代码/名称/子合约过滤
    const kw = query.search?.trim().toLowerCase();
    if (kw) {
      underlyings = underlyings.filter(
        (u) =>
          u.underlyingSymbol.toLowerCase().includes(kw) ||
          u.displayName.toLowerCase().includes(kw) ||
          u.contracts.some(
            (c) =>
              c.symbol.toLowerCase().includes(kw) ||
              c.stockName.toLowerCase().includes(kw),
          ),
      );
    }

    return { underlyings, allOrders, allCashEvents, startDate, endDate };
  }

  /* ============================
     手续费分项汇总
  ============================ */
  private async queryFeeBreakdown(params: {
    broker?: BrokerFilterType;
    account?: string;
    market?: string;
    underlyingSymbol?: string;
    startDate?: Date;
    endDate?: Date;
  }) {
    const broker = params.broker ?? 'LONGPORT';
    const qb = this.feeRepo
      .createQueryBuilder('f')
      .innerJoin(TradeOrder, 'o', 'o.orderId = f.orderId')
      .select('f.market', 'market')
      .addSelect('f.feeCode', 'feeCode')
      .addSelect('MAX(f.feeName)', 'feeName')
      .addSelect('MAX(f.currency)', 'currency')
      .addSelect('COUNT(f.id)', 'count')
      .addSelect('SUM(f.amount)', 'amount');
    if (broker !== 'ALL') {
      qb.andWhere('o.broker = :broker', { broker });
    }

    if (params.account === 'MAIN' || params.account === 'SUB') {
      qb.andWhere('o.accountType = :account', { account: params.account });
    }
    if (params.market && params.market !== 'ALL') {
      qb.andWhere('o.market = :market', { market: params.market });
    }
    if (params.underlyingSymbol?.trim()) {
      qb.andWhere('o.underlyingSymbol = :u', {
        u: normalizeSymbol(params.underlyingSymbol),
      });
    }
    if (params.startDate) {
      qb.andWhere('o.tradeTime >= :startAt', { startAt: params.startDate });
    }
    if (params.endDate) {
      qb.andWhere('o.tradeTime <= :endAt', { endAt: params.endDate });
    }

    const rows = await qb
      .groupBy('f.market')
      .addGroupBy('f.feeCode')
      .having('SUM(f.amount) > 0')
      .orderBy('SUM(f.amount)', 'DESC')
      .getRawMany<{
        market: SyncMarket;
        feeCode: string;
        feeName: string;
        currency: string;
        count: string;
        amount: string;
      }>();

    // 合并公司行动费与红利预扣税到费用构成
    const cashFeeQb = this.cashEventRepo
      .createQueryBuilder('c')
      .select('c.market', 'market')
      .addSelect('c.eventType', 'eventType')
      .addSelect('MAX(c.currency)', 'currency')
      .addSelect('COUNT(c.id)', 'count')
      .addSelect('SUM(ABS(c.amount))', 'amount')
      .where('c.eventType IN (:...types)', {
        types: ['DIVIDEND_FEE', 'CORP_ACTION_FEE'],
      });
    if (broker !== 'ALL') {
      cashFeeQb.andWhere('c.broker = :broker', { broker });
    }

    if (params.account === 'MAIN' || params.account === 'SUB') {
      cashFeeQb.andWhere('c.accountType = :account', {
        account: params.account,
      });
    }
    if (params.market && params.market !== 'ALL') {
      cashFeeQb.andWhere('c.market = :market', { market: params.market });
    }
    if (params.underlyingSymbol?.trim()) {
      cashFeeQb.andWhere('c.underlyingSymbol = :u', {
        u: normalizeSymbol(params.underlyingSymbol),
      });
    }
    if (params.startDate) {
      cashFeeQb.andWhere('c.eventTime >= :startAt', {
        startAt: params.startDate,
      });
    }
    if (params.endDate) {
      cashFeeQb.andWhere('c.eventTime <= :endAt', { endAt: params.endDate });
    }

    const cashFeeRows = await cashFeeQb
      .groupBy('c.market')
      .addGroupBy('c.eventType')
      .getRawMany<{
        market: SyncMarket;
        eventType: string;
        currency: string;
        count: string;
        amount: string;
      }>();

    const items = rows.map((r) => ({
      market: r.market,
      feeCode: r.feeCode,
      feeName: r.feeName,
      currency: r.currency,
      count: Number(r.count),
      amount: roundHalfUp(Number(r.amount), 2),
    }));

    for (const c of cashFeeRows) {
      const amt = roundHalfUp(Number(c.amount), 2);
      if (amt <= 0) continue;
      items.push({
        market: c.market,
        feeCode: c.eventType,
        feeName:
          c.eventType === 'DIVIDEND_FEE' ? '分红税/代收费' : '公司行动/爆证手续费',
        currency: c.currency,
        count: Number(c.count),
        amount: amt,
      });
    }

    items.sort((a, b) => b.amount - a.amount);
    return items;
  }

  /* ============================
     1️⃣ 全市场总览（美股 + 港股 + 汇率折算合计 + 手续费明细）
  ============================ */
  async overview(query: QueryTradeOrderDto) {
    const broker = normalizeBrokerFilter(query.broker);
    const rate = Number(query.usdToHkd) > 0
      ? Number(query.usdToHkd)
      : DEFAULT_USD_TO_HKD;
    const accountParam =
      broker === 'ALL'
        ? 'COMBINED'
        : broker !== 'LONGPORT'
          ? 'MAIN'
          : query.account === 'MAIN' || query.account === 'SUB'
            ? query.account
            : 'COMBINED';

    const [
      { underlyings, startDate, endDate },
      subComputed,
      mainComputed,
    ] = await Promise.all([
      this.loadAndComputeUnderlyings({
        ...query,
        broker,
        account: accountParam,
        market: 'ALL',
      }),
      (broker !== 'LONGPORT' && broker !== 'ALL') || accountParam === 'SUB'
        ? Promise.resolve(null)
        : this.loadAndComputeUnderlyings({
            ...query,
            broker,
            account: 'SUB',
            market: 'ALL',
          }),
      accountParam === 'MAIN'
        ? Promise.resolve(null)
        : accountParam === 'COMBINED'
          ? this.loadAndComputeUnderlyings({
              ...query,
              broker,
              account: 'MAIN',
              market: 'ALL',
            })
          : Promise.resolve(null),
    ]);

    const us = buildMarketOverview('US', underlyings);
    const hk = buildMarketOverview('HK', underlyings);

    const subUnderlyings =
      accountParam === 'SUB' ? underlyings : (subComputed?.underlyings ?? []);
    const subUsOverview = buildMarketOverview('US', subUnderlyings);
    const subHkOverview = buildMarketOverview('HK', subUnderlyings);
    const subTradePnlUsd = roundHalfUp(
      subUsOverview.totalPnl + subHkOverview.totalPnl / rate,
      2,
    );
    const subTradePnlHkd = roundHalfUp(
      subUsOverview.totalPnl * rate + subHkOverview.totalPnl,
      2,
    );

    const mainUnderlyings =
      accountParam === 'MAIN'
        ? underlyings
        : (mainComputed?.underlyings ?? []);
    const mainUsOverview = buildMarketOverview('US', mainUnderlyings);
    const mainHkOverview = buildMarketOverview('HK', mainUnderlyings);
    const mainUnderlyingCount =
      mainUsOverview.underlyingCount + mainHkOverview.underlyingCount;
    const mainTradePnlExactHkd = roundHalfUp(
      mainUsOverview.totalPnl * rate + mainHkOverview.totalPnl,
      2,
    );

    const combinedUsd = {
      currency: 'USD',
      usdToHkd: rate,
      underlyingCount: us.underlyingCount + hk.underlyingCount,
      orderCount: us.orderCount + hk.orderCount,
      stockOrderCount: us.stockOrderCount + hk.stockOrderCount,
      derivativeOrderCount: us.derivativeOrderCount + hk.derivativeOrderCount,
      openHoldingCount: us.openHoldingCount + hk.openHoldingCount,
      stockPnl: roundHalfUp(us.stockPnl + hk.stockPnl / rate, 2),
      derivativePnl: roundHalfUp(us.derivativePnl + hk.derivativePnl / rate, 2),
      dividendNet: roundHalfUp(us.dividendNet + hk.dividendNet / rate, 2),
      totalFee: roundHalfUp(us.totalFee + hk.totalFee / rate, 2),
      shortInterest: roundHalfUp(us.shortInterest + hk.shortInterest / rate, 2),
      realizedPnl: roundHalfUp(us.realizedPnl + hk.realizedPnl / rate, 2),
      unrealizedPnl: roundHalfUp(us.unrealizedPnl + hk.unrealizedPnl / rate, 2),
      totalPnl: roundHalfUp(us.totalPnl + hk.totalPnl / rate, 2),
    };

    const combinedHkd = {
      currency: 'HKD',
      usdToHkd: rate,
      totalPnl: roundHalfUp(us.totalPnl * rate + hk.totalPnl, 2),
      totalFee: roundHalfUp(us.totalFee * rate + hk.totalFee, 2),
      stockPnl: roundHalfUp(us.stockPnl * rate + hk.stockPnl, 2),
      derivativePnl: roundHalfUp(us.derivativePnl * rate + hk.derivativePnl, 2),
      dividendNet: roundHalfUp(us.dividendNet * rate + hk.dividendNet, 2),
    };

    const [feeBreakdown, fundingRes, interestRes, ledgerRows] = await Promise.all(
      [
        this.queryFeeBreakdown({
          broker,
          account: accountParam === 'COMBINED' ? undefined : accountParam,
          startDate,
          endDate,
        }),
        this.fundingSummary({
          broker,
          startAt: query.startAt,
          endAt: query.endAt,
          usdToHkd: String(rate),
        }),
        this.interestSummary({
          broker,
          account: accountParam === 'COMBINED' ? undefined : accountParam,
          startAt: query.startAt,
          endAt: query.endAt,
          usdToHkd: String(rate),
        }),
        this.queryAssetLedgerEvents(
          startDate,
          endDate,
          accountParam === 'COMBINED' ? undefined : accountParam,
          broker,
        ),
      ],
    );

    const toHkd = (amt: number, cur: string) =>
      cur.toUpperCase() === 'USD' ? amt * rate : amt;

    let ipoHandlingFeeHkd = 0;
    let ipoHandlingCount = 0;
    let mmfHkd = 0;
    let mmfUsd = 0;
    let promoHkd = 0;
    let promoUsd = 0;
    let promoCount = 0;
    let fxNetHkd = 0;
    let fxNetUsd = 0;
    let fxDebitCount = 0;

    for (const ev of ledgerRows) {
      const amt = Number(ev.amount);
      const cur = (ev.currency || 'HKD').toUpperCase();
      if (ev.eventType === 'IPO_HANDLING_FEE') {
        ipoHandlingFeeHkd += toHkd(amt, cur);
        ipoHandlingCount++;
      } else if (ev.eventType === 'MMF_FLOW') {
        if (cur === 'USD') mmfUsd += amt;
        else mmfHkd += amt;
      } else if (ev.eventType === 'PROMO_REWARD') {
        promoCount++;
        if (cur === 'USD') promoUsd += amt;
        else promoHkd += amt;
      } else if (ev.eventType === 'FX_CONVERSION') {
        if (cur === 'USD') fxNetUsd += amt;
        else fxNetHkd += amt;
        if (ev.flowName === 'Currency Conversion (Debit)') {
          fxDebitCount++;
        }
      }
    }

    const financingCostHkd = roundHalfUp(-interestRes.summary.totalFinancingHkd, 2);
    const ipoFeeR = roundHalfUp(ipoHandlingFeeHkd, 2);
    const mmfYieldHkd = roundHalfUp(mmfHkd + mmfUsd * rate, 2);
    const promoRewardHkd = roundHalfUp(promoHkd + promoUsd * rate, 2);
    const fxSpreadHkd = roundHalfUp(fxNetHkd + fxNetUsd * rate, 2);

    const subTransfers = fundingRes.items.filter(
      (i) => i.recordType === 'TRANSFER_IN' || i.recordType === 'TRANSFER_OUT',
    );
    const subInUsd = fundingRes.summary.byCurrency.usd.transferOut;
    const subOutUsd = fundingRes.summary.byCurrency.usd.transferIn;
    const subInHkd = fundingRes.summary.byCurrency.hkd.transferOut;
    const subOutHkd = fundingRes.summary.byCurrency.hkd.transferIn;
    const subTotalInUsd = roundHalfUp(subInUsd + subInHkd / rate, 2);
    const subTotalOutUsd = roundHalfUp(subOutUsd + subOutHkd / rate, 2);
    const subNetPnlUsd = roundHalfUp(subTotalOutUsd - subTotalInUsd, 2);
    const subNetPnlHkd = roundHalfUp(subNetPnlUsd * rate, 2);

    const subAccount = {
      name: '日内融子账户',
      transferCount: subTransfers.length,
      totalAllocatedUsd: subTotalInUsd,
      totalReturnedUsd: subTotalOutUsd,
      transferNetUsd: subNetPnlUsd,
      transferNetHkd: subNetPnlHkd,
      orderCount: subUsOverview.orderCount + subHkOverview.orderCount,
      underlyingCount:
        subUsOverview.underlyingCount + subHkOverview.underlyingCount,
      netPnlUsd: subTradePnlUsd,
      netPnlHkd: subTradePnlHkd,
      transfers: subTransfers,
    };

    const isSubOnly = accountParam === 'SUB';
    const mainTradePnlHkd = isSubOnly ? 0 : mainTradePnlExactHkd;

    const mainAssetExclPromoHkd = isSubOnly
      ? roundHalfUp(
          combinedHkd.totalPnl +
            financingCostHkd +
            ipoFeeR +
            mmfYieldHkd +
            fxSpreadHkd,
          2,
        )
      : roundHalfUp(
          mainTradePnlHkd +
            financingCostHkd +
            ipoFeeR +
            mmfYieldHkd +
            fxSpreadHkd,
          2,
        );
    const mainAssetInclPromoHkd = roundHalfUp(
      mainAssetExclPromoHkd + promoRewardHkd,
      2,
    );

    const assetLedger = {
      mainUnderlyingCount,
      tradePnlHkd: isSubOnly ? combinedHkd.totalPnl : mainTradePnlHkd,
      financingCostHkd,
      ipoHandlingFeeHkd: ipoFeeR,
      ipoHandlingCount,
      mmfYieldHkd,
      mmfHkd: roundHalfUp(mmfHkd, 2),
      mmfUsd: roundHalfUp(mmfUsd, 2),
      fxSpreadHkd,
      fxNetHkd: roundHalfUp(fxNetHkd, 2),
      fxNetUsd: roundHalfUp(fxNetUsd, 2),
      fxConversionCount: fxDebitCount,
      promoRewardHkd,
      promoHkd: roundHalfUp(promoHkd, 2),
      promoUsd: roundHalfUp(promoUsd, 2),
      promoCount,
      mainAssetExclPromoHkd,
      mainAssetInclPromoHkd,
      subAccountPnlHkd: subTradePnlHkd,
      allAccountsAssetPnlHkd: isSubOnly
        ? mainAssetInclPromoHkd
        : roundHalfUp(mainAssetInclPromoHkd + subTradePnlHkd, 2),
    };

    return {
      broker,
      account: accountParam,
      usdToHkd: rate,
      us,
      hk,
      combinedUsd,
      combinedHkd,
      subAccount,
      assetLedger,
      funding: fundingRes.summary,
      interest: interestRes.summary,
      feeBreakdown: {
        us: feeBreakdown.filter((f) => f.market === 'US'),
        hk: feeBreakdown.filter((f) => f.market === 'HK'),
      },
    };
  }

  private async queryAssetLedgerEvents(
    startDate?: Date,
    endDate?: Date,
    account?: string,
    broker: BrokerFilterType = 'LONGPORT',
  ) {
    const qb = this.cashEventRepo
      .createQueryBuilder('c')
      .where('c.eventType IN (:...types)', {
        types: ['IPO_HANDLING_FEE', 'MMF_FLOW', 'PROMO_REWARD', 'FX_CONVERSION'],
      });
    if (broker !== 'ALL') {
      qb.andWhere('c.broker = :broker', { broker });
    }
    if (account === 'MAIN' || account === 'SUB') {
      qb.andWhere('c.accountType = :account', { account });
    }
    if (startDate) {
      qb.andWhere('c.eventTime >= :startAt', { startAt: startDate });
    }
    if (endDate) {
      qb.andWhere('c.eventTime <= :endAt', { endAt: endDate });
    }
    return qb.getMany();
  }

  /* ============================
     融资 / 融券 / 打新利息统计
  ============================ */
  async interestSummary(query: QueryTradeOrderDto) {
    const broker = normalizeBrokerFilter(query.broker);
    const rate =
      Number(query.usdToHkd) > 0 ? Number(query.usdToHkd) : DEFAULT_USD_TO_HKD;
    const startDate = parseStartDate(query.startAt);
    const endDate = parseEndDate(query.endAt);

    const qb = this.cashEventRepo
      .createQueryBuilder('c')
      .where('c.eventType IN (:...types)', {
        types: [
          'DEBIT_INTEREST',
          'SHORT_INTEREST',
          'IPO_INTEREST',
          'SBL_FEE',
        ],
      });
    if (broker !== 'ALL') {
      qb.andWhere('c.broker = :broker', { broker });
    }

    if (query.account === 'MAIN' || query.account === 'SUB') {
      qb.andWhere('c.accountType = :account', { account: query.account });
    }

    if (startDate) {
      qb.andWhere('c.eventTime >= :startAt', { startAt: startDate });
    }
    if (endDate) {
      qb.andWhere('c.eventTime <= :endAt', { endAt: endDate });
    }
    qb.orderBy('c.eventTime', 'DESC').addOrderBy('c.id', 'DESC');

    const rows = await qb.getMany();

    let debitInterestHkd = 0;
    let debitInterestUsd = 0;
    let debitCount = 0;
    let shortInterestUsd = 0;
    let shortInterestHkd = 0;
    let shortCount = 0;
    let ipoInterestHkd = 0;
    let ipoInterestUsd = 0;
    let ipoCount = 0;
    let sblFeeHkd = 0;
    let sblFeeUsd = 0;
    let sblCount = 0;

    const shortBySymbolMap = new Map<
      string,
      { symbol: string; currency: string; amount: number; count: number }
    >();

    const items = rows.map((r) => {
      const absAmt = roundHalfUp(Math.abs(Number(r.amount)), 2);
      const cur = (r.currency || 'HKD').toUpperCase();
      const amountHkd = roundHalfUp(cur === 'USD' ? absAmt * rate : absAmt, 2);
      const amountUsd = roundHalfUp(cur === 'HKD' ? absAmt / rate : absAmt, 2);

      if (r.eventType === 'DEBIT_INTEREST') {
        debitCount++;
        if (cur === 'USD') debitInterestUsd += absAmt;
        else debitInterestHkd += absAmt;
      } else if (r.eventType === 'SHORT_INTEREST') {
        shortCount++;
        if (cur === 'USD') shortInterestUsd += absAmt;
        else shortInterestHkd += absAmt;

        const key = `${r.symbol}::${cur}`;
        const prev = shortBySymbolMap.get(key) ?? {
          symbol: r.symbol,
          currency: cur,
          amount: 0,
          count: 0,
        };
        prev.amount = roundHalfUp(prev.amount + absAmt, 2);
        prev.count++;
        shortBySymbolMap.set(key, prev);
      } else if (r.eventType === 'IPO_INTEREST') {
        ipoCount++;
        if (cur === 'USD') ipoInterestUsd += absAmt;
        else ipoInterestHkd += absAmt;
      } else if (r.eventType === 'SBL_FEE') {
        sblCount++;
        if (cur === 'USD') sblFeeUsd += absAmt;
        else sblFeeHkd += absAmt;
      }

      return {
        id: r.id,
        eventKey: r.eventKey,
        eventType: r.eventType,
        flowName: r.flowName,
        market: r.market,
        symbol: r.symbol,
        currency: cur,
        amount: absAmt,
        amountHkd,
        amountUsd,
        description: r.description,
        eventTime: r.eventTime,
      };
    });

    const debitTotalHkd = roundHalfUp(
      debitInterestHkd + debitInterestUsd * rate,
      2,
    );
    const shortTotalHkd = roundHalfUp(
      shortInterestHkd + shortInterestUsd * rate,
      2,
    );
    const ipoTotalHkd = roundHalfUp(ipoInterestHkd + ipoInterestUsd * rate, 2);
    const sblTotalHkd = roundHalfUp(sblFeeHkd + sblFeeUsd * rate, 2);
    const pureInterestHkd = roundHalfUp(
      debitTotalHkd + shortTotalHkd + ipoTotalHkd,
      2,
    );
    const totalFinancingHkd = roundHalfUp(pureInterestHkd + sblTotalHkd, 2);

    return {
      usdToHkd: rate,
      summary: {
        totalCount: rows.length,
        debitCount,
        shortCount,
        ipoCount,
        sblCount,
        debitInterestHkd: roundHalfUp(debitInterestHkd, 2),
        debitInterestUsd: roundHalfUp(debitInterestUsd, 2),
        debitTotalHkd,
        debitTotalUsd: roundHalfUp(debitTotalHkd / rate, 2),
        shortInterestUsd: roundHalfUp(shortInterestUsd, 2),
        shortInterestHkd: roundHalfUp(shortInterestHkd, 2),
        shortTotalHkd,
        shortTotalUsd: roundHalfUp(shortTotalHkd / rate, 2),
        ipoInterestHkd: roundHalfUp(ipoInterestHkd, 2),
        ipoInterestUsd: roundHalfUp(ipoInterestUsd, 2),
        ipoTotalHkd,
        sblFeeHkd: roundHalfUp(sblFeeHkd, 2),
        sblFeeUsd: roundHalfUp(sblFeeUsd, 2),
        sblTotalHkd,
        pureInterestHkd,
        pureInterestUsd: roundHalfUp(pureInterestHkd / rate, 2),
        totalFinancingHkd,
        totalFinancingUsd: roundHalfUp(totalFinancingHkd / rate, 2),
        shortInterestBySymbol: Array.from(shortBySymbolMap.values()).sort(
          (a, b) => b.amount - a.amount,
        ),
      },
      items,
    };
  }

  /* ============================
     出入金流水与充亏统计
  ============================ */
  async fundingSummary(query: QueryTradeOrderDto) {
    const broker = normalizeBrokerFilter(query.broker);
    const rate =
      Number(query.usdToHkd) > 0 ? Number(query.usdToHkd) : DEFAULT_USD_TO_HKD;
    const startDate = parseStartDate(query.startAt);
    const endDate = parseEndDate(query.endAt);

    const qb = this.fundingRepo.createQueryBuilder('f');
    if (broker !== 'ALL') {
      qb.andWhere('f.broker = :broker', { broker });
    }
    if (startDate) {
      qb.andWhere('f.eventTime >= :startAt', { startAt: startDate });
    }
    if (endDate) {
      qb.andWhere('f.eventTime <= :endAt', { endAt: endDate });
    }
    qb.orderBy('f.eventTime', 'ASC').addOrderBy('f.id', 'ASC');

    const rows = await qb.getMany();

    const toHkd = (amt: number, currency: string) =>
      currency.toUpperCase() === 'USD' ? amt * rate : amt;
    const toUsd = (amt: number, currency: string) =>
      currency.toUpperCase() === 'HKD' ? amt / rate : amt;

    let depositHkd = 0;
    let depositUsd = 0;
    let depositCount = 0;
    let withdrawalHkd = 0;
    let withdrawalUsd = 0;
    let withdrawalCount = 0;
    let transferInHkd = 0;
    let transferInUsd = 0;
    let transferInCount = 0;
    let transferOutHkd = 0;
    let transferOutUsd = 0;
    let transferOutCount = 0;

    let runningNetHkd = 0;
    const enrichedAsc = rows.map((r) => {
      const signed = Number(r.amount);
      const abs = Math.abs(signed);
      const cur = (r.currency || 'HKD').toUpperCase();
      const amountHkd = roundHalfUp(toHkd(signed, cur), 2);
      const amountUsd = roundHalfUp(toUsd(signed, cur), 2);
      runningNetHkd = roundHalfUp(runningNetHkd + amountHkd, 2);

      if (r.recordType === 'DEPOSIT') {
        depositCount++;
        if (cur === 'USD') depositUsd += abs;
        else depositHkd += abs;
      } else if (r.recordType === 'WITHDRAWAL') {
        withdrawalCount++;
        if (cur === 'USD') withdrawalUsd += abs;
        else withdrawalHkd += abs;
      } else if (r.recordType === 'TRANSFER_IN') {
        transferInCount++;
        if (cur === 'USD') transferInUsd += abs;
        else transferInHkd += abs;
      } else if (r.recordType === 'TRANSFER_OUT') {
        transferOutCount++;
        if (cur === 'USD') transferOutUsd += abs;
        else transferOutHkd += abs;
      }

      return {
        id: r.id,
        eventKey: r.eventKey,
        recordType: r.recordType,
        flowName: r.flowName,
        amount: roundHalfUp(signed, 2),
        absAmount: roundHalfUp(abs, 2),
        currency: cur,
        amountHkd,
        amountUsd,
        cumulativeNetHkd: runningNetHkd,
        description: r.description,
        eventTime: r.eventTime,
      };
    });

    const totalDepositHkd = roundHalfUp(depositHkd + depositUsd * rate, 2);
    const totalWithdrawalHkd = roundHalfUp(
      withdrawalHkd + withdrawalUsd * rate,
      2,
    );
    const netDepositHkd = roundHalfUp(totalDepositHkd - totalWithdrawalHkd, 2);
    const netTransferHkd = roundHalfUp(
      transferInHkd - transferOutHkd + (transferInUsd - transferOutUsd) * rate,
      2,
    );
    const totalNetInflowHkd = roundHalfUp(netDepositHkd + netTransferHkd, 2);

    const totalDepositUsd = roundHalfUp(totalDepositHkd / rate, 2);
    const totalWithdrawalUsd = roundHalfUp(totalWithdrawalHkd / rate, 2);
    const netDepositUsd = roundHalfUp(netDepositHkd / rate, 2);
    const netTransferUsd = roundHalfUp(netTransferHkd / rate, 2);
    const totalNetInflowUsd = roundHalfUp(totalNetInflowHkd / rate, 2);

    return {
      usdToHkd: rate,
      summary: {
        depositCount,
        withdrawalCount,
        transferInCount,
        transferOutCount,
        totalCount: rows.length,
        byCurrency: {
          hkd: {
            deposit: roundHalfUp(depositHkd, 2),
            withdrawal: roundHalfUp(withdrawalHkd, 2),
            netDeposit: roundHalfUp(depositHkd - withdrawalHkd, 2),
            transferIn: roundHalfUp(transferInHkd, 2),
            transferOut: roundHalfUp(transferOutHkd, 2),
            netTransfer: roundHalfUp(transferInHkd - transferOutHkd, 2),
          },
          usd: {
            deposit: roundHalfUp(depositUsd, 2),
            withdrawal: roundHalfUp(withdrawalUsd, 2),
            netDeposit: roundHalfUp(depositUsd - withdrawalUsd, 2),
            transferIn: roundHalfUp(transferInUsd, 2),
            transferOut: roundHalfUp(transferOutUsd, 2),
            netTransfer: roundHalfUp(transferInUsd - transferOutUsd, 2),
          },
        },
        combinedHkd: {
          totalDeposit: totalDepositHkd,
          totalWithdrawal: totalWithdrawalHkd,
          netDeposit: netDepositHkd,
          netTransfer: netTransferHkd,
          totalNetInflow: totalNetInflowHkd,
        },
        combinedUsd: {
          totalDeposit: totalDepositUsd,
          totalWithdrawal: totalWithdrawalUsd,
          netDeposit: netDepositUsd,
          netTransfer: netTransferUsd,
          totalNetInflow: totalNetInflowUsd,
        },
      },
      items: enrichedAsc.reverse(),
    };
  }

  /* ============================
     2️⃣ 按正股标的聚合的盈亏榜单（正股 + 衍生品 + 分红）
  ============================ */
  async underlyings(query: QueryTradeOrderDto) {
    const { underlyings } = await this.loadAndComputeUnderlyings(query);

    const sorted = [...underlyings].sort(
      (a, b) => Math.abs(b.totalPnl) - Math.abs(a.totalPnl),
    );

    const winCount = sorted.filter((u) => u.totalPnl > 0).length;
    const lossCount = sorted.filter((u) => u.totalPnl < 0).length;
    const decidedCount = winCount + lossCount;

    return {
      items: sorted,
      total: sorted.length,
      winCount,
      lossCount,
      winRate:
        decidedCount > 0
          ? roundHalfUp((winCount / decidedCount) * 100, 1)
          : 0,
    };
  }

  /* ============================
     3️⃣ 单只正股标的完整复盘明细（含衍生品合约 + 分红/公司行动 + 费用构成 + 订单）
  ============================ */
  async underlyingDetail(query: QueryTradeOrderDto) {
    const target = query.underlyingSymbol?.trim() || query.symbol?.trim();
    if (!target) {
      return null;
    }

    const normalized = normalizeSymbol(target);
    const { underlyings, allOrders, allCashEvents, startDate, endDate } =
      await this.loadAndComputeUnderlyings({
        ...query,
        market: 'ALL',
        underlyingSymbol: normalized,
      });

    const summary = underlyings[0] ?? null;
    if (!summary) {
      return null;
    }

    const orders = allOrders
      .filter((o) => {
        const t = new Date(o.tradeTime).getTime();
        if (startDate && t < startDate.getTime()) return false;
        if (endDate && t > endDate.getTime()) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.tradeTime).getTime() - new Date(a.tradeTime).getTime(),
      );

    const cashEvents = allCashEvents
      .filter((c) => {
        const t = new Date(c.eventTime).getTime();
        if (startDate && t < startDate.getTime()) return false;
        if (endDate && t > endDate.getTime()) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.eventTime).getTime() - new Date(a.eventTime).getTime(),
      );

    const broker = normalizeBrokerFilter(query.broker);
    const feeBreakdown = await this.queryFeeBreakdown({
      broker,
      account:
        query.account === 'MAIN' || query.account === 'SUB'
          ? query.account
          : undefined,
      underlyingSymbol: normalized,
      startDate,
      endDate,
    });

    const hindsightReview = buildHindsightReview(
      summary,
      summary.contracts,
      orders,
      cashEvents,
    );

    return {
      summary,
      contracts: summary.contracts,
      cashEvents,
      orders,
      feeBreakdown,
      hindsightReview,
    };
  }

  /* ============================
     订单列表（分页 + 查询）
  ============================ */
  async list(query: QueryTradeOrderDto) {
    const requestedSize = Math.trunc(Number(query.pageSize));
    const take = Number.isFinite(requestedSize)
      ? Math.min(200, Math.max(1, requestedSize))
      : 50;
    const requestedPage = Math.trunc(Number(query.page));
    const page = Number.isFinite(requestedPage)
      ? Math.min(
          Math.floor(Number.MAX_SAFE_INTEGER / take),
          Math.max(1, requestedPage),
        )
      : 1;
    const skip = (page - 1) * take;

    const qb = TradeOrderQueryBuilder.build(this.repo, query);
    qb.orderBy('o.tradeTime', 'DESC')
      .addOrderBy('o.id', 'DESC')
      .skip(skip)
      .take(take);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      total,
      page,
      pageSize: take,
    };
  }

  /* ============================
     兼容旧接口：账户汇总 & 单标的汇总 & 标的下拉选项
  ============================ */
  async accountSummary(query: QueryTradeOrderDto) {
    const { underlyings } = await this.loadAndComputeUnderlyings(query);
    const targetMarket =
      query.market === 'HK' || query.market === 'US' ? query.market : undefined;

    if (targetMarket) {
      const m = buildMarketOverview(targetMarket, underlyings);
      return {
        orderCount: m.orderCount,
        buyAmount: m.buyAmount,
        sellAmount: m.sellAmount,
        totalFee: m.totalFee,
        realizedPnl: m.realizedPnl,
        unrealizedPnl: m.unrealizedPnl,
        totalPnl: m.totalPnl,
        holdingCount: m.openHoldingCount,
        stockPnl: m.stockPnl,
        derivativePnl: m.derivativePnl,
        dividendNet: m.dividendNet,
      };
    }

    const overview = await this.overview(query);
    return {
      orderCount: overview.combinedUsd.orderCount,
      buyAmount: roundHalfUp(
        overview.us.buyAmount + overview.hk.buyAmount / overview.usdToHkd,
        2,
      ),
      sellAmount: roundHalfUp(
        overview.us.sellAmount + overview.hk.sellAmount / overview.usdToHkd,
        2,
      ),
      totalFee: overview.combinedUsd.totalFee,
      realizedPnl: overview.combinedUsd.realizedPnl,
      unrealizedPnl: overview.combinedUsd.unrealizedPnl,
      totalPnl: overview.combinedUsd.totalPnl,
      holdingCount: overview.combinedUsd.openHoldingCount,
      stockPnl: overview.combinedUsd.stockPnl,
      derivativePnl: overview.combinedUsd.derivativePnl,
      dividendNet: overview.combinedUsd.dividendNet,
    };
  }

  async symbolSummary(query: QueryTradeOrderDto) {
    const target = query.underlyingSymbol?.trim() || query.symbol?.trim();
    if (!target) return null;
    const detail = await this.underlyingDetail({
      ...query,
      underlyingSymbol: target,
    });
    if (!detail) return null;
    const s = detail.summary;
    return {
      symbol: s.underlyingSymbol,
      displayName: s.displayName,
      orderCount: s.orderCount,
      buyAmount: s.buyAmount,
      sellAmount: s.sellAmount,
      totalFee: s.totalFee,
      holdingQty: s.holdingQty,
      holdingCost: s.holdingCost,
      avgHoldingPrice: s.avgHoldingPrice,
      currentPrice: s.currentPrice,
      marketValue: s.marketValue,
      realizedPnl: s.realizedPnl,
      unrealizedPnl: s.unrealizedPnl,
      totalPnl: s.totalPnl,
      stockPnl: s.stockPnl,
      derivativePnl: s.derivativePnl,
      dividendNet: s.dividendNet,
    };
  }

  async symbolOptions(query: QueryTradeOrderDto) {
    const { underlyings } = await this.loadAndComputeUnderlyings(query);
    return underlyings
      .map((u) => ({
        symbol: u.underlyingSymbol,
        stockName: u.displayName,
        market: u.market,
        hasDerivatives: u.hasDerivatives,
        derivativeType: u.derivativeType,
        totalPnl: u.totalPnl,
      }))
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
  }
}
