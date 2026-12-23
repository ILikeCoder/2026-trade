import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Config, Market, OrderSide, TradeContext } from 'longport';

import {
  TradeOrder,
  type AccountType,
} from '../trade-order/entities/trade-order.entity';
import { TradeOrderFee } from '../trade-order/entities/trade-order-fee.entity';
import { TradeCashEvent } from '../trade-order/entities/trade-cash-event.entity';
import { TradeFundingRecord } from '../trade-order/entities/trade-funding-record.entity';
import { QuoteService } from '../quote/quote.service';
import { BrokerConfigService } from '../broker-config/broker-config.service';
import { normalizeMoney } from '../utils/money';
import {
  buildTimeWindows,
  computeExactExecutionAmount,
  computeOrderAmount,
  extractFeeTotal,
  getContractMultiplier,
  inferInstrumentType,
  inferMarketFromSymbol,
  inferUnderlyingSymbol,
  mapFeeName,
  normalizeEnumLabel,
  normalizeSymbol,
  ORDER_STATUS_LABELS,
  ORDER_TAG_LABELS,
  ORDER_TYPE_LABELS,
  parseCashFlowToEvent,
  parseCashFlowToFundingRecord,
  resolveTradeTime,
  TERMINAL_ORDER_STATUSES,
  type SyncMarket,
  type SyncMarketParam,
  type SyncMode,
} from './sync.utils';

export type SyncHistoryParams = {
  account?: 'MAIN' | 'SUB' | 'ALL';
  market?: SyncMarketParam;
  mode?: SyncMode;
  startAt?: string;
  endAt?: string;
};

export type SyncMarketResult = {
  account: AccountType;
  market: SyncMarket;
  mode: SyncMode;
  startAt: string;
  endAt: string;
  discovered: number;
  inserted: number;
  updated: number;
  skipped: number;
  ignoredZeroQty: number;
  failed: number;
};

export type SyncHistoryResult = {
  total: number;
  inserted: number;
  updated: number;
  skipped: number;
  ignoredZeroQty: number;
  failed: number;
  cashEventsSynced: number;
  fundingRecordsSynced: number;
  markets: SyncMarketResult[];
};

type ExecutionFill = {
  price: number;
  quantity: number;
  tradeId?: string;
};

type DiscoveredOrder = {
  orderId: string;
  executionTime?: Date;
  fills: ExecutionFill[];
  seenTradeIds: Set<string>;
};

