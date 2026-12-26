import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { In, Repository } from 'typeorm';

import { BrokerConfigService } from '../broker-config/broker-config.service';
import { QuoteService } from '../quote/quote.service';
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
import { statementDirectory } from './import-directory';
import { normalizeMoney } from '../utils/money';
import {
  getContractMultiplier,
  inferInstrumentType,
  inferMarketFromSymbol,
  inferUnderlyingSymbol,
  normalizeSymbol,
  roundHalfUp,
  type SyncMarket,
} from './sync.utils';

const IBKR_FLEX_SEND_URL =
  'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest';
const IBKR_USER_AGENT = 'Java/1.8.0_202';

function parseXmlTagAttributes(
  xml: string,
  tagName: string,
): Array<Record<string, string>> {
  const results: Array<Record<string, string>> = [];
  const tagRegex = new RegExp(`<${tagName}\\s+([^>]*?)\\s*/?>`, 'g');
  const attrRegex = /([A-Za-z0-9_:-]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(xml)) !== null) {
    const attrs: Record<string, string> = {};
    const body = match[1] ?? '';
    let am: RegExpExecArray | null;
    attrRegex.lastIndex = 0;
    while ((am = attrRegex.exec(body)) !== null) {
      attrs[am[1]!] = am[2]!
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
    }
    results.push(attrs);
  }
  return results;
}

