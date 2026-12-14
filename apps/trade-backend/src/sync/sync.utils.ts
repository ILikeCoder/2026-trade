import { createHash } from 'crypto';
import type { InstrumentType } from '../trade-order/entities/trade-order.entity';
import type { CashEventType } from '../trade-order/entities/trade-cash-event.entity';
import type { FundingRecordType } from '../trade-order/entities/trade-funding-record.entity';
import { normalizeMoney } from '../utils/money';

export type SyncMarket = 'US' | 'HK';
export type SyncMarketParam = SyncMarket | 'ALL';
export type SyncMode = 'incremental' | 'full';

export interface TimeWindow {
  startAt: Date;
  endAt: Date;
}

const US_OPTION_SYMBOL_REGEX = /^([A-Z0-9]+)\d{6}[CP]\d+\.US$/i;
// HKEX CBBC (牛熊证) standard code range: 50000 - 69999
const HK_CBBC_SYMBOL_REGEX = /^[56]\d{4}\.HK$/i;
const HK_CBBC_NAME_REGEX = /[牛熊][A-Z]?$/;

const HK_CBBC_UNDERLYING_MAP: Array<{ pattern: RegExp; underlying: string }> = [
  { pattern: /小米|XIAMI|XIAOMI/i, underlying: '1810.HK' },
  { pattern: /腾讯|騰訊|TENCENT/i, underlying: '700.HK' },
  { pattern: /阿里|ALIBABA|BABA/i, underlying: '9988.HK' },
  { pattern: /美团|美團|MEITUAN/i, underlying: '3690.HK' },
  { pattern: /恒指|恆指|HSI/i, underlying: 'HSI.HK' },
  { pattern: /比亚迪|比亞迪|BYD/i, underlying: '1211.HK' },
  { pattern: /港交所|HKEX/i, underlying: '388.HK' },
  { pattern: /中芯|SMIC/i, underlying: '981.HK' },
  { pattern: /小鹏|小鵬|XPENG/i, underlying: '9868.HK' },
  { pattern: /理想|LI AUTO/i, underlying: '2015.HK' },
  { pattern: /快手|KUAISHOU/i, underlying: '1024.HK' },
  { pattern: /京东|京東|JD/i, underlying: '9618.HK' },
  { pattern: /百度|BAIDU/i, underlying: '9888.HK' },
  { pattern: /网易|網易|NETEASE/i, underlying: '9999.HK' },
  { pattern: /宁德|寧德|CATL/i, underlying: '3750.HK' },
  { pattern: /泡泡|POPMART/i, underlying: '9992.HK' },
];

export function roundHalfUp(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const sign = value < 0 ? -1 : 1;
  // Add small epsilon to prevent binary float half-way underflow (e.g. 6585.825 -> 6585.8249999999998)
  const scaled = Math.abs(value) * factor + 1e-9;
  const rounded = Math.floor(scaled + 0.5) / factor;
  return rounded === 0 ? 0 : sign * rounded;
}

export function normalizeSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (upper.endsWith('.HK')) {
    const code = upper.slice(0, -3).replace(/^0+/, '') || '0';
    return `${code}.HK`;
  }
  return upper;
}

export function inferUnderlyingSymbol(
  symbol: string,
  stockName = '',
  instrumentType?: InstrumentType,
): string {
  const normalized = normalizeSymbol(symbol);
  const type = instrumentType ?? inferInstrumentType(normalized, stockName);

  if (type === 'OPTION') {
    const match = normalized.match(US_OPTION_SYMBOL_REGEX);
    if (match?.[1]) {
      return `${match[1].toUpperCase()}.US`;
    }
  }

  if (type === 'CBBC') {
    const target = `${stockName} ${normalized}`;
    for (const rule of HK_CBBC_UNDERLYING_MAP) {
      if (rule.pattern.test(target)) {
        return rule.underlying;
      }
    }
  }

  return normalized;
}