const DEFAULT_HISTORY_START = new Date('2025-01-01T00:00:00.000Z');
const INCREMENTAL_OVERLAP_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);
  private readonly longPortRequestIntervalMs = 350;
  private readonly maxRateLimitRetries = 5;
  private readonly runningSyncs = new Map<
    string,
    Promise<SyncMarketResult>
  >();
  private readonly tradeCtxMap = new Map<AccountType, TradeContext>();
  private readonly tradeCtxPromiseMap = new Map<
    AccountType,
    Promise<TradeContext>
  >();

  constructor(
    @InjectRepository(TradeOrder)
    private readonly tradeOrderRepo: Repository<TradeOrder>,

    @InjectRepository(TradeOrderFee)
    private readonly tradeOrderFeeRepo: Repository<TradeOrderFee>,

    @InjectRepository(TradeCashEvent)
    private readonly tradeCashEventRepo: Repository<TradeCashEvent>,

    @InjectRepository(TradeFundingRecord)
    private readonly tradeFundingRepo: Repository<TradeFundingRecord>,

    private readonly quoteService: QuoteService,

    @Optional()
    private readonly brokerConfigService?: BrokerConfigService,
  ) {
    this.brokerConfigService?.onConfigChanged((broker) => {
      if (broker === 'LONGPORT') {
        this.tradeCtxMap.clear();
        this.tradeCtxPromiseMap.clear();
        this.logger.log('Cleared LongPort TradeContext cache after credential update');
      }
    });
  }

  private resolveLongPortCreds() {
    if (this.brokerConfigService) {
      return this.brokerConfigService.getResolvedCredentials('LONGPORT').values;
    }
    return {
      appKey: (process.env.LONGPORT_APP_KEY || '').trim(),
      appSecret: (process.env.LONGPORT_APP_SECRET || '').trim(),
      accessToken: (process.env.LONGPORT_ACCESS_TOKEN || '').trim(),
      subAccessToken: (process.env.LONGPORT_SUB_ACCESS_TOKEN || '').trim(),
    };
  }

  private hasCjk(text?: string | null): boolean {
    return Boolean(text && /[\u4e00-\u9fff]/.test(text));
  }

  private async resolvePreferredStockName(
    market: SyncMarket,
    symbol: string,
    instrumentType: string,
    rawName: string,
  ): Promise<string> {
    if (market !== 'HK' || instrumentType !== 'STOCK' || this.hasCjk(rawName)) {
      return rawName;
    }
    try {
      const map = await this.quoteService.getChineseNames([symbol]);
      return map.get(symbol.toUpperCase()) || rawName;
    } catch {
      return rawName;
    }
  }

  private hasSubAccountToken(): boolean {
    return Boolean(this.resolveLongPortCreds().subAccessToken);
  }

  async getStatus() {
    const creds = this.resolveLongPortCreds();
    const configured = Boolean(
      creds.appKey && creds.appSecret && creds.accessToken,
    );
    const orderCount = await this.tradeOrderRepo.count({
      where: { broker: 'LONGPORT' },
    });
    return {
      broker: 'LONGPORT' as const,
      name: '长桥证券',
      configured,
      connected: configured,
      hasSubAccount: this.hasSubAccountToken(),
      orderCount,
      mode: 'LongPort OpenAPI SDK',
      message: configured
        ? `长桥 OpenAPI 已连接（${this.hasSubAccountToken() ? '含主账户 + 日内融子账户' : '主账户'}）`
        : '未检测到长桥 OpenAPI 凭证（请配置 LONGPORT_APP_KEY / LONGPORT_APP_SECRET / LONGPORT_ACCESS_TOKEN）',
      requiredEnv: [
        'LONGPORT_APP_KEY',
        'LONGPORT_APP_SECRET',
        'LONGPORT_ACCESS_TOKEN',
      ],
    };
  }

  private resolveAccounts(param: 'MAIN' | 'SUB' | 'ALL' = 'ALL'): AccountType[] {
    if (param === 'MAIN') return ['MAIN'];
    if (param === 'SUB') {
      return this.hasSubAccountToken() ? ['SUB'] : [];
    }
    return this.hasSubAccountToken() ? ['MAIN', 'SUB'] : ['MAIN'];
  }

  private async getTradeContext(account: AccountType = 'MAIN') {
    const existing = this.tradeCtxMap.get(account);
    if (existing) {
      return existing;
    }

    const inflight = this.tradeCtxPromiseMap.get(account);
    if (inflight) {
      return inflight;
    }

    const creds = this.resolveLongPortCreds();
    let config: Config;
    if (account === 'SUB') {
      const subToken = creds.subAccessToken;
      if (!subToken) {
        throw new Error('LONGPORT_SUB_ACCESS_TOKEN is not configured');
      }
      config = new Config({
        appKey: creds.appKey,
        appSecret: creds.appSecret,
        accessToken: subToken,
        enablePrintQuotePackages: false,
      });
    } else if (creds.appKey && creds.appSecret && creds.accessToken) {
      config = new Config({
        appKey: creds.appKey,
        appSecret: creds.appSecret,
        accessToken: creds.accessToken,
        enablePrintQuotePackages: false,
      });
    } else {
      config = Config.fromEnv();
    }

    const promise = TradeContext.new(config)
      .then((tradeCtx) => {
        this.tradeCtxMap.set(account, tradeCtx);
        return tradeCtx;
      })
      .finally(() => {
        this.tradeCtxPromiseMap.delete(account);
      });

    this.tradeCtxPromiseMap.set(account, promise);
    return promise;
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private isRetryableError(error: unknown) {
    if (!(error instanceof Error)) return false;
    const msg = error.message.toLowerCase();
    return (
      msg.includes('code=429002') ||
      msg.includes('rate limit') ||
      msg.includes('429') ||
      msg.includes('timeout') ||
      msg.includes('econnreset') ||
      msg.includes('socket hang up')
    );
  }

  private async runLongPortRequest<T>(
    action: () => Promise<T>,
    description: string,
  ): Promise<T> {
    let retry = 0;

    while (true) {
      try {
        return await action();
      } catch (error) {
        if (
          !this.isRetryableError(error) ||
          retry >= this.maxRateLimitRetries
        ) {
          throw error;
        }

        retry += 1;
        const delayMs = 2_000 * retry;
        this.logger.warn(
          `LongPort transient error (${error instanceof Error ? error.message : String(error)}): ${description}, retry=${retry}, delay=${delayMs}ms`,
        );
        await this.sleep(delayMs);
      }
    }
  }

  /* =========================
     同步历史 + 当日成交订单
  ========================= */
  async syncHistory(params: SyncHistoryParams): Promise<SyncHistoryResult> {
    const accountsToSync = this.resolveAccounts(params.account ?? 'ALL');
    const marketParam: SyncMarketParam = params.market ?? 'ALL';
    const mode: SyncMode = params.mode ?? 'incremental';
    const marketsToSync: SyncMarket[] =
      marketParam === 'ALL' ? ['US', 'HK'] : [marketParam];

    const marketResults: SyncMarketResult[] = [];
    let cashEventsSynced = 0;
    let fundingRecordsSynced = 0;

    for (const account of accountsToSync) {
      for (const market of marketsToSync) {
        const result = await this.syncMarketWithLock(account, market, {
          mode,
          startAt: params.startAt,
          endAt: params.endAt,
        });
        marketResults.push(result);
      }

      const cashEventResult = await this.syncCashEvents({
        account,
        startAt: params.startAt
          ? new Date(params.startAt)
          : DEFAULT_HISTORY_START,
        endAt: params.endAt ? new Date(params.endAt) : new Date(),
      });
      cashEventsSynced += cashEventResult.synced;
      fundingRecordsSynced += cashEventResult.fundingSynced;
    }

    return {
      total: marketResults.reduce((s, r) => s + r.discovered, 0),
      inserted: marketResults.reduce((s, r) => s + r.inserted, 0),
      updated: marketResults.reduce((s, r) => s + r.updated, 0),
      skipped: marketResults.reduce((s, r) => s + r.skipped, 0),
      ignoredZeroQty: marketResults.reduce((s, r) => s + r.ignoredZeroQty, 0),
      failed: marketResults.reduce((s, r) => s + r.failed, 0),
      cashEventsSynced,
      fundingRecordsSynced,
      markets: marketResults,
    };
  }

  private async syncMarketWithLock(
    account: AccountType,
    market: SyncMarket,
    options: { mode: SyncMode; startAt?: string; endAt?: string },
  ): Promise<SyncMarketResult> {
    const lockKey = `${account}:${market}`;
    const runningSync = this.runningSyncs.get(lockKey);

    if (runningSync) {
      this.logger.warn(`Sync already running | account=${account} market=${market}`);
      return runningSync;
    }

    const syncTask = this.doSyncMarket(account, market, options).finally(() => {
      this.runningSyncs.delete(lockKey);
    });

    this.runningSyncs.set(lockKey, syncTask);
    return syncTask;
  }

  private async resolveSyncRange(
    account: AccountType,
    market: SyncMarket,
    options: { mode: SyncMode; startAt?: string; endAt?: string },
  ): Promise<{ startAt: Date; endAt: Date; effectiveMode: SyncMode }> {
    const endAt = options.endAt ? new Date(options.endAt) : new Date();

    if (options.startAt) {
      return {
        startAt: new Date(options.startAt),
        endAt,
        effectiveMode: options.mode,
      };
    }

    if (options.mode === 'full') {
      return {
        startAt: DEFAULT_HISTORY_START,
        endAt,
        effectiveMode: 'full',
      };
    }

    // 增量模式：如果库里存在旧版未补齐字段的记录，或尚无数据，自动回溯到 2025-01-01 补齐
    const stats = await this.tradeOrderRepo
      .createQueryBuilder('o')
      .select('MAX(o.tradeTime)', 'maxTradeTime')
      .addSelect('COUNT(o.id)', 'totalCount')
      .addSelect(
        "SUM(CASE WHEN o.orderId ~ '^[0-9]+$' AND (o.orderStatus IS NULL OR o.orderType IS NULL OR o.amount < 0) THEN 1 ELSE 0 END)",
        'legacyCount',
      )
      .where('o.market = :market', { market })
      .andWhere('o.accountType = :account', { account })
      .andWhere('o.broker = :broker', { broker: 'LONGPORT' })
      .getRawOne<{
        maxTradeTime: Date | string | null;
        totalCount: string;
        legacyCount: string;
      }>();

    const totalCount = Number(stats?.totalCount ?? 0);
    const legacyCount = Number(stats?.legacyCount ?? 0);

    if (totalCount === 0 || legacyCount > 0 || !stats?.maxTradeTime) {
      this.logger.log(
        `Auto-backfill range for ${market}: total=${totalCount}, legacy=${legacyCount}`,
      );
      return {
        startAt: DEFAULT_HISTORY_START,
        endAt,
        effectiveMode: 'incremental',
      };
    }

    const latestMs = new Date(stats.maxTradeTime).getTime();
    const startMs = Math.max(
      DEFAULT_HISTORY_START.getTime(),
      latestMs - INCREMENTAL_OVERLAP_MS,
    );

    return {
      startAt: new Date(startMs),
      endAt,
      effectiveMode: 'incremental',
    };
  }

  private async discoverExecutedOrders(
    tradeCtx: TradeContext,
    market: SyncMarket,
    startAt: Date,
    endAt: Date,
  ): Promise<Map<string, DiscoveredOrder>> {
    const discovered = new Map<string, DiscoveredOrder>();
    const windows = buildTimeWindows(startAt, endAt, 60);
    const lpMarket = market === 'US' ? Market.US : Market.HK;

    const recordOrder = (
      orderId: string,
      executionTime?: Date | null,
      fill?: ExecutionFill,
    ) => {
      let item = discovered.get(orderId);
      const nextTime = executionTime ? new Date(executionTime) : undefined;
      if (!item) {
        item = {
          orderId,
          executionTime: nextTime,
          fills: [],
          seenTradeIds: new Set<string>(),
        };
        discovered.set(orderId, item);
      } else if (
        nextTime &&
        (!item.executionTime ||
          nextTime.getTime() > item.executionTime.getTime())
      ) {
        item.executionTime = nextTime;
      }

      if (fill && fill.quantity > 0) {
        if (!fill.tradeId || !item.seenTradeIds.has(fill.tradeId)) {
          if (fill.tradeId) {
            item.seenTradeIds.add(fill.tradeId);
          }
          item.fills.push(fill);
        }
      }
    };

    for (const win of windows) {
      // 1️⃣ 成交明细（包含 LIT/MIT 条件单与部成撤单，以及精确成交时间与逐笔成交价）
      const executions = await this.runLongPortRequest(
        () =>
          tradeCtx.historyExecutions({
            startAt: win.startAt,
            endAt: win.endAt,
          }),
        `historyExecutions ${market} ${win.startAt.toISOString()}~${win.endAt.toISOString()}`,
      );

      for (const ex of executions) {
        if (inferMarketFromSymbol(ex.symbol, market) !== market) {
          continue;
        }
        recordOrder(ex.orderId, ex.tradeDoneAt, {
          price: Number(ex.price),
          quantity: Number(ex.quantity),
          tradeId: ex.tradeId,
        });
      }

      // 2️⃣ 历史订单（兜底非成交类终态，如期权到期放弃行权 NonExercise）
      const historyOrders = await this.runLongPortRequest(
        () =>
          tradeCtx.historyOrders({
            market: lpMarket,
            startAt: win.startAt,
            endAt: win.endAt,
          }),
        `historyOrders ${market} ${win.startAt.toISOString()}~${win.endAt.toISOString()}`,
      );

      for (const o of historyOrders) {
        if (Number(o.executedQuantity ?? 0) <= 0) {
          continue;
        }
        if (inferMarketFromSymbol(o.symbol, market) !== market) {
          continue;
        }
        recordOrder(o.orderId);
      }
    }

    // 3️⃣ 合并当日成交与当日订单
    const todayExecutions = await this.runLongPortRequest(
      () => tradeCtx.todayExecutions(),
      `todayExecutions ${market}`,
    );
    for (const ex of todayExecutions) {
      if (inferMarketFromSymbol(ex.symbol, market) !== market) {
        continue;
      }
      recordOrder(ex.orderId, ex.tradeDoneAt, {
        price: Number(ex.price),
        quantity: Number(ex.quantity),
        tradeId: ex.tradeId,
      });
    }

    const todayOrders = await this.runLongPortRequest(
      () => tradeCtx.todayOrders({ market: lpMarket }),
      `todayOrders ${market}`,
    );
    for (const o of todayOrders) {
      if (Number(o.executedQuantity ?? 0) <= 0) {
        continue;
      }
      if (inferMarketFromSymbol(o.symbol, market) !== market) {
        continue;
      }
      recordOrder(o.orderId);
    }

    return discovered;
  }

  private async doSyncMarket(
    account: AccountType,
    market: SyncMarket,
    options: { mode: SyncMode; startAt?: string; endAt?: string },
  ): Promise<SyncMarketResult> {
    const tradeCtx = await this.getTradeContext(account);
    const { startAt, endAt, effectiveMode } = await this.resolveSyncRange(
      account,
      market,
      options,
    );

    this.logger.log(
      `🚀 Sync start | account=${account} | market=${market} | mode=${effectiveMode} | ${startAt.toISOString()} ~ ${endAt.toISOString()}`,
    );

    const discoveredMap = await this.discoverExecutedOrders(
      tradeCtx,
      market,
      startAt,
      endAt,
    );
    const orderIds = Array.from(discoveredMap.keys());

    const existingRows =
      orderIds.length > 0
        ? await this.tradeOrderRepo.find({
            where: { broker: 'LONGPORT', orderId: In(orderIds) },
            select: [
              'orderId',
              'orderStatus',
              'orderType',
              'feeTotal',
              'amount',
              'instrumentType',
              'contractMultiplier',
            ],
          })
        : [];
    const existingMap = new Map(existingRows.map((row) => [row.orderId, row]));

    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let ignoredZeroQty = 0;
    let failed = 0;

    for (const orderId of orderIds) {
      const existing = existingMap.get(orderId);
      const isCompleteTerminalRow =
        existing != null &&
        existing.orderStatus != null &&
        TERMINAL_ORDER_STATUSES.has(existing.orderStatus) &&
        existing.orderType != null &&
        existing.feeTotal != null &&
        Number(existing.amount) >= 0;

      if (effectiveMode === 'incremental' && isCompleteTerminalRow) {
        skipped++;
        continue;
      }

      try {
        await this.sleep(this.longPortRequestIntervalMs);
        const detail = await this.runLongPortRequest(
          () => tradeCtx.orderDetail(orderId),
          `orderDetail orderId=${orderId}`,
        );

        const executedQty = Number(detail.executedQuantity ?? 0);
        if (executedQty <= 0) {
          ignoredZeroQty++;
          continue;
        }

        const price = normalizeMoney(detail.executedPrice, 4);
        const isBuy = detail.side === OrderSide.Buy;
        const quantity = isBuy ? executedQty : -executedQty;
        const normalizedSym = normalizeSymbol(detail.symbol);
        const correctedMarket = inferMarketFromSymbol(normalizedSym, market);
        const instrumentType = inferInstrumentType(
          normalizedSym,
          detail.stockName,
        );
        const underlyingSymbol = inferUnderlyingSymbol(
          normalizedSym,
          detail.stockName,
          instrumentType,
        );
        const contractMultiplier = getContractMultiplier(instrumentType);
        const discoveredInfo = discoveredMap.get(orderId);
        const fillQtySum = (discoveredInfo?.fills ?? []).reduce(
          (sum, f) => sum + Math.abs(f.quantity),
          0,
        );
        const amount =
          discoveredInfo &&
          discoveredInfo.fills.length > 0 &&
          fillQtySum === executedQty
            ? computeExactExecutionAmount(
                discoveredInfo.fills,
                contractMultiplier,
              )
            : computeOrderAmount(price, executedQty, contractMultiplier);
        const feeTotal = extractFeeTotal(detail.chargeDetail);
        const orderStatus = normalizeEnumLabel(
          detail.status,
          ORDER_STATUS_LABELS,
        );
        const orderTag = normalizeEnumLabel(detail.tag, ORDER_TAG_LABELS);
        const orderType = normalizeEnumLabel(
          detail.orderType,
          ORDER_TYPE_LABELS,
        );
        const tradeTime = resolveTradeTime({
          executionTime: discoveredInfo?.executionTime,
          history: detail.history,
          updatedAt: detail.updatedAt,
          submittedAt: detail.submittedAt,
        });

        const preferredStockName = await this.resolvePreferredStockName(
          correctedMarket,
          normalizedSym,
          instrumentType,
          detail.stockName,
        );

        await this.tradeOrderRepo.upsert(
          {
            broker: 'LONGPORT',
            accountType: account,
            orderId: detail.orderId,
            market: correctedMarket,
            symbol: normalizedSym,
            underlyingSymbol,
            stockName: preferredStockName,
            side: isBuy ? 'BUY' : 'SELL',
            currency: detail.currency,
            quantity,
            price,
            amount,
            instrumentType,
            contractMultiplier,
            orderStatus,
            orderTag,
            orderType,
            feeTotal,
            tradeTime,
          },
          ['orderId'],
        );

        if (existing) {
          updated++;
        } else {
          inserted++;
        }

        await this.tradeOrderFeeRepo.delete({ orderId: detail.orderId });

        const feeEntities: TradeOrderFee[] =
          detail.chargeDetail?.items?.flatMap((group) =>
            group.fees.map((fee) =>
              this.tradeOrderFeeRepo.create({
                broker: 'LONGPORT',
                accountType: account,
                orderId: detail.orderId,
                market: correctedMarket,
                feeCode: fee.code,
                feeName: mapFeeName(correctedMarket, fee.code, fee.name),
                amount: normalizeMoney(fee.amount, 4),
                currency: fee.currency,
              }),
            ),
          ) ?? [];

        if (feeEntities.length > 0) {
          await this.tradeOrderFeeRepo.insert(feeEntities);
        }
      } catch (error) {
        failed++;
        this.logger.error(
          `Failed syncing orderId=${orderId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    this.logger.log(
      `✅ Sync done | market=${market} | discovered=${orderIds.length}, inserted=${inserted}, updated=${updated}, skipped=${skipped}, zeroQty=${ignoredZeroQty}, failed=${failed}`,
    );

    return {
      account,
      market,
      mode: effectiveMode,
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      discovered: orderIds.length,
      inserted,
      updated,
      skipped,
      ignoredZeroQty,
      failed,
    };
  }

  /* =========================
     同步资金流水中的分红 / 税费 / 爆证结算 / 合股残值 / 做空利息 / 出入金
  ========================= */
  async syncCashEvents(params?: {
    account?: AccountType;
    startAt?: Date;
    endAt?: Date;
  }) {
    const account: AccountType = params?.account ?? 'MAIN';
    const tradeCtx = await this.getTradeContext(account);
    const startAt = params?.startAt ?? DEFAULT_HISTORY_START;
    const endAt = params?.endAt ?? new Date();
    const windows = buildTimeWindows(startAt, endAt, 90);

    // 用库里已有订单构建 symbol -> underlyingSymbol 映射（精准关联牛熊证等衍生品）
    const orderRows = await this.tradeOrderRepo.find({
      where: { broker: 'LONGPORT', accountType: account },
      select: ['symbol', 'stockName', 'instrumentType', 'underlyingSymbol'],
    });
    const knownUnderlyingMap = new Map<string, string>();
    for (const row of orderRows) {
      const sym = normalizeSymbol(row.symbol);
      const underlying =
        row.underlyingSymbol ||
        inferUnderlyingSymbol(sym, row.stockName, row.instrumentType);
      knownUnderlyingMap.set(sym, underlying);
    }

    const seenKeys = new Map<string, number>();
    const parsedEvents = new Map<
      string,
      ReturnType<typeof parseCashFlowToEvent>
    >();
    const parsedFunding = new Map<
      string,
      ReturnType<typeof parseCashFlowToFundingRecord>
    >();

    for (const win of windows) {
      let page = 1;
      while (true) {
        const list = await this.runLongPortRequest(
          () =>
            tradeCtx.cashFlow({
              startAt: win.startAt,
              endAt: win.endAt,
              page,
              size: 1000,
            }),
          `cashFlow ${account} ${win.startAt.toISOString()}~${win.endAt.toISOString()} page=${page}`,
        );

        for (const item of list) {
          const raw = item.toJSON();
          const dedupeBase = [
            new Date(raw.businessTime).toISOString(),
            raw.transactionFlowName,
            raw.balance,
            raw.currency,
            raw.description ?? '',
          ].join('|');
          const count = seenKeys.get(dedupeBase) ?? 0;
          seenKeys.set(dedupeBase, count + 1);

          const rawInput = {
            transactionFlowName: raw.transactionFlowName,
            businessTime: raw.businessTime,
            balance: raw.balance,
            currency: raw.currency,
            symbol: raw.symbol,
            description: raw.description,
          };

          const parsed = parseCashFlowToEvent(
            rawInput,
            count,
            knownUnderlyingMap,
            account,
          );
          if (parsed) {
            parsedEvents.set(parsed.eventKey, parsed);
          }

          // 出入金与主子划转仅从主账户同步，避免重复记录
          if (account === 'MAIN') {
            const funding = parseCashFlowToFundingRecord(rawInput, count);
            if (funding) {
              parsedFunding.set(funding.eventKey, funding);
            }
          }
        }

        if (list.length < 1000) {
          break;
        }
        page++;
      }
    }

    let synced = 0;
    for (const ev of parsedEvents.values()) {
      if (!ev) continue;
      await this.tradeCashEventRepo.upsert(
        { ...ev, broker: 'LONGPORT', accountType: account },
        ['eventKey'],
      );
      synced++;
    }

    let fundingSynced = 0;
    for (const rec of parsedFunding.values()) {
      if (!rec) continue;
      await this.tradeFundingRepo.upsert(
        { ...rec, broker: 'LONGPORT' },
        ['eventKey'],
      );
      fundingSynced++;
    }

    this.logger.log(
      `✅ CashEvents synced | account=${account} | cashEvents=${synced}, fundingRecords=${fundingSynced}`,
    );
    return { synced, fundingSynced };
  }

  /* =========================
     快速修复历史订单的 underlyingSymbol 与逐笔精确成交额
  ========================= */
  async repairHistoricalOrdersAndSyncCashEvents(
    accountParam: 'MAIN' | 'SUB' | 'ALL' = 'ALL',
  ) {
    const accounts = this.resolveAccounts(accountParam);
    let totalOrders = 0;
    let underlyingUpdated = 0;
    let amountAdjusted = 0;
    let cashEventsSynced = 0;
    let fundingRecordsSynced = 0;
    const adjustedSamples: Array<{
      account: AccountType;
      orderId: string;
      symbol: string;
      oldAmount: number;
      newAmount: number;
    }> = [];

    for (const account of accounts) {
      const tradeCtx = await this.getTradeContext(account);
      const allOrders = await this.tradeOrderRepo.find({
        where: { broker: 'LONGPORT', accountType: account },
      });
      totalOrders += allOrders.length;
      const windows = buildTimeWindows(DEFAULT_HISTORY_START, new Date(), 60);

      const fillsByOrderId = new Map<
        string,
        { fills: ExecutionFill[]; seen: Set<string> }
      >();
      for (const win of windows) {
        const execs = await this.runLongPortRequest(
          () =>
            tradeCtx.historyExecutions({
              startAt: win.startAt,
              endAt: win.endAt,
            }),
          `repair historyExecutions ${account} ${win.startAt.toISOString()}~${win.endAt.toISOString()}`,
        );
        for (const ex of execs) {
          let bucket = fillsByOrderId.get(ex.orderId);
          if (!bucket) {
            bucket = { fills: [], seen: new Set<string>() };
            fillsByOrderId.set(ex.orderId, bucket);
          }
          if (!ex.tradeId || !bucket.seen.has(ex.tradeId)) {
            if (ex.tradeId) bucket.seen.add(ex.tradeId);
            bucket.fills.push({
              price: Number(ex.price),
              quantity: Number(ex.quantity),
              tradeId: ex.tradeId,
            });
          }
        }
      }

      const hkStockSymsToTranslate = Array.from(
        new Set(
          allOrders
            .filter(
              (o) =>
                o.market === 'HK' &&
                (o.instrumentType ??
                  inferInstrumentType(normalizeSymbol(o.symbol), o.stockName)) ===
                  'STOCK' &&
                !this.hasCjk(o.stockName),
            )
            .map((o) => normalizeSymbol(o.symbol)),
        ),
      );
      const hkChineseNames =
        hkStockSymsToTranslate.length > 0
          ? await this.quoteService.getChineseNames(hkStockSymsToTranslate)
          : new Map<string, string>();

      for (const order of allOrders) {
        const normalizedSym = normalizeSymbol(order.symbol);
        const instrumentType =
          order.instrumentType ??
          inferInstrumentType(normalizedSym, order.stockName);
        const underlyingSymbol = inferUnderlyingSymbol(
          normalizedSym,
          order.stockName,
          instrumentType,
        );
        const contractMultiplier =
          order.contractMultiplier || getContractMultiplier(instrumentType);
        const nextStockName =
          order.market === 'HK' &&
          instrumentType === 'STOCK' &&
          !this.hasCjk(order.stockName)
            ? hkChineseNames.get(normalizedSym) || order.stockName
            : order.stockName;

        let nextAmount = Number(order.amount);
        const bucket = fillsByOrderId.get(order.orderId);
        const absQty = Math.abs(Number(order.quantity));

        if (bucket && bucket.fills.length > 0) {
          const fillQtySum = bucket.fills.reduce(
            (s, f) => s + Math.abs(f.quantity),
            0,
          );
          if (fillQtySum === absQty) {
            nextAmount = computeExactExecutionAmount(
              bucket.fills,
              contractMultiplier,
            );
          }
        } else {
          nextAmount = computeOrderAmount(
            Number(order.price),
            absQty,
            contractMultiplier,
          );
        }

        const needUpdateUnderlying = order.underlyingSymbol !== underlyingSymbol;
        const needUpdateAmount =
          Math.abs(nextAmount - Number(order.amount)) > 1e-6;
        const needUpdateName = nextStockName !== order.stockName;

        if (needUpdateUnderlying || needUpdateAmount || needUpdateName) {
          await this.tradeOrderRepo.update(order.id, {
            symbol: normalizedSym,
            underlyingSymbol,
            stockName: nextStockName,
            instrumentType,
            contractMultiplier,
            amount: nextAmount,
          });
          if (needUpdateUnderlying) underlyingUpdated++;
          if (needUpdateAmount) {
            amountAdjusted++;
            adjustedSamples.push({
              account,
              orderId: order.orderId,
              symbol: normalizedSym,
              oldAmount: Number(order.amount),
              newAmount: nextAmount,
            });
          }
        }
      }

      const cashResult = await this.syncCashEvents({ account });
      cashEventsSynced += cashResult.synced;
      fundingRecordsSynced += cashResult.fundingSynced;
    }

    return {
      totalOrders,
      underlyingUpdated,
      amountAdjusted,
      adjustedSamples,
      cashEventsSynced,
      fundingRecordsSynced,
    };
  }

  /* =========================
     券商真实持仓 vs 数据库持仓对账（支持 MAIN / SUB）
  ========================= */
  async reconcilePositions(account: AccountType = 'MAIN') {
    const tradeCtx = await this.getTradeContext(account);
    const posRes = await this.runLongPortRequest(
      () => tradeCtx.stockPositions(),
      `stockPositions ${account}`,
    );

    const brokerMap = new Map<
      string,
      {
        symbol: string;
        stockName: string;
        market: SyncMarket;
        instrumentType: string;
        quantity: number;
        costPrice: number;
        currency: string;
      }
    >();

    for (const channel of posRes.channels ?? []) {
      for (const pos of channel.positions ?? []) {
        const qty = Number(pos.quantity ?? 0);
        if (qty === 0) continue;
        const sym = normalizeSymbol(pos.symbol);
        const market = inferMarketFromSymbol(sym);
        brokerMap.set(sym, {
          symbol: sym,
          stockName: pos.symbolName,
          market,
          instrumentType: inferInstrumentType(sym, pos.symbolName),
          quantity: qty,
          costPrice: Number(pos.costPrice ?? 0),
          currency: pos.currency,
        });
      }
    }

    const dbRows = await this.tradeOrderRepo
      .createQueryBuilder('o')
      .select('o.symbol', 'symbol')
      .addSelect('MAX(o.stockName)', 'stockName')
      .addSelect('MAX(o.market)', 'market')
      .addSelect('MAX(o.instrumentType)', 'instrumentType')
      .addSelect('SUM(o.quantity)', 'netQty')
      .addSelect('COUNT(o.id)', 'orderCount')
      .where('o.accountType = :account', { account })
      .andWhere('o.broker = :broker', { broker: 'LONGPORT' })
      .groupBy('o.symbol')
      .orderBy('o.symbol', 'ASC')
      .getRawMany<{
        symbol: string;
        stockName: string;
        market: string;
        instrumentType: string;
        netQty: string;
        orderCount: string;
      }>();

    const closingEvents = await this.tradeCashEventRepo.find({
      where: [
        { broker: 'LONGPORT', accountType: account, eventType: 'CBBC_SETTLEMENT' },
        { broker: 'LONGPORT', accountType: account, eventType: 'SPLIT_RESIDUAL' },
      ],
    });

    const settledBySymbol = new Map<string, number>();
    const closedAllSymbols = new Set<string>();
    for (const ev of closingEvents) {
      const sym = normalizeSymbol(ev.symbol);
      if (ev.closeRemainingPosition) {
        closedAllSymbols.add(sym);
      } else if (ev.settledQuantity) {
        settledBySymbol.set(
          sym,
          (settledBySymbol.get(sym) ?? 0) + Number(ev.settledQuantity),
        );
      }
    }

    const dbMap = new Map<
      string,
      {
        symbol: string;
        stockName: string;
        market: string;
        instrumentType: string;
        quantity: number;
        orderCount: number;
      }
    >();

    for (const r of dbRows) {
      const sym = normalizeSymbol(r.symbol);
      const rawQty = Number(r.netQty);
      const adjustedQty = closedAllSymbols.has(sym)
        ? 0
        : rawQty + (settledBySymbol.get(sym) ?? 0);
      if (adjustedQty !== 0) {
        dbMap.set(sym, {
          symbol: sym,
          stockName: r.stockName,
          market: r.market,
          instrumentType: r.instrumentType,
          quantity: adjustedQty,
          orderCount: Number(r.orderCount),
        });
      }
    }

    const allSymbols = new Set([...brokerMap.keys(), ...dbMap.keys()]);
    const diffs: Array<{
      symbol: string;
      stockName: string;
      market: string;
      instrumentType: string;
      brokerQty: number;
      dbQty: number;
      diffQty: number;
    }> = [];

    for (const symbol of allSymbols) {
      const broker = brokerMap.get(symbol);
      const db = dbMap.get(symbol);
      const brokerQty = broker?.quantity ?? 0;
      const dbQty = db?.quantity ?? 0;
      if (brokerQty !== dbQty) {
        diffs.push({
          symbol,
          stockName: broker?.stockName ?? db?.stockName ?? '',
          market: broker?.market ?? db?.market ?? inferMarketFromSymbol(symbol),
          instrumentType:
            broker?.instrumentType ??
            db?.instrumentType ??
            inferInstrumentType(symbol),
          brokerQty,
          dbQty,
          diffQty: dbQty - brokerQty,
        });
      }
    }

    return {
      matched: diffs.length === 0,
      brokerPositionCount: brokerMap.size,
      dbOpenHoldingCount: dbMap.size,
      diffCount: diffs.length,
      brokerPositions: Array.from(brokerMap.values()),
      dbOpenHoldings: Array.from(dbMap.values()),
      diffs,
    };
  }
}