function parseIbkrDateTime(raw?: string): Date {
  const s = (raw ?? '').trim();
  if (!s) return new Date();
  // Formats: "20260526;221747", "20260526", "2026-05-26;22:17:47", "2026-05-26"
  const mCompact = s.match(
    /^(\d{4})(\d{2})(\d{2})(?:[;T ](\d{2})(\d{2})(\d{2}))?/,
  );
  if (mCompact) {
    const [, y, mo, d, h = '12', mi = '00', se = '00'] = mCompact;
    return new Date(`${y}-${mo}-${d}T${h}:${mi}:${se}Z`);
  }
  const mIso = s.match(
    /^(\d{4}-\d{2}-\d{2})(?:[;T ](\d{2}:\d{2}:\d{2}))?/,
  );
  if (mIso) {
    return new Date(`${mIso[1]}T${mIso[2] || '12:00:00'}Z`);
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class IbkrSyncService {
  private readonly logger = new Logger(IbkrSyncService.name);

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

  private resolveCreds() {
    if (this.brokerConfigService) {
      const resolved = this.brokerConfigService.getResolvedCredentials('IBKR');
      return {
        source: resolved.source,
        accountId: resolved.values.accountId || '',
        flexToken: (resolved.values.flexToken || '').trim(),
        queryIds: (resolved.values.queryId || '')
          .split(/[,，\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
    }
    return {
      source: 'ENV' as const,
      accountId: (process.env.IBKR_ACCOUNT_ID || '').trim(),
      flexToken: (process.env.IBKR_FLEX_TOKEN || '').trim(),
      queryIds: (process.env.IBKR_FLEX_QUERY_ID || '')
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }

  async getStatus() {
    const creds = this.resolveCreds();
    const orderCount = await this.tradeOrderRepo.count({
      where: { broker: 'IBKR' },
    });
    const configured = Boolean(creds.flexToken && creds.queryIds.length > 0);
    const masked =
      creds.accountId.length > 4
        ? `${creds.accountId.slice(0, 2)}***${creds.accountId.slice(-3)}`
        : creds.accountId || null;

    return {
      broker: 'IBKR' as const,
      name: '盈透证券',
      configured,
      connected: configured,
      orderCount,
      accountMasked: masked,
      mode: 'IBKR Flex Web Service',
      message: configured
        ? `已配置盈透 Flex Web Service（账号 ${masked || '已配置'}，${creds.queryIds.length} 个查询 ID）`
        : '请在左侧「券商授权配置」填写盈透 Flex Token 与 Activity Flex Query ID',
      requiredEnv: ['IBKR_ACCOUNT_ID', 'IBKR_FLEX_TOKEN', 'IBKR_FLEX_QUERY_ID'],
    };
  }

  private async fetchFlexStatementXml(
    flexToken: string,
    queryId: string,
  ): Promise<string> {
    const sendUrl = `${IBKR_FLEX_SEND_URL}?t=${encodeURIComponent(flexToken)}&q=${encodeURIComponent(queryId)}&v=3`;
    const sendResp = await fetch(sendUrl, {
      headers: { 'User-Agent': IBKR_USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    });
    const sendText = await sendResp.text();
    if (!sendText.includes('<Status>Success</Status>')) {
      const errMatch = sendText.match(/<ErrorMessage>([^<]+)<\/ErrorMessage>/);
      throw new BadRequestException(
        `IBKR Flex Query ${queryId} 请求失败：${errMatch?.[1] || `HTTP ${sendResp.status}`}`,
      );
    }

    const refCode = sendText.match(/<ReferenceCode>([^<]+)<\/ReferenceCode>/)?.[1];
    const baseGetUrl =
      sendText.match(/<Url>([^<]+)<\/Url>/)?.[1] ||
      'https://gdcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement';
    if (!refCode) {
      throw new BadRequestException(
        `IBKR Flex Query ${queryId} 未返回 ReferenceCode`,
      );
    }

    const getUrl = `${baseGetUrl}?q=${encodeURIComponent(refCode)}&t=${encodeURIComponent(flexToken)}&v=3`;
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt > 0) await sleep(2000 * attempt);
      const resp = await fetch(getUrl, {
        headers: { 'User-Agent': IBKR_USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      });
      const xml = await resp.text();
      if (xml.includes('<FlexQueryResponse') || xml.includes('<FlexStatement')) {
        return xml;
      }
      if (xml.includes('<ErrorCode>1019</ErrorCode>')) {
        // Statement generation in progress, retry
        continue;
      }
      const errMatch = xml.match(/<ErrorMessage>([^<]+)<\/ErrorMessage>/);
      throw new BadRequestException(
        `IBKR Flex Query ${queryId} 下载失败：${errMatch?.[1] || `HTTP ${resp.status}`}`,
      );
    }
    throw new BadRequestException(
      `IBKR Flex Query ${queryId} 报表生成超时，请稍后重试`,
    );
  }

  private normalizeIbkrSymbol(attrs: Record<string, string>): {
    market: SyncMarket;
    symbol: string;
    underlyingSymbol: string;
    instrumentType: InstrumentType;
    contractMultiplier: number;
  } {
    const assetCat = (attrs.assetCategory || 'STK').toUpperCase();
    const cur = (attrs.currency || 'USD').toUpperCase();
    const exch = (attrs.listingExchange || attrs.exchange || '').toUpperCase();
    const market: SyncMarket =
      cur === 'HKD' || exch.includes('SEHK') || exch === 'HKEX' ? 'HK' : 'US';
    const rawSym = (attrs.symbol || '').trim().toUpperCase();

    if (assetCat === 'OPT' || assetCat === 'FOP') {
      const undRaw = (attrs.underlyingSymbol || rawSym.split(/\s+/)[0] || rawSym)
        .trim()
        .toUpperCase();
      const underlying = normalizeSymbol(
        market === 'HK' && /^\d+$/.test(undRaw)
          ? `${Number(undRaw)}.HK`
          : `${undRaw.replace(/\.(US|HK)$/i, '')}.${market}`,
      );
      const compactSym = normalizeSymbol(
        `${rawSym.replace(/\s+/g, '')}.${market}`,
      );
      const mult = Number(attrs.multiplier) > 0 ? Number(attrs.multiplier) : 100;
      return {
        market,
        symbol: compactSym,
        underlyingSymbol: underlying,
        instrumentType: 'OPTION',
        contractMultiplier: mult,
      };
    }

    const cleanStock =
      market === 'HK' && /^\d+$/.test(rawSym)
        ? `${Number(rawSym)}.HK`
        : `${rawSym.replace(/\.(US|HK)$/i, '')}.${market}`;
    const normSym = normalizeSymbol(cleanStock);
    const instType = inferInstrumentType(normSym, attrs.description);
    return {
      market,
      symbol: normSym,
      underlyingSymbol: inferUnderlyingSymbol(normSym, attrs.description, instType),
      instrumentType: instType,
      contractMultiplier: getContractMultiplier(instType),
    };
  }

  private readOpenPositions(xml: string) {
    // 按账户和代码选择明细层级，不能用一只股票的汇总行排除其他股票的 LOT。
    const groups = new Map<string, Record<string, string>[]>();
    for (const row of parseXmlTagAttributes(xml, 'OpenPosition')) {
      if (
        !row.symbol?.trim() ||
        !row.position?.trim() ||
        !Number.isFinite(Number(row.position))
      ) continue;
      const key = `${row.accountId ?? ''}::${this.normalizeIbkrSymbol(row).symbol}`;
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }

    return Array.from(groups.values()).flatMap((rows) => {
      const summary = rows.filter(
        (p) => p.levelOfDetail?.trim().toUpperCase() === 'SUMMARY',
      ).at(-1);
      if (summary) return [summary];
      const lots = rows.filter(
        (p) => p.levelOfDetail?.trim().toUpperCase() === 'LOT',
      );
      // 旧报表没有 levelOfDetail 时沿用最后一条持仓快照。
      return lots.length ? lots : rows.filter((p) => !p.levelOfDetail).slice(-1);
    });
  }

  async parseAndPersistFlexXml(xml: string) {
    const trades = parseXmlTagAttributes(xml, 'Trade');
    const cashTxns = parseXmlTagAttributes(xml, 'CashTransaction');
    const openPositions = this.readOpenPositions(xml);

    let inserted = 0;
    let updated = 0;
    let ignoredFxTrades = 0;
    let cashEventsSynced = 0;
    let fundingRecordsSynced = 0;

    // Filter out summary/order-level duplicates if both EXECUTION and ORDER exist
    const hasExecutions = trades.some(
      (t) => (t.levelOfDetail || '').toUpperCase() === 'EXECUTION',
    );
    const effectiveTrades = hasExecutions
      ? trades.filter(
          (t) =>
            !t.levelOfDetail ||
            t.levelOfDetail.toUpperCase() === 'EXECUTION',
        )
      : trades;

    const stockAndOptTrades = effectiveTrades.filter(
      (t) => (t.assetCategory || '').toUpperCase() !== 'CASH',
    );
    const fxTrades = effectiveTrades.filter(
      (t) => (t.assetCategory || '').toUpperCase() === 'CASH',
    );

    const dbOrderIds = stockAndOptTrades.map(
      (t) => `IBKR:${t.tradeID || t.transactionID || t.ibExecID || ''}`,
    );
    const existingRows =
      dbOrderIds.length > 0
        ? await this.tradeOrderRepo.find({
            where: { broker: 'IBKR', orderId: In(dbOrderIds) },
            select: ['orderId'],
          })
        : [];
    const existingSet = new Set(existingRows.map((r) => r.orderId));

    const hkSyms = stockAndOptTrades
      .map((t) => this.normalizeIbkrSymbol(t))
      .filter((m) => m.market === 'HK' && m.instrumentType === 'STOCK')
      .map((m) => m.symbol);
    const cnMap =
      hkSyms.length > 0
        ? await this.quoteService.getChineseNames(hkSyms)
        : new Map<string, string>();

    for (const t of stockAndOptTrades) {
      const rawId = t.tradeID || t.transactionID || t.ibExecID;
      if (!rawId) continue;
      const qtyRaw = Number(t.quantity ?? 0);
      if (!Number.isFinite(qtyRaw) || qtyRaw === 0) continue;

      const meta = this.normalizeIbkrSymbol(t);
      const side: 'BUY' | 'SELL' =
        (t.buySell || '').toUpperCase().startsWith('SELL') || qtyRaw < 0
          ? 'SELL'
          : 'BUY';
      const signedQty =
        side === 'SELL' ? -Math.abs(Math.round(qtyRaw)) : Math.abs(Math.round(qtyRaw));
      const price = normalizeMoney(Math.abs(Number(t.tradePrice ?? 0)), 4);
      const amount = roundHalfUp(
        Math.abs(Number(t.tradeMoney ?? t.proceeds ?? price * Math.abs(signedQty) * meta.contractMultiplier)),
        2,
      );
      const commission = Math.abs(Number(t.ibCommission ?? 0));
      const taxes = Math.abs(Number(t.taxes ?? 0));
      const feeTotal = roundHalfUp(commission + taxes, 2);
      const currency = (t.currency || (meta.market === 'HK' ? 'HKD' : 'USD')).toUpperCase();
      const stockName =
        cnMap.get(meta.symbol) || (t.description || meta.symbol).trim();
      const tradeTime = parseIbkrDateTime(t.dateTime || t.tradeDate);
      const dbOrderId = `IBKR:${rawId}`;

      await this.tradeOrderRepo.upsert(
        {
          broker: 'IBKR',
          accountType: 'MAIN',
          orderId: dbOrderId,
          market: meta.market,
          symbol: meta.symbol,
          underlyingSymbol: meta.underlyingSymbol,
          stockName,
          side,
          currency,
          quantity: signedQty,
          price,
          amount,
          instrumentType: meta.instrumentType,
          contractMultiplier: meta.contractMultiplier,
          orderStatus: 'Filled',
          orderTag: 'Normal',
          orderType: (t.orderType || 'LO').trim() || 'LO',
          feeTotal,
          tradeTime,
        },
        ['orderId'],
      );
      if (existingSet.has(dbOrderId)) updated++;
      else inserted++;

      await this.tradeOrderFeeRepo.delete({ broker: 'IBKR', orderId: dbOrderId });
      const feeRows: TradeOrderFee[] = [];
      if (commission > 0) {
        feeRows.push(
          this.tradeOrderFeeRepo.create({
            broker: 'IBKR',
            accountType: 'MAIN',
            orderId: dbOrderId,
            market: meta.market,
            feeCode: 'IBKRCommission',
            feeName: 'IBKR 佣金/交易所费用',
            amount: normalizeMoney(commission, 4),
            currency: (t.ibCommissionCurrency || currency).toUpperCase(),
          }),
        );
      }
      if (taxes > 0) {
        feeRows.push(
          this.tradeOrderFeeRepo.create({
            broker: 'IBKR',
            accountType: 'MAIN',
            orderId: dbOrderId,
            market: meta.market,
            feeCode: 'IBKRTax',
            feeName: '税费',
            amount: normalizeMoney(taxes, 4),
            currency,
          }),
        );
      }
      if (feeRows.length > 0) {
        await this.tradeOrderFeeRepo.insert(feeRows);
      }
    }

    // Record FX spot conversions (`assetCategory="CASH"`, e.g. USD.HKD) as FX_CONVERSION cash event pairs
    for (const fx of fxTrades) {
      ignoredFxTrades++;
      const rawId = fx.tradeID || fx.transactionID || fx.ibExecID || '';
      const pair = (fx.symbol || '').toUpperCase().split('.');
      if (pair.length !== 2) continue;
      const [baseCur, quoteCur] = pair as [string, string];
      const baseQty = roundHalfUp(Number(fx.quantity ?? 0), 2);
      const quoteAmt = roundHalfUp(Number(fx.proceeds ?? 0), 2);
      const eventTime = parseIbkrDateTime(fx.dateTime || fx.tradeDate);

      for (const [leg, cur, amt] of [
        ['BASE', baseCur, baseQty] as const,
        ['QUOTE', quoteCur, quoteAmt] as const,
      ]) {
        if (!Number.isFinite(amt) || amt === 0) continue;
        const hash = createHash('sha256')
          .update(`IBKR|FX|${rawId}|${leg}|${cur}|${amt}`)
          .digest('hex')
          .slice(0, 32);
        await this.tradeCashEventRepo.upsert(
          {
            broker: 'IBKR',
            accountType: 'MAIN',
            eventKey: `IBKR|${hash}`,
            market: cur === 'HKD' ? 'HK' : 'US',
            symbol: 'ACCOUNT',
            underlyingSymbol: 'ACCOUNT',
            eventType: 'FX_CONVERSION',
            flowName:
              amt < 0
                ? 'Currency Conversion (Debit)'
                : 'Currency Conversion (Credit)',
            amount: amt,
            currency: cur,
            settledQuantity: null,
            closeRemainingPosition: false,
            description: `IBKR 换汇 ${fx.symbol}`,
            eventTime,
          },
          ['eventKey'],
        );
        cashEventsSynced++;
      }
    }

    // Process CashTransactions (Deposits/Withdrawals, Dividends, Withholding Tax, Interest)
    for (const ct of cashTxns) {
      if (
        ct.levelOfDetail &&
        ct.levelOfDetail.toUpperCase() === 'SUMMARY'
      ) {
        continue;
      }
      const amt = roundHalfUp(Number(ct.amount ?? 0), 2);
      if (!Number.isFinite(amt) || amt === 0) continue;
      const typeStr = (ct.type || '').trim();
      const desc = (ct.description || typeStr).trim();
      const cur = (ct.currency || 'USD').toUpperCase();
      const market: SyncMarket = cur === 'HKD' ? 'HK' : 'US';
      const eventTime = parseIbkrDateTime(ct.dateTime || ct.reportDate);
      const rawId = ct.transactionID || ct.tradeID || '';

      if (/Deposits\/Withdrawals|Deposit|Withdrawal/i.test(typeStr)) {
        const recordType: FundingRecordType =
          amt >= 0 ? 'DEPOSIT' : 'WITHDRAWAL';
        const hash = createHash('sha256')
          .update(`IBKR|FUND|${rawId}|${eventTime.toISOString()}|${amt}|${cur}`)
          .digest('hex')
          .slice(0, 32);
        await this.tradeFundingRepo.upsert(
          {
            broker: 'IBKR',
            eventKey: `IBKR|${hash}`,
            recordType,
            flowName: typeStr,
            amount: amt,
            absAmount: Math.abs(amt),
            currency: cur,
            description: desc,
            eventTime,
          },
          ['eventKey'],
        );
        fundingRecordsSynced++;
        continue;
      }

      let eventType: CashEventType | null = null;
      if (/Withholding Tax/i.test(typeStr)) {
        eventType = 'DIVIDEND_FEE';
      } else if (/Dividends|Payment In Lieu/i.test(typeStr)) {
        eventType = amt >= 0 ? 'DIVIDEND' : 'DIVIDEND_FEE';
      } else if (/Broker Interest Paid/i.test(typeStr) || (/Interest/i.test(typeStr) && amt < 0)) {
        eventType = 'DEBIT_INTEREST';
      } else if (/Broker Interest Received/i.test(typeStr) && amt > 0) {
        eventType = 'PROMO_REWARD';
      } else if (/Other Fees/i.test(typeStr) && amt < 0) {
        eventType = 'CORP_ACTION_FEE';
      }
      if (!eventType) continue;

      const isAccountLevel =
        eventType === 'DEBIT_INTEREST' || eventType === 'PROMO_REWARD';
      const sym =
        !isAccountLevel && ct.symbol
          ? this.normalizeIbkrSymbol({
              symbol: ct.symbol,
              currency: cur,
              assetCategory: ct.assetCategory || 'STK',
              description: desc,
            }).symbol
          : 'ACCOUNT';
      const hash = createHash('sha256')
        .update(
          `IBKR|CASH|${rawId}|${eventTime.toISOString()}|${eventType}|${sym}|${amt}|${cur}`,
        )
        .digest('hex')
        .slice(0, 32);

      await this.tradeCashEventRepo.upsert(
        {
          broker: 'IBKR',
          accountType: 'MAIN',
          eventKey: `IBKR|${hash}`,
          market,
          symbol: sym,
          underlyingSymbol:
            sym === 'ACCOUNT' ? 'ACCOUNT' : inferUnderlyingSymbol(sym, desc),
          eventType,
          flowName: typeStr,
          amount: amt,
          currency: cur,
          settledQuantity: null,
          closeRemainingPosition: false,
          description: desc,
          eventTime,
        },
        ['eventKey'],
      );
      cashEventsSynced++;
    }

    return {
      discovered: stockAndOptTrades.length,
      inserted,
      updated,
      ignoredFxTrades,
      cashEventsSynced,
      fundingRecordsSynced,
      openPositions,
    };
  }

  async syncHistory() {
    const creds = this.resolveCreds();
    if (!creds.flexToken || creds.queryIds.length === 0) {
      throw new BadRequestException(
        '请先在「券商授权配置」中填写盈透 Flex Token 与 Activity Flex Query ID',
      );
    }

    let total = 0;
    let inserted = 0;
    let updated = 0;
    let cashEventsSynced = 0;
    let fundingRecordsSynced = 0;

    for (const qid of creds.queryIds) {
      const xml = await this.fetchFlexStatementXml(creds.flexToken, qid);
      const res = await this.parseAndPersistFlexXml(xml);
      total += res.discovered;
      inserted += res.inserted;
      updated += res.updated;
      cashEventsSynced += res.cashEventsSynced;
      fundingRecordsSynced += res.fundingRecordsSynced;
    }

    return {
      broker: 'IBKR',
      queryIds: creds.queryIds,
      total,
      inserted,
      updated,
      skipped: 0,
      ignoredZeroQty: 0,
      failed: 0,
      cashEventsSynced,
      fundingRecordsSynced,
      markets: [],
    };
  }

  async importXmlFolder(folderPath: string) {
    const { dir, files } = statementDirectory(folderPath, '.xml');
    if (files.length === 0) {
      throw new BadRequestException(`目录 ${dir} 中未找到任何 .xml 文件`);
    }

    let total = 0;
    let inserted = 0;
    let updated = 0;
    let cashEventsSynced = 0;
    let fundingRecordsSynced = 0;

    for (const f of files) {
      const xml = readFileSync(join(dir, f), 'utf8');
      const res = await this.parseAndPersistFlexXml(xml);
      total += res.discovered;
      inserted += res.inserted;
      updated += res.updated;
      cashEventsSynced += res.cashEventsSynced;
      fundingRecordsSynced += res.fundingRecordsSynced;
    }

    return {
      broker: 'IBKR',
      source: 'XML_ARCHIVE',
      filesParsed: files,
      total,
      inserted,
      updated,
      cashEventsSynced,
      fundingRecordsSynced,
    };
  }

  async reconcilePositions() {
    const creds = this.resolveCreds();
    const latestQid = creds.queryIds.at(-1);
    if (!creds.flexToken || !latestQid) {
      throw new BadRequestException(
        '请先在「券商授权配置」中填写盈透 Flex Token 与 Activity Flex Query ID',
      );
    }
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

    const xml = await this.fetchFlexStatementXml(creds.flexToken, latestQid);
    for (const p of this.readOpenPositions(xml)) {
      const qty = Number(p.position);
      if (!qty) continue;
      const meta = this.normalizeIbkrSymbol(p);
      const previous = brokerMap.get(meta.symbol);
      const quantity = (previous?.quantity ?? 0) + qty;
      if (!quantity) {
        brokerMap.delete(meta.symbol);
        continue;
      }
      const cost = Number(p.costBasisPrice ?? 0);
      brokerMap.set(meta.symbol, {
        symbol: meta.symbol,
        stockName: (p.description || meta.symbol).trim(),
        market: meta.market,
        instrumentType: meta.instrumentType,
        quantity,
        costPrice: previous
          ? (previous.costPrice * previous.quantity + cost * qty) / quantity
          : cost,
        currency: (p.currency || (meta.market === 'HK' ? 'HKD' : 'USD')).toUpperCase(),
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
      .where('o.broker = :broker', { broker: 'IBKR' })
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
      broker: 'IBKR',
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