export function inferMarketFromSymbol(
  symbol: string,
  fallback: SyncMarket = 'US',
): SyncMarket {
  const upper = symbol.trim().toUpperCase();
  if (upper.endsWith('.HK')) {
    return 'HK';
  }
  if (upper.endsWith('.US')) {
    return 'US';
  }
  return fallback;
}

export function inferInstrumentType(
  symbol: string,
  stockName = '',
): InstrumentType {
  const trimmedSymbol = symbol.trim().toUpperCase();
  const trimmedName = stockName.trim();

  if (US_OPTION_SYMBOL_REGEX.test(trimmedSymbol)) {
    return 'OPTION';
  }

  if (
    HK_CBBC_SYMBOL_REGEX.test(trimmedSymbol) ||
    (trimmedSymbol.endsWith('.HK') && HK_CBBC_NAME_REGEX.test(trimmedName))
  ) {
    return 'CBBC';
  }

  return 'STOCK';
}

export function getContractMultiplier(instrumentType: InstrumentType): number {
  return instrumentType === 'OPTION' ? 100 : 1;
}

/**
 * 统一正数成交金额：price * |qty| * contractMultiplier（金融半入保留 2 位小数）
 */
export function computeOrderAmount(
  executedPrice: number,
  executedQty: number,
  contractMultiplier: number,
): number {
  const raw = executedPrice * Math.abs(executedQty) * contractMultiplier;
  return roundHalfUp(raw, 2);
}

/**
 * 基于逐笔成交明细（historyExecutions）精确汇总单笔订单总金额，避免均价截断导致 0.01 误差
 */
export function computeExactExecutionAmount(
  fills: Array<{ price: number; quantity: number }>,
  contractMultiplier: number,
): number {
  const raw = fills.reduce(
    (sum, fill) =>
      sum + Number(fill.price) * Math.abs(Number(fill.quantity)) * contractMultiplier,
    0,
  );
  return roundHalfUp(raw, 2);
}

/**
 * 将时间范围切分为固定天数的窗口，避免 LongPort 单次查询超过条数或时间跨度限制
 */
export function buildTimeWindows(
  startAt: Date,
  endAt: Date,
  windowDays = 60,
): TimeWindow[] {
  const windows: TimeWindow[] = [];
  const stepMs = windowDays * 24 * 60 * 60 * 1000;
  let cursor = startAt.getTime();
  const endMs = endAt.getTime();

  if (cursor >= endMs) {
    return [{ startAt: new Date(cursor), endAt: new Date(endMs) }];
  }

  while (cursor < endMs) {
    const next = Math.min(cursor + stepMs, endMs);
    windows.push({
      startAt: new Date(cursor),
      endAt: new Date(next),
    });
    cursor = next;
  }

  return windows;
}

/**
 * 兼容 LongPort SDK 枚举数字与 toJSON 字符串
 */
export function normalizeEnumLabel(
  val: unknown,
  fallbackMap: Record<number, string>,
): string {
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  if (typeof val === 'number' && fallbackMap[val]) {
    return fallbackMap[val];
  }
  return val != null ? String(val) : 'Unknown';
}

export const ORDER_STATUS_LABELS: Record<number, string> = {
  0: 'Unknown',
  1: 'NotReported',
  2: 'ReplacedNotReported',
  3: 'ProtectedNotReported',
  4: 'VarietiesNotReported',
  5: 'Filled',
  6: 'WaitToNew',
  7: 'New',
  8: 'WaitToReplace',
  9: 'PendingReplace',
  10: 'Replaced',
  11: 'PartialFilled',
  12: 'WaitToCancel',
  13: 'PendingCancel',
  14: 'Rejected',
  15: 'Canceled',
  16: 'Expired',
  17: 'PartialWithdrawal',
};

export const ORDER_TAG_LABELS: Record<number, string> = {
  0: 'Unknown',
  1: 'Normal',
  2: 'LongTerm',
  3: 'Grey',
  4: 'MarginCall',
  5: 'Offline',
  6: 'Creditor',
  7: 'Debtor',
  8: 'NonExercise',
  9: 'AllocatedSub',
};

