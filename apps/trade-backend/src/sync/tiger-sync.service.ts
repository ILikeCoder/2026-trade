import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, createPrivateKey, createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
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
import {
  TradeOrder,
  type InstrumentType,
} from '../trade-order/entities/trade-order.entity';
import { normalizeMoney } from '../utils/money';
import {
  buildTimeWindows,
  computeExactExecutionAmount,
  computeOrderAmount,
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

const DEFAULT_TIGER_URL = 'https://openapi.tigerfintech.com/gateway';
const SANDBOX_TIGER_URL = 'https://openapi-sandbox.tigerfintech.com/gateway';
const DEFAULT_HISTORY_START = new Date('2025-01-01T00:00:00.000Z');
const TIGER_TRANSFER_NAMES = new Map([
  ['1', '银行入金'],
  ['3', '银行出金'],
]);

export interface TigerResolvedConfig {
  tigerId: string;
  account: string;
  privateKey: string;
  secretKey?: string;
  serverUrl: string;
  source: string;
}

/**
 * Quotes bare 64-bit integers outside Number.MAX_SAFE_INTEGER before JSON.parse
 * (mirrors official @tigeropenapi/tigeropen patchLargeIntegers).
 */
export function patchTigerLargeIntegers(text: string): string {
  const strings: string[] = [];
  const masked = text.replace(/"(?:[^"\\]|\\.)*"/g, (match) => {
    strings.push(match);
    return `\x01${strings.length - 1}\x01`;
  });
  const patched = masked.replace(
    /([:,[{]|^)\s*(-?\d{16,})(?![.\deE])/gm,
    (full, prefix: string, num: string) => {
      if (Number.isSafeInteger(Number(num))) return full;
      return `${prefix}"${num}"`;
    },
  );
  return patched.replace(
    /\x01(\d+)\x01/g,
    (_, idx: string) => strings[Number.parseInt(idx, 10)] ?? '',
  );
}

export function signTigerParams(
  params: Record<string, string>,
  privateKeyStr: string,
): string {
  const keys = Object.keys(params).sort();
  const content = keys.map((k) => `${k}=${params[k]}`).join('&');

  const trimmed = privateKeyStr.replace(/\\n/g, '\n').trim();
  let keyObj;
  if (trimmed.includes('-----BEGIN')) {
    keyObj = createPrivateKey(trimmed);
  } else {
    const der = Buffer.from(trimmed, 'base64');
    try {
      keyObj = createPrivateKey({ key: der, format: 'der', type: 'pkcs1' });
    } catch {
      keyObj = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    }
  }

  const signer = createSign('SHA1');
  signer.update(content);
  signer.end();
  return signer.sign(keyObj, 'base64');
}

export function buildTigerOccOptionSymbol(params: {
  underlying: string;
  expiry?: string; // '20260717' or '2026-07-17'
  strike?: number | string;
  right?: string; // 'CALL' | 'PUT' | 'C' | 'P'
  market?: SyncMarket;
}): string {
  const base = params.underlying.replace(/\.(US|HK)$/i, '').toUpperCase();
  const rawExp = String(params.expiry ?? '').replace(/-/g, '');
  const yymmdd = rawExp.length === 8 ? rawExp.slice(2) : rawExp;
  const cp = String(params.right ?? 'C').toUpperCase().startsWith('P')
    ? 'P'
    : 'C';
  const strikeNum = Math.round(Number(params.strike ?? 0) * 1000);
  const strikePadded = String(strikeNum).padStart(8, '0').replace(/^0+(?=\d{6})/, '');
  const suffix = (params.market ?? 'US') === 'HK' ? 'HK' : 'US';
  return `${base}${yymmdd}${cp}${strikePadded}.${suffix}`;
}

@Injectable()
export class TigerSyncService {
  private readonly logger = new Logger(TigerSyncService.name);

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

  private parsePropertiesFile(filePath: string): Record<string, string> {
    try {
      const content = readFileSync(filePath, 'utf8');
      const map: Record<string, string> = {};
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('!')) continue;
        const idx = line.indexOf('=');
        if (idx <= 0) continue;
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        map[k] = v;
      }
      return map;
    } catch {
      return {};
    }
  }

  resolveConfig(): TigerResolvedConfig | null {
    if (this.brokerConfigService) {
      const resolved = this.brokerConfigService.getResolvedCredentials('TIGER');
      if (
        resolved.source === 'DB' &&
        resolved.values.tigerId &&
        resolved.values.account &&
        resolved.values.privateKey
      ) {
        const isSandbox = (process.env.TIGER_ENV || '').toUpperCase() === 'SANDBOX';
        return {
          tigerId: resolved.values.tigerId,
          account: resolved.values.account,
          privateKey: resolved.values.privateKey,
          secretKey: resolved.values.secretKey || undefined,
          serverUrl:
            process.env.TIGER_SERVER_URL?.trim() ||
            (isSandbox ? SANDBOX_TIGER_URL : DEFAULT_TIGER_URL),
          source: 'database(encrypted)',
        };
      }
    }

    const candidates = [
      process.env.TIGER_PROPERTIES_PATH?.trim(),
      join(process.cwd(), 'tiger_openapi_config.properties'),
      join(homedir(), '.tigeropen', 'tiger_openapi_config.properties'),
    ].filter(Boolean) as string[];

    let fileProps: Record<string, string> = {};
    let source = 'env';
    for (const p of candidates) {
      if (existsSync(p)) {
        fileProps = this.parsePropertiesFile(p);
        source = p;
        break;
      }
    }

    const tigerId = (
      process.env.TIGER_ID ||
      process.env.TIGEROPEN_TIGER_ID ||
      fileProps.tiger_id ||
      ''
    ).trim();

    const account = (
      process.env.TIGER_ACCOUNT ||
      process.env.TIGEROPEN_ACCOUNT ||
      fileProps.account ||
      ''
    ).trim();

    let privateKey = (
      process.env.TIGER_PRIVATE_KEY ||
      process.env.TIGEROPEN_PRIVATE_KEY ||
      fileProps.private_key_pk8 ||
      fileProps.private_key_pk1 ||
      ''
    ).trim();

    const keyPath = process.env.TIGER_PRIVATE_KEY_PATH?.trim();
    if (!privateKey && keyPath && existsSync(keyPath)) {
      privateKey = readFileSync(keyPath, 'utf8').trim();
    }

    if (!tigerId || !account || !privateKey) {
      return null;
    }

    const isSandbox =
      (process.env.TIGER_ENV || fileProps.env || '').toUpperCase() ===
      'SANDBOX';
    const serverUrl =
      process.env.TIGER_SERVER_URL?.trim() ||
      process.env.TIGEROPEN_SERVER_URL?.trim() ||
      (isSandbox ? SANDBOX_TIGER_URL : DEFAULT_TIGER_URL);

    const secretKey = (
      process.env.TIGER_SECRET_KEY ||
      process.env.TIGEROPEN_SECRET_KEY ||
      fileProps.secret_key ||
      ''
    ).trim();

    return {
      tigerId,
      account,
      privateKey,
      secretKey: secretKey || undefined,
      serverUrl,
      source,
    };
  }

  async getStatus() {
    const cfg = this.resolveConfig();
    const orderCount = await this.tradeOrderRepo.count({
      where: { broker: 'TIGER' },
    });

    if (!cfg) {
      return {
        broker: 'TIGER' as const,
        name: '老虎证券',
        configured: false,
        connected: false,
        orderCount,
        accountMasked: null,
        mode: 'Tiger OpenAPI REST (RSA)',
        message:
          '未检测到老虎 OpenAPI 凭证（请配置 TIGER_ID / TIGER_ACCOUNT / TIGER_PRIVATE_KEY 或 ~/.tigeropen/tiger_openapi_config.properties）',
        requiredEnv: ['TIGER_ID', 'TIGER_ACCOUNT', 'TIGER_PRIVATE_KEY'],
      };
    }

    const masked =
      cfg.account.length > 4
        ? `${cfg.account.slice(0, 2)}***${cfg.account.slice(-2)}`
        : cfg.account;

    return {
      broker: 'TIGER' as const,
      name: '老虎证券',
      configured: true,
      connected: true,
      orderCount,
      accountMasked: masked,
      mode: 'Tiger OpenAPI REST (RSA)',
      message: `已加载老虎 OpenAPI 配置（账号 ${masked}）`,
      requiredEnv: ['TIGER_ID', 'TIGER_ACCOUNT', 'TIGER_PRIVATE_KEY'],
    };
  }

  private formatTimestamp(d = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  private async callTigerApi<T = any>(
    cfg: TigerResolvedConfig,
    method: string,
    bizParams: Record<string, unknown>,
    version = '2.0',
  ): Promise<T> {
    const payload: Record<string, unknown> = {
      account: cfg.account,
      lang: 'zh_CN',
      ...bizParams,
    };
    if (cfg.secretKey && !payload.secret_key) {
      payload.secret_key = cfg.secretKey;
    }

    const params: Record<string, string> = {
      tiger_id: cfg.tigerId,
      method,
      charset: 'UTF-8',
      sign_type: 'RSA',
      timestamp: this.formatTimestamp(),
      version,
      biz_content: JSON.stringify(payload),
    };
    params.sign = signTigerParams(params, cfg.privateKey);

    const resp = await fetch(cfg.serverUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        'User-Agent': 'openapi-typescript-sdk-0.5.11',
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(20_000),
    });

    const rawText = await resp.text();
    const parsed = JSON.parse(patchTigerLargeIntegers(rawText));
    if (parsed.code !== 0) {
      throw new Error(
        `Tiger OpenAPI error [${parsed.code}]: ${parsed.message || 'unknown error'}`,
      );
    }

    let data = parsed.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(patchTigerLargeIntegers(data));
      } catch {
        // keep raw string
      }
    }
    return data as T;
  }

  private static readonly KNOWN_TICKER_RENAMES: Record<string, string> = {
    'AIHS.US': 'VAI.US',
  };

  private normalizeTigerOrderSymbol(
    raw: any,
    renameByName?: Map<string, string>,
  ): {
    market: SyncMarket;
    symbol: string;
    underlyingSymbol: string;
    instrumentType: InstrumentType;
    contractMultiplier: number;
  } {
    const rawMarket = String(raw.market ?? '').toUpperCase();
    const secType = String(raw.secType ?? raw.sec_type ?? 'STK').toUpperCase();
    const market: SyncMarket =
      rawMarket === 'HK' || String(raw.currency ?? '').toUpperCase() === 'HKD'
        ? 'HK'
        : 'US';
    const rawSym = String(raw.symbol ?? '').trim().toUpperCase();

    if (secType === 'OPT') {
      const optSym =
        raw.expiry && raw.strike != null
          ? buildTigerOccOptionSymbol({
              underlying: rawSym,
              expiry: String(raw.expiry),
              strike: raw.strike,
              right: String(raw.right ?? 'C'),
              market,
            })
          : normalizeSymbol(`${String(raw.identifier ?? rawSym).replace(/\s+/g, '')}.${market}`);
      const underlying = normalizeSymbol(`${rawSym}.${market}`);
      return {
        market,
        symbol: optSym,
        underlyingSymbol: underlying,
        instrumentType: 'OPTION',
        contractMultiplier: Number(raw.multiplier) > 0 ? Number(raw.multiplier) : 100,
      };
    }

    if (secType === 'IOPT' || secType === 'WAR') {
      const cleanCode = rawSym.replace(/^0+(?=\d)/, '') || rawSym;
      const sym = normalizeSymbol(`${cleanCode}.HK`);
      const underlying = inferUnderlyingSymbol(sym, raw.name, 'CBBC');
      return {
        market: 'HK',
        symbol: sym,
        underlyingSymbol: underlying,
        instrumentType: 'CBBC',
        contractMultiplier: 1,
      };
    }

    const cleanStock =
      market === 'HK' && /^\d+$/.test(rawSym)
        ? `${Number(rawSym)}.HK`
        : `${rawSym.replace(/\.(US|HK)$/i, '')}.${market}`;
    let normSym = normalizeSymbol(cleanStock);
    const instType = inferInstrumentType(normSym, raw.name);
    if (instType === 'STOCK') {
      const explicitRename = TigerSyncService.KNOWN_TICKER_RENAMES[normSym];
      if (explicitRename) {
        normSym = explicitRename;
      } else if (renameByName && raw.name) {
        const nameKey = `${market}::${String(raw.name).trim().toLowerCase()}`;
        const liveSym = renameByName.get(nameKey);
        if (liveSym && liveSym !== normSym) {
          normSym = liveSym;
        }
      }
    }
    return {
      market,
      symbol: normSym,
      underlyingSymbol: inferUnderlyingSymbol(normSym, raw.name, instType),
      instrumentType: instType,
      contractMultiplier: getContractMultiplier(instType),
    };
  }

  async syncHistory(params: {
    market?: SyncMarketParam;
    mode?: SyncMode;
    startAt?: string;
    endAt?: string;
  }) {
    const cfg = this.resolveConfig();
    if (!cfg) {
      throw new BadRequestException(
        '老虎证券 OpenAPI 尚未配置凭证，请先在 apps/trade-backend/.env 中填写 TIGER_ID、TIGER_ACCOUNT 与 TIGER_PRIVATE_KEY（或配置 ~/.tigeropen/tiger_openapi_config.properties）',
      );
    }

    const startAt = params.startAt
      ? new Date(params.startAt)
      : DEFAULT_HISTORY_START;
    const endAt = params.endAt ? new Date(params.endAt) : new Date();
    const marketParam = params.market ?? 'ALL';
    const marketsToSync: SyncMarket[] =
      marketParam === 'ALL' ? ['US', 'HK'] : [marketParam];

    // Fetch live positions first so renamed tickers (e.g. AIHS.US -> VAI.US)
    // and IPO allotments (e.g. 6831.HK) can be normalized & reconciled automatically.
    const livePositionQtyMap = new Map<string, number>();
    const renameByName = new Map<string, string>();
    try {
      const posData = await this.callTigerApi<any>(cfg, 'positions', {});
      const posItems: any[] = Array.isArray(posData)
        ? posData
        : (posData?.items ?? []);
      for (const p of posItems) {
        const scale = Number(p.positionScale ?? 0);
        const qty =
          p.positionQty != null
            ? Number(p.positionQty)
            : Number(p.position ?? 0) / 10 ** Math.max(0, scale);
        const meta = this.normalizeTigerOrderSymbol(p);
        if (qty) {
          livePositionQtyMap.set(meta.symbol, qty);
        }
        if (meta.instrumentType === 'STOCK' && p.name) {
          renameByName.set(
            `${meta.market}::${String(p.name).trim().toLowerCase()}`,
            meta.symbol,
          );
        }
      }
    } catch (err) {
      this.logger.warn(
        `Tiger pre-sync positions skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const windows = buildTimeWindows(startAt, endAt, 90);
    const marketResults: Array<{
      account: 'MAIN';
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
    }> = [];
    let totalCashEvents = 0;
    let totalFunding = 0;

    for (const mkt of marketsToSync) {
      const rawOrdersMap = new Map<string, any>();
      const fillsByOrderId = new Map<
        string,
        Array<{ price: number; quantity: number }>
      >();

      for (const win of windows) {
        let pageToken: string | undefined;
        do {
          const data = await this.callTigerApi<any>(cfg, 'filled_orders', {
            market: mkt,
            start_date: win.startAt.getTime(),
            end_date: win.endAt.getTime(),
            limit: 100,
            show_charges: true,
            ...(pageToken ? { page_token: pageToken } : {}),
          });
          const items: any[] = Array.isArray(data) ? data : (data?.items ?? []);
          for (const item of items) {
            const rawId = String(item.id ?? item.orderId ?? item.order_id ?? '');
            if (!rawId) continue;
            rawOrdersMap.set(rawId, item);
          }
          pageToken = data?.nextPageToken ?? data?.next_page_token ?? undefined;
        } while (pageToken);

        // Best-effort execution fills for multi-fill precision
        try {
          const fmtYmd = (d: Date) =>
            d.toISOString().slice(0, 10).replace(/-/g, '');
          const txData = await this.callTigerApi<any>(
            cfg,
            'order_transactions',
            {
              since_date: fmtYmd(win.startAt),
              to_date: fmtYmd(win.endAt),
              limit: 300,
            },
          );
          const txItems: any[] = Array.isArray(txData)
            ? txData
            : (txData?.items ?? []);
          for (const tx of txItems) {
            const oid = String(tx.orderId ?? tx.order_id ?? '');
            if (!oid) continue;
            const list = fillsByOrderId.get(oid) ?? [];
            const scale = Number(tx.filledQuantityScale ?? 0);
            const qty =
              Number(tx.filledQuantity ?? tx.quantity ?? 0) /
              10 ** Math.max(0, scale);
            const price = Number(tx.filledPrice ?? tx.price ?? 0);
            if (qty > 0 && price >= 0) {
              list.push({ price, quantity: qty });
              fillsByOrderId.set(oid, list);
            }
          }
        } catch {
          // Optional fill enrichment
        }
      }

      const dbOrderIds = Array.from(rawOrdersMap.keys()).map(
        (id) => `TIGER:${id}`,
      );
      const existingRows =
        dbOrderIds.length > 0
          ? await this.tradeOrderRepo.find({
              where: { broker: 'TIGER', orderId: In(dbOrderIds) },
              select: ['orderId'],
            })
          : [];
      const existingSet = new Set(existingRows.map((r) => r.orderId));

      // Batch resolve HK stock Chinese names
      const hkStockSyms: string[] = [];
      for (const raw of rawOrdersMap.values()) {
        const meta = this.normalizeTigerOrderSymbol(raw, renameByName);
        if (
          meta.market === 'HK' &&
          meta.instrumentType === 'STOCK' &&
          !/[\u4e00-\u9fff]/.test(String(raw.name ?? ''))
        ) {
          hkStockSyms.push(meta.symbol);
        }
      }
      const cnMap =
        hkStockSyms.length > 0
          ? await this.quoteService.getChineseNames(hkStockSyms)
          : new Map<string, string>();

      let inserted = 0;
      let updated = 0;
      let ignoredZeroQty = 0;
      let failed = 0;

      for (const [rawId, raw] of rawOrdersMap.entries()) {
        try {
          const scale = Number(
            raw.filledQuantityScale ?? raw.totalQuantityScale ?? 0,
          );
          const executedQty =
            Number(raw.filledQuantity ?? raw.filled_quantity ?? 0) /
            10 ** Math.max(0, scale);
          if (executedQty <= 0) {
            ignoredZeroQty++;
            continue;
          }

          const meta = this.normalizeTigerOrderSymbol(raw, renameByName);
          const isBuy = String(raw.action ?? 'BUY').toUpperCase() === 'BUY';
          const quantity = isBuy ? executedQty : -executedQty;
          const price = normalizeMoney(
            raw.avgFillPrice ?? raw.avg_fill_price ?? raw.limitPrice ?? 0,
            4,
          );
          const fills = fillsByOrderId.get(rawId) ?? [];
          const fillQtySum = fills.reduce((s, f) => s + Math.abs(f.quantity), 0);

          let amount: number;
          if (Number(raw.filledCashAmount) > 0) {
            amount = roundHalfUp(Number(raw.filledCashAmount), 2);
          } else if (fills.length > 0 && Math.abs(fillQtySum - executedQty) < 1e-6) {
            amount = computeExactExecutionAmount(fills, meta.contractMultiplier);
          } else {
            amount = computeOrderAmount(
              price,
              executedQty,
              meta.contractMultiplier,
            );
          }

          const commission = Number(raw.commission ?? 0);
          const gst = Number(raw.gst ?? 0);
          const charges: Array<{ type?: string; name?: string; amount?: number }> =
            Array.isArray(raw.charges) ? raw.charges : [];
          const feeTotal =
            charges.length > 0
              ? roundHalfUp(
                  charges.reduce((s, c) => s + Math.abs(Number(c.amount ?? 0)), 0),
                  2,
                )
              : roundHalfUp(Math.abs(commission) + Math.abs(gst), 2);

          const rawTime =
            raw.latestTime ?? raw.updateTime ?? raw.openTime ?? Date.now();
          const tradeTime = new Date(Number(rawTime));
          const dbOrderId = `TIGER:${rawId}`;
          const currency =
            String(raw.currency ?? '').toUpperCase() ||
            (meta.market === 'HK' ? 'HKD' : 'USD');
          const stockName =
            cnMap.get(meta.symbol) || String(raw.name || meta.symbol);

          await this.tradeOrderRepo.upsert(
            {
              broker: 'TIGER',
              accountType: 'MAIN',
              orderId: dbOrderId,
              market: meta.market,
              symbol: meta.symbol,
              underlyingSymbol: meta.underlyingSymbol,
              stockName,
              side: isBuy ? 'BUY' : 'SELL',
              currency,
              quantity: Math.round(quantity),
              price,
              amount,
              instrumentType: meta.instrumentType,
              contractMultiplier: meta.contractMultiplier,
              orderStatus: 'Filled',
              orderTag: raw.liquidation ? 'MarginCall' : 'Normal',
              orderType: String(raw.orderType ?? 'LMT'),
              feeTotal,
              tradeTime,
            },
            ['orderId'],
          );

          if (existingSet.has(dbOrderId)) updated++;
          else inserted++;

          await this.tradeOrderFeeRepo.delete({
            broker: 'TIGER',
            orderId: dbOrderId,
          });

          const feeRows: TradeOrderFee[] = [];
          if (charges.length > 0) {
            for (const ch of charges) {
              const amt = normalizeMoney(Math.abs(Number(ch.amount ?? 0)), 4);
              if (amt <= 0) continue;
              const code = String(ch.type || 'Commission');
              feeRows.push(
                this.tradeOrderFeeRepo.create({
                  broker: 'TIGER',
                  accountType: 'MAIN',
                  orderId: dbOrderId,
                  market: meta.market,
                  feeCode: code,
                  feeName: mapFeeName(meta.market, code, ch.name),
                  amount: amt,
                  currency,
                }),
              );
            }
          } else if (feeTotal > 0) {
            if (Math.abs(commission) > 0) {
              feeRows.push(
                this.tradeOrderFeeRepo.create({
                  broker: 'TIGER',
                  accountType: 'MAIN',
                  orderId: dbOrderId,
                  market: meta.market,
                  feeCode: 'Commission',
                  feeName: '佣金及平台费',
                  amount: normalizeMoney(Math.abs(commission), 4),
                  currency,
                }),
              );
            }
            if (Math.abs(gst) > 0) {
              feeRows.push(
                this.tradeOrderFeeRepo.create({
                  broker: 'TIGER',
                  accountType: 'MAIN',
                  orderId: dbOrderId,
                  market: meta.market,
                  feeCode: 'GST',
                  feeName: '税费/规费',
                  amount: normalizeMoney(Math.abs(gst), 4),
                  currency,
                }),
              );
            }
          }
          if (feeRows.length > 0) {
            await this.tradeOrderFeeRepo.insert(feeRows);
          }
        } catch (err) {
          failed++;
          this.logger.error(
            `Tiger order sync failed id=${rawId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }

      marketResults.push({
        account: 'MAIN' as const,
        market: mkt,
        mode: params.mode ?? 'incremental',
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        discovered: rawOrdersMap.size,
        inserted,
        updated,
        skipped: 0,
        ignoredZeroQty,
        failed,
      });
    }

    // Best-effort cash flow, IPO allotment & deposit/withdrawal sync
    const cashRes = await this.syncTigerCashAndFunding(
      cfg,
      startAt,
      endAt,
      livePositionQtyMap,
    );
    totalCashEvents += cashRes.cashEventsSynced;
    totalFunding += cashRes.fundingSynced;

    return {
      broker: 'TIGER',
      total: marketResults.reduce((s, r) => s + r.discovered, 0),
      inserted: marketResults.reduce((s, r) => s + r.inserted, 0),
      updated: marketResults.reduce((s, r) => s + r.updated, 0),
      skipped: 0,
      ignoredZeroQty: marketResults.reduce((s, r) => s + r.ignoredZeroQty, 0),
      failed: marketResults.reduce((s, r) => s + r.failed, 0),
      cashEventsSynced: totalCashEvents,
      fundingRecordsSynced: totalFunding,
      markets: marketResults,
    };
  }

  private async fetchFundDetailsWindow(
    cfg: TigerResolvedConfig,
    startStr: string,
    endStr: string,
    depth = 0,
  ): Promise<any[]> {
    const res = await this.callTigerApi<any>(cfg, 'fund_details', {
      seg_types: ['SEC'],
      start_date: startStr,
      end_date: endStr,
      limit: 100,
    });
    const items: any[] = Array.isArray(res) ? res : (res?.items ?? []);
    const itemCount = Number(res?.itemCount ?? items.length);

    if (itemCount > 100 && depth < 3) {
      const sMs = Date.parse(`${startStr}T00:00:00Z`);
      const eMs = Date.parse(`${endStr}T00:00:00Z`);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs - sMs > 86_400_000) {
        const parts = Math.min(4, Math.max(2, Math.ceil(itemCount / 80)));
        const stepMs = Math.floor((eMs - sMs) / parts);
        const combined: any[] = [];
        for (let i = 0; i < parts; i++) {
          const partStartMs = i === 0 ? sMs : sMs + stepMs * i + 86_400_000;
          const partEndMs = i === parts - 1 ? eMs : sMs + stepMs * (i + 1);
          if (partStartMs > partEndMs) continue;
          const sub = await this.fetchFundDetailsWindow(
            cfg,
            new Date(partStartMs).toISOString().slice(0, 10),
            new Date(partEndMs).toISOString().slice(0, 10),
            depth + 1,
          );
          combined.push(...sub);
        }
        return combined;
      }
    }
    return items;
  }

  private extractTigerFundSymbol(
    item: any,
    market: SyncMarket,
  ): string {
    const explicit = String(item.symbol ?? '').trim();
    if (explicit) {
      const raw = explicit.includes('.') ? explicit : `${explicit}.${market}`;
      return (
        TigerSyncService.KNOWN_TICKER_RENAMES[normalizeSymbol(raw)] ??
        normalizeSymbol(raw)
      );
    }
    const desc = String(item.desc ?? item.description ?? '').trim();
    // Matches "TSLL-DIVIDEND", "01810-DIVIDEND", "NVDA DIVIDEND"
    const m = desc.match(/^([A-Z0-9.]+)[-\s]+(?:DIVIDEND|DIV|股息|分红|派息)/i);
    if (m?.[1]) {
      const token = m[1].toUpperCase();
      const raw =
        market === 'HK' && /^\d+$/.test(token)
          ? `${Number(token)}.HK`
          : token.includes('.')
            ? token
            : `${token}.${market}`;
      return (
        TigerSyncService.KNOWN_TICKER_RENAMES[normalizeSymbol(raw)] ??
        normalizeSymbol(raw)
      );
    }
    return 'ACCOUNT';
  }

  private async syncTigerCashAndFunding(
    cfg: TigerResolvedConfig,
    startAt: Date,
    endAt: Date,
    livePositionQtyMap: Map<string, number> = new Map(),
  ) {
    let cashEventsSynced = 0;
    let fundingSynced = 0;

    // 1. Deposits & Withdrawals (`transfer_fund`)
    try {
      const rawTransfers = await this.callTigerApi<any>(cfg, 'transfer_fund', {
        start_date: startAt.getTime(),
        end_date: endAt.getTime(),
        limit: 200,
      });
      const list: any[] = Array.isArray(rawTransfers)
        ? rawTransfers
        : (rawTransfers?.items ?? []);
      for (const item of list) {
        const amt = roundHalfUp(Number(item.amount ?? 0), 2);
        if (!Number.isFinite(amt) || amt === 0) continue;
        const dirStr = String(item.type ?? item.direction ?? '')
          .trim()
          .toUpperCase();
        const isWithdrawal =
          amt < 0 ||
          dirStr === '3' ||
          dirStr.includes('WITHDRAW') ||
          dirStr.includes('OUT');
        const signed = isWithdrawal ? -Math.abs(amt) : Math.abs(amt);
        const recordType: FundingRecordType = isWithdrawal
          ? 'WITHDRAWAL'
          : 'DEPOSIT';
        const cur = String(item.currency ?? 'USD').toUpperCase();
        const eventTime = new Date(
          item.updatedAt ?? item.createdAt ?? item.timestamp ?? Date.now(),
        );
        // 旧版对 type=3 用原始金额生成键，重同步时应修正原记录而非另插一笔。
        const keyAmount = dirStr === '3' ? amt : signed;
        const hash = createHash('sha256')
          .update(
            `TIGER|FUND|${item.id ?? ''}|${eventTime.toISOString()}|${keyAmount}|${cur}`,
          )
          .digest('hex')
          .slice(0, 32);

        await this.tradeFundingRepo.upsert(
          {
            broker: 'TIGER',
            eventKey: `TIGER|${hash}`,
            recordType,
            flowName:
              TIGER_TRANSFER_NAMES.get(dirStr) ?? String(item.type || recordType),
            amount: signed,
            absAmount: Math.abs(signed),
            currency: cur,
            description: String(item.remark ?? item.status ?? ''),
            eventTime,
          },
          ['eventKey'],
        );
        fundingSynced++;
      }
    } catch (err) {
      this.logger.warn(
        `Tiger transfer_fund skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // 2. Fund details (`fund_details` with seg_types: ['SEC']) for dividends / taxes / interest / FX / promo / IPO allotments
    const ipoAllotments: Array<{
      id: string;
      currency: string;
      market: SyncMarket;
      amount: number;
      businessDate: string;
      eventTime: Date;
    }> = [];
    const ipoTradeFees: Array<{
      id: string;
      currency: string;
      amount: number;
      businessDate: string;
    }> = [];

    try {
      const windows = buildTimeWindows(startAt, endAt, 105);
      const seenIds = new Set<string>();
      const allItems: any[] = [];
      for (const win of windows) {
        try {
          const items = await this.fetchFundDetailsWindow(
            cfg,
            win.startAt.toISOString().slice(0, 10),
            win.endAt.toISOString().slice(0, 10),
          );
          for (const it of items) {
            const id = String(it.id ?? '');
            if (id && seenIds.has(id)) continue;
            if (id) seenIds.add(id);
            allItems.push(it);
          }
        } catch (winErr) {
          this.logger.warn(
            `Tiger fund_details window ${win.startAt.toISOString().slice(0, 10)}..${win.endAt.toISOString().slice(0, 10)} skipped: ${winErr instanceof Error ? winErr.message : String(winErr)}`,
          );
        }
      }

      for (const item of allItems) {
        const amt = roundHalfUp(Number(item.amount ?? 0), 2);
        if (!Number.isFinite(amt) || amt === 0) continue;
        const typeStr = String(item.type ?? '').trim();
        const desc = String(item.desc ?? item.description ?? '').trim();
        const combined = `${typeStr} ${desc}`.trim();
        const cur = String(item.currency ?? 'USD').toUpperCase();
        const market: SyncMarket = cur === 'HKD' ? 'HK' : 'US';
        const businessDate = String(item.businessDate ?? '').slice(0, 10);
        const eventTime = new Date(
          item.updatedAt ??
            item.timestamp ??
            item.transactedAt ??
            (businessDate ? `${businessDate}T12:00:00Z` : Date.now()),
        );

        // Collect IPO allotment principal & allotment brokerage fee for order reconstruction
        if (typeStr === 'IPO' && amt < 0 && /中签|allot/i.test(desc)) {
          ipoAllotments.push({
            id: String(item.id ?? `${businessDate}_${Math.abs(amt)}`),
            currency: cur,
            market,
            amount: Math.abs(amt),
            businessDate,
            eventTime,
          });
          continue;
        }
        if (typeStr === 'IPO-中签交易费' && amt < 0) {
          ipoTradeFees.push({
            id: String(item.id ?? ''),
            currency: cur,
            amount: Math.abs(amt),
            businessDate,
          });
          continue;
        }

        let eventType: CashEventType | null = null;
        let flowName = typeStr || desc;
        if (
          typeStr === '分红税' ||
          /withholding|红利税|预扣税|股息税/i.test(combined)
        ) {
          eventType = 'DIVIDEND_FEE';
        } else if (
          typeStr === '分红' ||
          /dividend|股息|分红|派息/i.test(combined)
        ) {
          eventType = amt >= 0 ? 'DIVIDEND' : 'DIVIDEND_FEE';
        } else if (/short.*interest|融券息|借券息|融券利息/i.test(combined)) {
          eventType = 'SHORT_INTEREST';
        } else if (
          typeStr === '融资利息' ||
          (/interest|融资息|欠款利息/i.test(combined) && amt < 0)
        ) {
          eventType = 'DEBIT_INTEREST';
        } else if (
          typeStr === 'IPO-中签手续费' ||
          /IPO[- ]?手续费/i.test(combined)
        ) {
          eventType = 'IPO_HANDLING_FEE';
        } else if (
          (typeStr === '活动补贴' || /活动补贴|返佣|返现|现金券/i.test(combined)) &&
          amt > 0
        ) {
          eventType = 'PROMO_REWARD';
        } else if (/换汇/.test(typeStr)) {
          eventType = 'FX_CONVERSION';
          flowName =
            amt < 0
              ? 'Currency Conversion (Debit)'
              : 'Currency Conversion (Credit)';
        }
        if (!eventType) continue;

        const isAccountLevel =
          eventType === 'DEBIT_INTEREST' ||
          eventType === 'SHORT_INTEREST' ||
          eventType === 'IPO_HANDLING_FEE' ||
          eventType === 'PROMO_REWARD' ||
          eventType === 'FX_CONVERSION';

        const symbol = isAccountLevel
          ? 'ACCOUNT'
          : this.extractTigerFundSymbol(item, market);
        const underlyingSymbol =
          symbol === 'ACCOUNT'
            ? 'ACCOUNT'
            : inferUnderlyingSymbol(symbol, desc || typeStr);

        const hash = createHash('sha256')
          .update(
            `TIGER|CASH|${item.id ?? ''}|${eventTime.toISOString()}|${eventType}|${symbol}|${amt}|${cur}`,
          )
          .digest('hex')
          .slice(0, 32);

        await this.tradeCashEventRepo.upsert(
          {
            broker: 'TIGER',
            accountType: 'MAIN',
            eventKey: `TIGER|${hash}`,
            market,
            symbol,
            underlyingSymbol,
            eventType,
            flowName,
            amount: amt,
            currency: cur,
            settledQuantity: null,
            closeRemainingPosition: false,
            description: desc || typeStr,
            eventTime,
          },
          ['eventKey'],
        );
        cashEventsSynced++;
      }

      // 3. Reconstruct missing IPO allotment BUY orders (e.g. 6831.HK 绿茶集团)
      if (ipoAllotments.length > 0) {
        const dbSummaryRows = await this.tradeOrderRepo
          .createQueryBuilder('o')
          .select('o.symbol', 'symbol')
          .addSelect('MAX(o.stockName)', 'stockName')
          .addSelect('MAX(o.market)', 'market')
          .addSelect('MAX(o.currency)', 'currency')
          .addSelect('SUM(o.quantity)', 'netQty')
          .addSelect('MIN(o.tradeTime)', 'firstTradeTime')
          .where('o.broker = :broker', { broker: 'TIGER' })
          .andWhere('o.orderTag != :ipoTag', { ipoTag: 'IPO' })
          .groupBy('o.symbol')
          .getRawMany<{
            symbol: string;
            stockName: string;
            market: string;
            currency: string;
            netQty: string;
            firstTradeTime: string;
          }>();

        const missingLongCandidates = dbSummaryRows
          .map((r) => {
            const sym = normalizeSymbol(r.symbol);
            const liveQty = livePositionQtyMap.get(sym) ?? 0;
            const deficitQty = liveQty - Number(r.netQty); // > 0 means missing BUY shares
            return {
              symbol: sym,
              stockName: r.stockName,
              market: r.market as SyncMarket,
              currency: String(r.currency || 'HKD').toUpperCase(),
              deficitQty,
              firstTradeTime: new Date(r.firstTradeTime),
            };
          })
          .filter((c) => c.deficitQty > 0);

        for (const ipo of ipoAllotments) {
          const matched = missingLongCandidates.find(
            (c) =>
              c.currency === ipo.currency &&
              c.deficitQty > 0 &&
              c.firstTradeTime.getTime() >= ipo.eventTime.getTime() - 86_400_000,
          );
          if (!matched) continue;

          const pairedFee = ipoTradeFees
            .filter(
              (f) =>
                f.currency === ipo.currency &&
                f.businessDate === ipo.businessDate,
            )
            .reduce((s, f) => s + f.amount, 0);
          const feeTotal = roundHalfUp(pairedFee, 2);
          const unitPrice = normalizeMoney(ipo.amount / matched.deficitQty, 4);
          const dbOrderId = `TIGER:IPO_${ipo.id}`;

          await this.tradeOrderRepo.upsert(
            {
              broker: 'TIGER',
              accountType: 'MAIN',
              orderId: dbOrderId,
              market: matched.market,
              symbol: matched.symbol,
              underlyingSymbol: matched.symbol,
              stockName: matched.stockName,
              side: 'BUY',
              currency: ipo.currency,
              quantity: Math.round(matched.deficitQty),
              price: unitPrice,
              amount: roundHalfUp(ipo.amount, 2),
              instrumentType: 'STOCK',
              contractMultiplier: 1,
              orderStatus: 'Filled',
              orderTag: 'IPO',
              orderType: 'IPO中签',
              feeTotal,
              tradeTime: ipo.eventTime,
            },
            ['orderId'],
          );

          await this.tradeOrderFeeRepo.delete({
            broker: 'TIGER',
            orderId: dbOrderId,
          });
          if (feeTotal > 0) {
            await this.tradeOrderFeeRepo.insert(
              this.tradeOrderFeeRepo.create({
                broker: 'TIGER',
                accountType: 'MAIN',
                orderId: dbOrderId,
                market: matched.market,
                feeCode: 'IPOAllotmentFee',
                feeName: 'IPO中签交易费',
                amount: normalizeMoney(feeTotal, 4),
                currency: ipo.currency,
              }),
            );
          }
          matched.deficitQty = 0;
          this.logger.log(
            `Reconstructed Tiger IPO allotment order ${dbOrderId}: ${matched.symbol} BUY ${Math.round(ipo.amount / unitPrice)} @ ${unitPrice} (fee ${feeTotal} ${ipo.currency})`,
          );
        }
      }
    } catch (err) {
      this.logger.warn(
        `Tiger fund_details skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    return { cashEventsSynced, fundingSynced };
  }

  async reconcilePositions() {
    const cfg = this.resolveConfig();
    if (!cfg) {
      throw new BadRequestException(
        '老虎证券 OpenAPI 尚未配置凭证，无法执行实时持仓对账',
      );
    }

    const posData = await this.callTigerApi<any>(cfg, 'positions', {});
    const items: any[] = Array.isArray(posData)
      ? posData
      : (posData?.items ?? []);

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

    for (const p of items) {
      const scale = Number(p.positionScale ?? 0);
      const qty =
        p.positionQty != null
          ? Number(p.positionQty)
          : Number(p.position ?? 0) / 10 ** Math.max(0, scale);
      if (!qty) continue;
      const meta = this.normalizeTigerOrderSymbol(p);
      brokerMap.set(meta.symbol, {
        symbol: meta.symbol,
        stockName: String(p.name || meta.symbol),
        market: meta.market,
        instrumentType: meta.instrumentType,
        quantity: qty,
        costPrice: Number(p.averageCost ?? 0),
        currency:
          String(p.currency ?? '').toUpperCase() ||
          (meta.market === 'HK' ? 'HKD' : 'USD'),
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
      .where('o.broker = :broker', { broker: 'TIGER' })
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
      broker: 'TIGER',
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
