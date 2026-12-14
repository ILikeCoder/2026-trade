import type { InstrumentType, TradeCashEventItem } from '../types';

export function currencyPrefix(currency?: string): string {
  if (currency === 'HKD') return 'HK$';
  if (currency === 'USD') return '$';
  return '';
}

export function formatMoney(
  value: null | number | string | undefined,
  currency?: string,
): string {
  if (value === null || value === undefined || value === '') return '-';
  const n = Number(value);
  if (Number.isNaN(n)) return '-';
  const prefix = currencyPrefix(currency);
  const abs = Math.abs(n).toLocaleString('en-US', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  });
  return n < 0 ? `-${prefix}${abs}` : `${prefix}${abs}`;
}

export function formatSignedMoney(
  value: null | number | string | undefined,
  currency?: string,
): string {
  if (value === null || value === undefined || value === '') return '-';
  const n = Number(value);
  if (Number.isNaN(n)) return '-';
  const prefix = currencyPrefix(currency);
  const abs = Math.abs(n).toLocaleString('en-US', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  });
  if (n > 0) return `+${prefix}${abs}`;
  if (n < 0) return `-${prefix}${abs}`;
  return `${prefix}0.00`;
}

export function formatPrice(value: null | number | string | undefined): string {
  if (value === null || value === undefined || value === '') return '-';
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  if (n === 0) return '0（到期归零）';
  if (Math.abs(n) < 1) {
    return n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  }
  const fixed4 = n.toFixed(4);
  if (fixed4.endsWith('00')) {
    return n.toFixed(2);
  }
  return fixed4.replace(/0+$/, '');
}

export function formatSignedPercent(
  value: null | number | string | undefined,
): string {
  if (value === null || value === undefined || value === '') return '-';
  const n = Number(value);
  if (Number.isNaN(n)) return '-';
  const fixed = Math.abs(n).toFixed(2);
  if (n > 0) return `+${fixed}%`;
  if (n < 0) return `-${fixed}%`;
  return '0.00%';
}

export function pnlClass(v: number | undefined): string {
  if (!v) return 'text-slate-500 dark:text-slate-400';
  return v > 0
    ? 'text-rose-600 dark:text-rose-400'
    : 'text-emerald-600 dark:text-emerald-400';
}

export function pnlDarkClass(v: number | undefined): string {
  if (!v) return 'text-slate-300';
  return v > 0 ? 'text-rose-400' : 'text-emerald-400';
}

export function formatOptionSymbol(symbol: string): string {
  const main = symbol.replace(/\.US$/i, '');
  const match = main.match(/^([A-Z0-9]+)(\d{6})([CP])(\d+)$/i);
  if (!match) return symbol;
  const [, underlying, dateRaw, cp, strikeRaw] = match;
  const expiry = `20${dateRaw!.slice(0, 2)}-${dateRaw!.slice(2, 4)}-${dateRaw!.slice(4, 6)}`;
  const strike = Number(strikeRaw) / 1000;
  const strikeLabel = Number.isInteger(strike)
    ? String(strike)
    : strike.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${underlying} ${expiry} ${strikeLabel} ${cp!.toUpperCase() === 'C' ? 'Call' : 'Put'}`;
}

export function instrumentTagMeta(type?: InstrumentType): {
  color: string;
  label: string;
} {
  if (type === 'OPTION') return { color: 'purple', label: '期权' };
  if (type === 'CBBC') return { color: 'orange', label: '牛熊证' };
  return { color: 'blue', label: '正股' };
}

export function cashEventMeta(type: TradeCashEventItem['eventType']): {
  color: string;
  label: string;
} {
  switch (type) {
    case 'CBBC_SETTLEMENT': {
      return { color: 'volcano', label: '牛熊证爆证残值' };
    }
    case 'CORP_ACTION_FEE': {
      return { color: 'gold', label: '公司行动/爆证费' };
    }
    case 'DIVIDEND': {
      return { color: 'green', label: '现金分红' };
    }
    case 'DIVIDEND_FEE': {
      return { color: 'orange', label: '分红税/代收费' };
    }
    case 'SHORT_INTEREST': {
      return { color: 'default', label: '做空利息（参考）' };
    }
    case 'SPLIT_RESIDUAL': {
      return { color: 'cyan', label: '合股零股退还' };
    }
    default: {
      return { color: 'default', label: type };
    }
  }
}