export const ORDER_TYPE_LABELS: Record<number, string> = {
  0: 'Unknown',
  1: 'LO',
  2: 'ELO',
  3: 'MO',
  4: 'AO',
  5: 'ALO',
  6: 'ODD',
  7: 'LIT',
  8: 'MIT',
  9: 'TSLPAMT',
  10: 'TSLPPCT',
  11: 'TSMAMT',
  12: 'TSMPCT',
  13: 'SLO',
};

export const TERMINAL_ORDER_STATUSES = new Set([
  'Filled',
  'PartialWithdrawal',
  'Expired',
  'Canceled',
]);

/* =========================
   手续费中文名映射
========================= */
const HK_FEE_NAME_MAP: Record<string, string> = {
  Commission: '佣金',
  PlatformFee: '平台费',
  StampDuty: '印花税',
  ClearingFee: '交收费',
  TradingFee: '交易费',
  TransactionLevy: '交易征费',
  FRCTransactionLevy: '会财局交易征费',
  TransactionSystemUsageFee: '交易系统使用费',
};

const US_FEE_NAME_MAP: Record<string, string> = {
  Commission: '佣金',
  PlatformFee: '平台费',
  CATFee: '综合审计跟踪费用',
  ClearingFee: '交收费',
  SECTransactionFee: '证监会费',
  SecuritiesAndExchangeCommissionSECFee: '证监会费',
  TradingActivityFee: '交易活动费',
  OptionsCommission: '期权佣金',
  OptionsPlatformFee: '期权平台费',
  OptionsClearingFee: 'OCC 交收费',
  OptionsExchangeFee: '期权交易所费',
  OptionsRegulatoryFee: '期权监管费',
  OptionsSFCFee: '期权证监会费',
  OptionsTradingActivityFee: '期权交易活动费',
};

export function mapFeeName(
  market: SyncMarket,
  code: string,
  brokerName?: string,
): string {
  const mapped =
    market === 'HK' ? HK_FEE_NAME_MAP[code] : US_FEE_NAME_MAP[code];
  if (mapped) {
    return mapped;
  }
  if (brokerName && brokerName.trim().length > 0) {
    return brokerName.trim();
  }
  return code || '其他交易费用';
}

export function extractFeeTotal(chargeDetail: {
  totalAmount?: unknown;
  items?: Array<{ fees?: Array<{ amount?: unknown }> }>;
} | null | undefined): number {
  if (!chargeDetail) {
    return 0;
  }
  if (
    chargeDetail.totalAmount !== null &&
    chargeDetail.totalAmount !== undefined &&
    String(chargeDetail.totalAmount).trim() !== ''
  ) {
    return normalizeMoney(chargeDetail.totalAmount as any, 2);
  }
  const sum = (chargeDetail.items ?? [])
    .flatMap((group) => group.fees ?? [])
    .reduce((acc, fee) => acc + normalizeMoney(fee.amount as any, 4), 0);
  return Number(sum.toFixed(2));
}

export function resolveTradeTime(params: {
  executionTime?: Date | null;
  history?: Array<{ status?: unknown; time?: Date | string | null }>;
  updatedAt?: Date | string | null;
  submittedAt?: Date | string | null;
}): Date {
  if (params.executionTime) {
    return new Date(params.executionTime);
  }

  if (Array.isArray(params.history) && params.history.length > 0) {
    const filledTimes = params.history
      .filter((h) => {
        const label = normalizeEnumLabel(h.status, ORDER_STATUS_LABELS);
        return (
          (label === 'Filled' || label === 'PartialFilled') && h.time != null
        );
      })
      .map((h) => new Date(h.time!).getTime())
      .filter((t) => !Number.isNaN(t));

    if (filledTimes.length > 0) {
      return new Date(Math.max(...filledTimes));
    }
  }

  if (params.updatedAt) {
    return new Date(params.updatedAt);
  }

  if (params.submittedAt) {
    return new Date(params.submittedAt);
  }

  return new Date();
}

