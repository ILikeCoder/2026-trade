import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { In, Repository } from 'typeorm';

import { QuoteService } from '../quote/quote.service';
import { BrokerConfigService } from '../broker-config/broker-config.service';
import {
  TradeCashEvent,
  type CashEventType,
} from '../trade-order/entities/trade-cash-event.entity';
import {
  TradeFundingRecord,
  type FundingRecordType,
} from '../trade-order/entities/trade-funding-record.entity';
import { TradeOrderFee } from '../trade-order/entities/trade-order-fee.entity';
import { TradeOrder } from '../trade-order/entities/trade-order.entity';
import { statementDirectory } from './import-directory';
import { normalizeMoney } from '../utils/money';
import {
  getContractMultiplier,
  inferInstrumentType,
  inferMarketFromSymbol,
  inferUnderlyingSymbol,
  mapFeeName,
  normalizeSymbol,
  roundHalfUp,
  type SyncMarket,
  type SyncMarketParam,
  type SyncMode,
} from './sync.utils';

const execFileAsync = promisify(execFile);

@Injectable()
export class HstongSyncService {
  private readonly logger = new Logger(HstongSyncService.name);
  private readonly bridgeScriptPath = join(
    process.cwd(),
    'scripts',
    'hstong_bridge.py',
  );
  private readonly excelScriptPath = join(
    process.cwd(),
    'scripts',
    'import_hstong_excel.py',
  );
  private readonly defaultExcelDir =
    process.env.HSTONG_EXCEL_DIR?.trim() ||
    join(process.cwd(), 'data', 'hstong-statements');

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
  ) {}

  private getEffectiveExcelDir(): string {
    const fromVault =
      this.brokerConfigService?.getResolvedCredentials('HSTONG').values
        .excelDir;
    return fromVault?.trim() || this.defaultExcelDir;
  }

  private async invokeBridge(
    command: 'status' | 'sync' | 'positions',
    args: string[] = [],
  ): Promise<any> {
    const bridgeHttpUrl = process.env.HSTONG_BRIDGE_URL?.trim();
    if (bridgeHttpUrl) {
      const base = bridgeHttpUrl.replace(/\/$/, '');
      const url =
        command === 'status'
          ? `${base}/status`
          : command === 'positions'
            ? `${base}/positions`
            : `${base}/sync?${args.join('&')}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      return resp.json();
    }

    const pythonBin = process.env.HSTONG_PYTHON_BIN?.trim() || 'python3';
    const { stdout } = await execFileAsync(
      pythonBin,
      [this.bridgeScriptPath, command, ...args],
      {
        env: process.env,
        timeout: 60_000,
        maxBuffer: 20 * 1024 * 1024,
      },
    );
    return JSON.parse(stdout.trim());
  }

  async getStatus() {
    const orderCount = await this.tradeOrderRepo.count({
      where: { broker: 'HSTONG' },
    });

    try {
      const st = await this.invokeBridge('status');
      const liveConnected = Boolean(
        st.configured && st.gatewayReachable && st.sdkLoaded,
      );
      const archivedImportReady = !liveConnected && orderCount > 0;
      return {
        broker: 'HSTONG' as const,
        name: '华盛证券',
        configured: Boolean(st.configured) || archivedImportReady,
        connected: liveConnected || archivedImportReady,
        gatewayReachable: Boolean(st.gatewayReachable),
        gatewayAddress: `${st.gatewayHost}:${st.gatewayPort}`,
        sdkLoaded: Boolean(st.sdkLoaded),
        deviceBindInstalled: Boolean(st.deviceBindInstalled),
        orderCount,
        accountMasked: st.accountMasked ?? (archivedImportReady ? '已导入对账单' : null),
        mode: archivedImportReady
          ? '已导入官方年度对账单（销户归档模式）'
          : 'Local OpenAPI Gateway + Python Bridge',
        message: archivedImportReady
          ? `已导入华盛证券官方年度对账单（共 ${orderCount} 笔成交，期末已清仓归档）`
          : st.message,
        requiredEnv: [
          'HSTONG_ACCOUNT',
          'HSTONG_PASSWORD (或 HSTONG_TOKEN)',
          'HSTONG_GATEWAY_PORT (默认 11111)',
          'HSTONG_SDK_PATH',
        ],
      };
    } catch (err) {
      const archivedImportReady = orderCount > 0;
      return {
        broker: 'HSTONG' as const,
        name: '华盛证券',
        configured: archivedImportReady,
        connected: archivedImportReady,
        gatewayReachable: false,
        gatewayAddress: '127.0.0.1:11111',
        sdkLoaded: false,
        deviceBindInstalled: false,
        orderCount,
        accountMasked: archivedImportReady ? '已导入对账单' : null,
        mode: archivedImportReady
          ? '已导入官方年度对账单（销户归档模式）'
          : 'Local OpenAPI Gateway + Python Bridge',
        message: archivedImportReady
          ? `已导入华盛证券官方年度对账单（共 ${orderCount} 笔成交，期末已清仓归档）`
          : `Python 桥接检查异常: ${err instanceof Error ? err.message : String(err)}`,
        requiredEnv: [
          'HSTONG_ACCOUNT',
          'HSTONG_PASSWORD',
          'HSTONG_GATEWAY_PORT',
          'HSTONG_SDK_PATH',
        ],
      };
    }
  }

  async syncHistory(params: {
    market?: SyncMarketParam;
    mode?: SyncMode;
    startAt?: string;
    endAt?: string;
  }) {
    const startStr = (params.startAt ?? '2025-01-01').slice(0, 10);
    const endStr = (params.endAt ?? new Date().toISOString()).slice(0, 10);
    const marketParam = params.market ?? 'ALL';

    const bridgeArgs = process.env.HSTONG_BRIDGE_URL?.trim()
      ? [
          `startAt=${encodeURIComponent(startStr)}`,
          `endAt=${encodeURIComponent(endStr)}`,
          `market=${encodeURIComponent(marketParam)}`,
        ]
      : ['--start', startStr, '--end', endStr, '--market', marketParam];

    const res = await this.invokeBridge('sync', bridgeArgs);
    if (!res?.ok) {
      const dir = this.getEffectiveExcelDir();
      if (existsSync(dir)) {
        this.logger.log(
          `HSTong Gateway unavailable, falling back to Excel statement import from ${dir}`,
        );
        return this.importFromExcelFolder(dir);
      }
      throw new BadRequestException(
        res?.message ||
          '华盛证券 OpenAPI 本地 Gateway 或 Python SDK 尚未就绪，请先启动 Gateway 并配置 HSTONG_ACCOUNT',
      );
    }

    const rawOrders: any[] = Array.isArray(res.orders) ? res.orders : [];
    const dbIds = rawOrders.map((o) => `HSTONG:${o.orderId}`);
    const existingRows =
      dbIds.length > 0
        ? await this.tradeOrderRepo.find({
            where: { broker: 'HSTONG', orderId: In(dbIds) },
            select: ['orderId'],
          })
        : [];
    const existingSet = new Set(existingRows.map((r) => r.orderId));

    const hkSyms = rawOrders
      .filter(
        (o) =>
          o.market === 'HK' &&
          !/[\u4e00-\u9fff]/.test(String(o.stockName ?? '')),
      )
      .map((o) => normalizeSymbol(o.symbol));
    const cnMap =
      hkSyms.length > 0
        ? await this.quoteService.getChineseNames(hkSyms)
        : new Map<string, string>();

    let inserted = 0;
    let updated = 0;
    let failed = 0;

    for (const raw of rawOrders) {
      try {
        const dbOrderId = `HSTONG:${raw.orderId}`;
        const normSym = normalizeSymbol(raw.symbol);
        const mkt: SyncMarket =
          raw.market === 'HK' ? 'HK' : inferMarketFromSymbol(normSym, 'US');
        const instType = inferInstrumentType(normSym, raw.stockName);
        const underlyingSym = inferUnderlyingSymbol(
          normSym,
          raw.stockName,
          instType,
        );
        const multiplier = getContractMultiplier(instType);
        const stockName = cnMap.get(normSym) || String(raw.stockName || normSym);
        const tradeTime = new Date(raw.tradeTime);

        await this.tradeOrderRepo.upsert(
          {
            broker: 'HSTONG',
            accountType: 'MAIN',
            orderId: dbOrderId,
            market: mkt,
            symbol: normSym,
            underlyingSymbol: underlyingSym,
            stockName,
            side: raw.side === 'SELL' ? 'SELL' : 'BUY',
            currency: raw.currency || (mkt === 'HK' ? 'HKD' : 'USD'),
            quantity: Math.round(Number(raw.quantity)),
            price: normalizeMoney(raw.price, 4),
            amount: roundHalfUp(Math.abs(Number(raw.amount)), 2),
            instrumentType: instType,
            contractMultiplier: multiplier,
            orderStatus: 'Filled',
            orderTag: 'Normal',
            orderType: String(raw.orderType || 'LO'),
            feeTotal: roundHalfUp(Number(raw.feeTotal ?? 0), 2),
            tradeTime: Number.isNaN(tradeTime.getTime())
              ? new Date()
              : tradeTime,
          },
          ['orderId'],
        );

        if (existingSet.has(dbOrderId)) updated++;
        else inserted++;

        await this.tradeOrderFeeRepo.delete({
          broker: 'HSTONG',
          orderId: dbOrderId,
        });

        const fees: Array<{ code: string; name?: string; amount: number }> =
          Array.isArray(raw.fees) ? raw.fees : [];
        if (fees.length > 0) {
          const entities = fees
            .filter((f) => Number(f.amount) > 0)
            .map((f) =>
              this.tradeOrderFeeRepo.create({
                broker: 'HSTONG',
                accountType: 'MAIN',
                orderId: dbOrderId,
                market: mkt,
                feeCode: f.code,
                feeName: mapFeeName(mkt, f.code, f.name),
                amount: normalizeMoney(f.amount, 4),
                currency: raw.currency || (mkt === 'HK' ? 'HKD' : 'USD'),
              }),
            );
          if (entities.length > 0) {
            await this.tradeOrderFeeRepo.insert(entities);
          }
        }
      } catch (err) {
        failed++;
        this.logger.error(
          `HSTong order sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Sync cashFlows & deposits/withdrawals returned by Python bridge
    let cashEventsSynced = 0;
    let fundingRecordsSynced = 0;
    const rawFlows: any[] = Array.isArray(res.cashFlows) ? res.cashFlows : [];
    for (const cf of rawFlows) {
      const amt = roundHalfUp(Number(cf.occurBalance ?? cf.amount ?? 0), 2);
      if (!Number.isFinite(amt) || amt === 0) continue;
      const bizName = String(cf.businessName ?? cf.flowName ?? cf.remark ?? '');
      const cur = String(cf.moneyType ?? cf.currency ?? 'HKD').toUpperCase();
      const eventTime = new Date(cf.businessTime ?? cf.occurDate ?? Date.now());
      const hash = createHash('sha256')
        .update(
          `HSTONG|${cf.serialNo ?? ''}|${eventTime.toISOString()}|${bizName}|${amt}|${cur}`,
        )
        .digest('hex')
        .slice(0, 32);

      if (/存入|入金|deposit/i.test(bizName) && amt > 0) {
        await this.tradeFundingRepo.upsert(
          {
            broker: 'HSTONG',
            eventKey: `HSTONG|${hash}`,
            recordType: 'DEPOSIT' as FundingRecordType,
            flowName: bizName,
            amount: amt,
            absAmount: Math.abs(amt),
            currency: cur,
            description: String(cf.remark ?? ''),
            eventTime,
          },
          ['eventKey'],
        );
        fundingRecordsSynced++;
        continue;
      }
      if (/提取|出金|withdraw/i.test(bizName)) {
        const signed = -Math.abs(amt);
        await this.tradeFundingRepo.upsert(
          {
            broker: 'HSTONG',
            eventKey: `HSTONG|${hash}`,
            recordType: 'WITHDRAWAL' as FundingRecordType,
            flowName: bizName,
            amount: signed,
            absAmount: Math.abs(signed),
            currency: cur,
            description: String(cf.remark ?? ''),
            eventTime,
          },
          ['eventKey'],
        );
        fundingRecordsSynced++;
        continue;
      }

      let eventType: CashEventType | null = null;
      if (/股息|派息|分红|dividend/i.test(bizName)) {
        eventType = amt >= 0 ? 'DIVIDEND' : 'DIVIDEND_FEE';
      } else if (/红利税|代收费|预扣税/i.test(bizName)) {
        eventType = 'DIVIDEND_FEE';
      } else if (/融资利息|欠款利息|debit interest/i.test(bizName)) {
        eventType = 'DEBIT_INTEREST';
      } else if (/融券利息|借货利息|short interest/i.test(bizName)) {
        eventType = 'SHORT_INTEREST';
      }
      if (!eventType) continue;

      const mkt: SyncMarket = cur === 'HKD' ? 'HK' : 'US';
      const rawCode = String(cf.stockCode ?? cf.symbol ?? '').trim();
      const sym = rawCode
        ? normalizeSymbol(
            rawCode.includes('.') ? rawCode : `${rawCode}.${mkt}`,
          )
        : 'ACCOUNT';

      await this.tradeCashEventRepo.upsert(
        {
          broker: 'HSTONG',
          accountType: 'MAIN',
          eventKey: `HSTONG|${hash}`,
          market: mkt,
          symbol: sym,
          underlyingSymbol:
            sym === 'ACCOUNT' ? 'ACCOUNT' : inferUnderlyingSymbol(sym, bizName),
          eventType,
          flowName: bizName,
          amount: amt,
          currency: cur,
          settledQuantity: null,
          closeRemainingPosition: false,
          description: String(cf.remark ?? bizName),
          eventTime,
        },
        ['eventKey'],
      );
      cashEventsSynced++;
    }

    return {
      broker: 'HSTONG',
      total: rawOrders.length,
      inserted,
      updated,
      skipped: 0,
      ignoredZeroQty: 0,
      failed,
      cashEventsSynced,
      fundingRecordsSynced,
      markets: [],
    };
  }

  async importFromExcelFolder(folderPath?: string) {
    const { dir: targetDir } = statementDirectory(
      folderPath === undefined || (typeof folderPath === 'string' && !folderPath.trim())
        ? this.getEffectiveExcelDir()
        : folderPath,
      '.xlsx',
    );

    let parsed: any;
    try {
      const pythonBin = process.env.HSTONG_PYTHON_BIN?.trim() || 'python3';
      const { stdout } = await execFileAsync(
        pythonBin,
        [this.excelScriptPath, targetDir],
        {
          env: process.env,
          timeout: 60_000,
          maxBuffer: 20 * 1024 * 1024,
        },
      );
      parsed = JSON.parse(stdout.trim());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to execute HSTong Excel parser: ${msg}`);
      throw new BadRequestException(`解析华盛 Excel 脚本执行失败: ${msg}`);
    }
    if (!parsed?.ok) {
      throw new BadRequestException(
        parsed?.message || '解析华盛证券 Excel 对账单失败',
      );
    }

    const rawOrders: any[] = Array.isArray(parsed.orders) ? parsed.orders : [];
    const rawCashEvents: any[] = Array.isArray(parsed.cashEvents)
      ? parsed.cashEvents
      : [];
    const rawFunding: any[] = Array.isArray(parsed.fundingRecords)
      ? parsed.fundingRecords
      : [];

    // 归档导入会整批替换历史记录，误选只有无关工作簿的目录时不能清空账本。
    if (!rawOrders.length && !rawCashEvents.length && !rawFunding.length) {
      throw new BadRequestException('目录中未识别到华盛对账数据，未执行覆盖导入');
    }
    const existingCount = await this.tradeOrderRepo.count({
      where: { broker: 'HSTONG' },
    });

    const hkSyms = rawOrders
      .filter(
        (o) =>
          o.market === 'HK' &&
          !/[\u4e00-\u9fff]/.test(String(o.stockName ?? '')),
      )
      .map((o) => normalizeSymbol(o.symbol));
    const cnMap =
      hkSyms.length > 0
        ? await this.quoteService.getChineseNames(hkSyms)
        : new Map<string, string>();

    let inserted = 0;
    let updated = 0;
    let feesInserted = 0;
    let cashEventsSynced = 0;
    let fundingRecordsSynced = 0;

    try {
      await this.tradeOrderRepo.manager.transaction(async (em) => {
      const orderRepo = em.getRepository(TradeOrder);
      const feeRepo = em.getRepository(TradeOrderFee);
      const cashRepo = em.getRepository(TradeCashEvent);
      const fundingRepo = em.getRepository(TradeFundingRecord);

      // Strictly scoped to broker = 'HSTONG' — never touches LONGPORT or TIGER
      await feeRepo.delete({ broker: 'HSTONG' });
      await orderRepo.delete({ broker: 'HSTONG' });
      await cashRepo.delete({ broker: 'HSTONG' });
      await fundingRepo.delete({ broker: 'HSTONG' });

      for (const raw of rawOrders) {
        const dbOrderId = String(raw.orderId).startsWith('HSTONG:')
          ? String(raw.orderId)
          : `HSTONG:${raw.orderId}`;
        const normSym = normalizeSymbol(raw.symbol);
        const mkt: SyncMarket =
          raw.market === 'HK' ? 'HK' : inferMarketFromSymbol(normSym, 'US');
        const instType = inferInstrumentType(normSym, raw.stockName);
        const underlyingSym = inferUnderlyingSymbol(
          normSym,
          raw.stockName,
          instType,
        );
        const multiplier = getContractMultiplier(instType);
        const stockName = cnMap.get(normSym) || String(raw.stockName || normSym);
        const side: 'BUY' | 'SELL' = raw.side === 'SELL' ? 'SELL' : 'BUY';
        const absQty = Math.abs(Math.round(Number(raw.quantity)));
        const signedQty = side === 'SELL' ? -absQty : absQty;
        const feeTotal = roundHalfUp(Math.abs(Number(raw.feeTotal ?? 0)), 2);
        const tradeTime = new Date(raw.tradeTime);

        await orderRepo.insert(
          orderRepo.create({
            broker: 'HSTONG',
            accountType: 'MAIN',
            orderId: dbOrderId,
            market: mkt,
            symbol: normSym,
            underlyingSymbol: underlyingSym,
            stockName,
            side,
            currency: raw.currency || (mkt === 'HK' ? 'HKD' : 'USD'),
            quantity: signedQty,
            price: normalizeMoney(raw.price, 4),
            amount: roundHalfUp(Math.abs(Number(raw.amount)), 2),
            instrumentType: instType,
            contractMultiplier: multiplier,
            orderStatus: String(raw.orderStatus || 'Filled'),
            orderTag: String(raw.orderTag || 'Normal'),
            orderType: String(raw.orderType || 'LO'),
            feeTotal,
            tradeTime: Number.isNaN(tradeTime.getTime())
              ? new Date()
              : tradeTime,
          }),
        );
        if (existingCount > 0) updated++;
        else inserted++;

        if (feeTotal > 0) {
          await feeRepo.insert(
            feeRepo.create({
              broker: 'HSTONG',
              accountType: 'MAIN',
              orderId: dbOrderId,
              market: mkt,
              feeCode: 'HSTongTotalFee',
              feeName: '华盛交易综合费用(佣金/平台/税费)',
              amount: normalizeMoney(feeTotal, 4),
              currency: raw.currency || (mkt === 'HK' ? 'HKD' : 'USD'),
            }),
          );
          feesInserted++;
        }
      }

      for (const cf of rawCashEvents) {
        const amt = roundHalfUp(Number(cf.amount ?? 0), 2);
        if (!Number.isFinite(amt) || amt === 0) continue;
        const cur = String(cf.currency || 'HKD').toUpperCase();
        const mkt: SyncMarket =
          cf.market === 'US' ? 'US' : cur === 'USD' ? 'US' : 'HK';
        const rawSym = String(cf.symbol || 'ACCOUNT').trim();
        const sym =
          rawSym === 'ACCOUNT' ? 'ACCOUNT' : normalizeSymbol(rawSym);
        const eventTime = new Date(cf.eventTime);
        const hash = createHash('sha256')
          .update(
            `HSTONG|EXCEL|${cf.eventType}|${cf.flowName}|${mkt}|${sym}|${cur}|${amt}|${eventTime.toISOString()}|${cf.occurrence ?? 0}|${cf.description ?? ''}`,
          )
          .digest('hex')
          .slice(0, 32);

        await cashRepo.insert(
          cashRepo.create({
            broker: 'HSTONG',
            accountType: 'MAIN',
            eventKey: `HSTONG|EXCEL|${hash}`,
            market: mkt,
            symbol: sym,
            underlyingSymbol:
              sym === 'ACCOUNT'
                ? 'ACCOUNT'
                : inferUnderlyingSymbol(sym, cf.flowName),
            eventType: cf.eventType as CashEventType,
            flowName: String(cf.flowName || cf.eventType),
            amount: amt,
            currency: cur,
            settledQuantity: null,
            closeRemainingPosition: false,
            description: String(cf.description || cf.flowName || ''),
            eventTime: Number.isNaN(eventTime.getTime())
              ? new Date()
              : eventTime,
          }),
        );
        cashEventsSynced++;
      }

      for (const fr of rawFunding) {
        const amt = roundHalfUp(Number(fr.amount ?? 0), 2);
        if (!Number.isFinite(amt) || amt === 0) continue;
        const cur = String(fr.currency || 'HKD').toUpperCase();
        const recType: FundingRecordType =
          fr.recordType === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
        const signedAmt =
          recType === 'WITHDRAWAL' ? -Math.abs(amt) : Math.abs(amt);
        const eventTime = new Date(fr.eventTime);
        const hash = createHash('sha256')
          .update(
            `HSTONG|EXCEL|FUND|${recType}|${fr.flowName}|${cur}|${signedAmt}|${eventTime.toISOString()}|${fr.occurrence ?? 0}|${fr.description ?? ''}`,
          )
          .digest('hex')
          .slice(0, 32);

        await fundingRepo.insert(
          fundingRepo.create({
            broker: 'HSTONG',
            eventKey: `HSTONG|EXCEL|FUND|${hash}`,
            recordType: recType,
            flowName: String(fr.flowName || recType),
            amount: signedAmt,
            absAmount: Math.abs(signedAmt),
            currency: cur,
            description: String(fr.description || ''),
            eventTime: Number.isNaN(eventTime.getTime())
              ? new Date()
              : eventTime,
          }),
        );
        fundingRecordsSynced++;
      }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`HSTong Excel DB transaction failed: ${msg}`);
      throw new BadRequestException(`写入华盛数据到数据库失败: ${msg}`);
    }

    this.logger.log(
      `Imported HSTong Excel statements from ${targetDir}: ${rawOrders.length} orders, ${feesInserted} fee rows, ${cashEventsSynced} cash events, ${fundingRecordsSynced} funding records`,
    );

    return {
      broker: 'HSTONG',
      source: 'EXCEL_STATEMENTS',
      folder: targetDir,
      filesParsed: parsed.filesParsed ?? [],
      inferredIpoAllotments: parsed.inferredIpoAllotments ?? [],
      endingPositions: parsed.endingPositions ?? {},
      total: rawOrders.length,
      inserted,
      updated,
      skipped: 0,
      ignoredZeroQty: 0,
      failed: 0,
      feesInserted,
      cashEventsSynced,
      fundingRecordsSynced,
      markets: [],
    };
  }

  async reconcilePositions() {
    let res: any = null;
    try {
      res = await this.invokeBridge('positions');
    } catch {
      res = null;
    }

    const orderCount = await this.tradeOrderRepo.count({
      where: { broker: 'HSTONG' },
    });

    if (!res?.ok && orderCount === 0) {
      throw new BadRequestException(
        res?.message || '华盛证券本地 Gateway 未连接，无法执行持仓对账',
      );
    }

    const isArchivedExcelMode = !res?.ok && orderCount > 0;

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

    for (const p of res?.positions ?? []) {
      const sym = normalizeSymbol(p.symbol);
      const qty = Number(p.quantity ?? 0);
      if (!qty) continue;
      const mkt: SyncMarket =
        p.market === 'HK' ? 'HK' : inferMarketFromSymbol(sym);
      brokerMap.set(sym, {
        symbol: sym,
        stockName: String(p.stockName || sym),
        market: mkt,
        instrumentType: inferInstrumentType(sym, p.stockName),
        quantity: qty,
        costPrice: Number(p.costPrice ?? 0),
        currency: p.currency || (mkt === 'HK' ? 'HKD' : 'USD'),
      });
    }

    const dbRows = await this.tradeOrderRepo
      .createQueryBuilder('o')
      .select('o.symbol', 'symbol')
      .addSelect('MAX(o.stockName)', 'stockName')
      .addSelect('MAX(o.market)', 'market')
      .addSelect('MAX(o.instrumentType)', 'instrumentType')
      .addSelect('SUM(o.quantity)', 'netQty')
      .addSelect('COUNT(o.id)', 'orderCount')
      .where('o.broker = :broker', { broker: 'HSTONG' })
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
      const q = Number(r.netQty);
      if (q !== 0) {
        dbMap.set(normalizeSymbol(r.symbol), {
          symbol: normalizeSymbol(r.symbol),
          stockName: r.stockName,
          market: r.market,
          instrumentType: r.instrumentType,
          quantity: q,
          orderCount: Number(r.orderCount),
        });
      }
    }

    const allSyms = new Set([...brokerMap.keys(), ...dbMap.keys()]);
    const diffs: Array<{
      symbol: string;
      stockName: string;
      market: string;
      instrumentType: string;
      brokerQty: number;
      dbQty: number;
      diffQty: number;
    }> = [];
    for (const sym of allSyms) {
      const b = brokerMap.get(sym);
      const d = dbMap.get(sym);
      const bQty = b?.quantity ?? 0;
      const dQty = d?.quantity ?? 0;
      if (bQty !== dQty) {
        diffs.push({
          symbol: sym,
          stockName: b?.stockName ?? d?.stockName ?? '',
          market: b?.market ?? d?.market ?? inferMarketFromSymbol(sym),
          instrumentType:
            b?.instrumentType ?? d?.instrumentType ?? inferInstrumentType(sym),
          brokerQty: bQty,
          dbQty: dQty,
          diffQty: dQty - bQty,
        });
      }
    }

    return {
      broker: 'HSTONG',
      matched: diffs.length === 0,
      brokerPositionCount: brokerMap.size,
      dbOpenHoldingCount: dbMap.size,
      diffCount: diffs.length,
      brokerPositions: Array.from(brokerMap.values()),
      dbOpenHoldings: Array.from(dbMap.values()),
      diffs,
      ...(isArchivedExcelMode
        ? {
            mode: '已导入官方对账单（销户清仓归档，期末持仓 0 股）',
          }
        : {}),
    };
  }
}