export type RawCashFlowInput = {
  transactionFlowName: string;
  businessTime: Date | string;
  balance: string | number;
  currency: string;
  symbol?: string | null;
  description?: string | null;
};

export type ParsedCashEvent = {
  eventKey: string;
  market: SyncMarket;
  symbol: string;
  underlyingSymbol: string;
  eventType: CashEventType;
  flowName: string;
  amount: number;
  currency: string;
  settledQuantity: number | null;
  closeRemainingPosition: boolean;
  description: string;
  eventTime: Date;
};

const SYMBOL_IN_DESC_REGEX = /(?:#|\b)(\d{4,5}\.HK|[A-Z][A-Z0-9]{0,9}\.US)\b/i;
const SPLIT_US_SYMBOL_REGEX = /^([A-Z][A-Z0-9]{0,9})\(US[A-Z0-9]+\)/i;
const HELD_QTY_REGEX = /Held:\s*(\d+)/i;

export function extractSymbolFromCashFlow(
  cf: RawCashFlowInput,
): string | null {
  if (cf.symbol && cf.symbol.trim().length > 0) {
    return normalizeSymbol(cf.symbol);
  }
  const desc = (cf.description ?? '').trim();
  if (!desc) return null;

  const directMatch = desc.match(SYMBOL_IN_DESC_REGEX);
  if (directMatch?.[1]) {
    return normalizeSymbol(directMatch[1]);
  }

  const splitMatch = desc.match(SPLIT_US_SYMBOL_REGEX);
  if (splitMatch?.[1]) {
    return `${splitMatch[1].toUpperCase()}.US`;
  }

  return null;
}

export function parseCashFlowToEvent(
  cf: RawCashFlowInput,
  occurrenceIndex = 0,
  knownUnderlyingMap?: Map<string, string>,
  accountType: 'MAIN' | 'SUB' = 'MAIN',
): ParsedCashEvent | null {
  const flowName = (cf.transactionFlowName ?? '').trim();
  const desc = (cf.description ?? '').trim();
  const amount = roundHalfUp(Number(cf.balance ?? 0), 2);
  if (!Number.isFinite(amount) || amount === 0) {
    return null;
  }

  let eventType: CashEventType | null = null;
  let settledQuantity: number | null = null;
  let closeRemainingPosition = false;

  if (flowName === 'Cash Dividend') {
    eventType = 'DIVIDEND';
  } else if (flowName === 'Credit Corporate Action Funds') {
    eventType = 'CBBC_SETTLEMENT';
    const heldMatch = desc.match(HELD_QTY_REGEX);
    if (heldMatch?.[1]) {
      settledQuantity = -Number(heldMatch[1]);
    }
  } else if (flowName === 'CO Other FEE') {
    const extracted = extractSymbolFromCashFlow(cf);
    const isCbbc = extracted ? inferInstrumentType(extracted, desc) === 'CBBC' : false;
    eventType = isCbbc ? 'CORP_ACTION_FEE' : 'DIVIDEND_FEE';
  } else if (
    flowName === 'Others' &&
    /split|cash residual|consolidation|reverse/i.test(desc)
  ) {
    eventType = 'SPLIT_RESIDUAL';
    closeRemainingPosition = true;
  } else if (flowName === 'Short Selling Interest') {
    eventType = 'SHORT_INTEREST';
  } else if (flowName === 'Debit Interest') {
    eventType = 'DEBIT_INTEREST';
  } else if (flowName === 'IPO Financing Interest') {
    eventType = 'IPO_INTEREST';
  } else if (flowName === 'SBL Stamp Duty Fee') {
    eventType = 'SBL_FEE';
  } else if (flowName === 'IPO Handling Fee') {
    eventType = 'IPO_HANDLING_FEE';
  } else if (flowName === 'Placement' || flowName === 'Redemption') {
    eventType = 'MMF_FLOW';
  } else if (flowName === 'Promotion Adjustment Credit') {
    eventType = 'PROMO_REWARD';
  } else if (
    flowName === 'Currency Conversion (Credit)' ||
    flowName === 'Currency Conversion (Debit)'
  ) {
    eventType = 'FX_CONVERSION';
  } else {
    return null;
  }

  const isAccountLevelEvent =
    eventType === 'DEBIT_INTEREST' ||
    eventType === 'IPO_INTEREST' ||
    eventType === 'SBL_FEE' ||
    eventType === 'IPO_HANDLING_FEE' ||
    eventType === 'MMF_FLOW' ||
    eventType === 'PROMO_REWARD' ||
    eventType === 'FX_CONVERSION';
  const extractedSymbol = isAccountLevelEvent
    ? null
    : extractSymbolFromCashFlow(cf);
  const symbol = extractedSymbol ?? (isAccountLevelEvent ? 'ACCOUNT' : null);
  if (!symbol) {
    return null;
  }

  const market =
    symbol === 'ACCOUNT'
      ? cf.currency?.toUpperCase() === 'HKD'
        ? 'HK'
        : 'US'
      : inferMarketFromSymbol(
          symbol,
          cf.currency?.toUpperCase() === 'HKD' ? 'HK' : 'US',
        );
  const underlyingSymbol =
    symbol === 'ACCOUNT'
      ? 'ACCOUNT'
      : (knownUnderlyingMap?.get(symbol) ?? inferUnderlyingSymbol(symbol, desc));
  const eventTime = new Date(cf.businessTime);
  const baseHashInput = [
    eventTime.toISOString(),
    flowName,
    symbol,
    amount.toFixed(2),
    cf.currency,
    desc,
    String(occurrenceIndex),
  ].join('|');
  const hashInput =
    accountType === 'SUB' ? `SUB|${baseHashInput}` : baseHashInput;
  const eventKey = createHash('sha256').update(hashInput).digest('hex').slice(0, 32);

  return {
    eventKey,
    market,
    symbol,
    underlyingSymbol,
    eventType,
    flowName,
    amount,
    currency: cf.currency,
    settledQuantity,
    closeRemainingPosition,
    description: desc,
    eventTime,
  };
}

export type ParsedFundingRecord = {
  eventKey: string;
  recordType: FundingRecordType;
  flowName: string;
  amount: number;
  absAmount: number;
  currency: string;
  description: string;
  eventTime: Date;
};

export function parseCashFlowToFundingRecord(
  cf: RawCashFlowInput,
  occurrenceIndex = 0,
): ParsedFundingRecord | null {
  const flowName = (cf.transactionFlowName ?? '').trim();
  const amount = roundHalfUp(Number(cf.balance ?? 0), 2);
  if (!Number.isFinite(amount) || amount === 0) {
    return null;
  }

  let recordType: FundingRecordType | null = null;
  if (flowName === 'Deposit Cash') {
    recordType = 'DEPOSIT';
  } else if (flowName === 'Cash Withdrawal') {
    recordType = 'WITHDRAWAL';
  } else if (flowName === 'mainsubcashtransfer') {
    recordType = amount > 0 ? 'TRANSFER_IN' : 'TRANSFER_OUT';
  } else {
    return null;
  }

  const desc = (cf.description ?? '').trim();
  const eventTime = new Date(cf.businessTime);
  const currency = (cf.currency ?? 'HKD').trim().toUpperCase();
  const hashInput = [
    'FUNDING',
    eventTime.toISOString(),
    flowName,
    amount.toFixed(2),
    currency,
    desc,
    String(occurrenceIndex),
  ].join('|');
  const eventKey = createHash('sha256')
    .update(hashInput)
    .digest('hex')
    .slice(0, 32);

  return {
    eventKey,
    recordType,
    flowName,
    amount,
    absAmount: Math.abs(amount),
    currency,
    description: desc,
    eventTime,
  };
}
