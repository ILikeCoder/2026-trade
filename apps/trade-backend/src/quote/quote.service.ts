import { Injectable } from '@nestjs/common';
import { Config, QuoteContext } from 'longport';

type QuoteResult = {
  symbol: string;
  price: number;
  timestamp?: string;
};

export function formatDateTime(input: Date): string {
  const d = new Date(input);

  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    `${d.getFullYear()}-` +
    `${pad(d.getMonth() + 1)}-` +
    `${pad(d.getDate())} ` +
    `${pad(d.getHours())}:` +
    `${pad(d.getMinutes())}:` +
    `${pad(d.getSeconds())}`
  );
}
@Injectable()
export class QuoteService {
  private readonly cacheTtlMs = 60_000;
  private readonly nameCacheTtlMs = 24 * 60 * 60 * 1000;
  private readonly quoteCache = new Map<
    string,
    {
      expiresAt: number;
      value: QuoteResult;
    }
  >();
  private readonly chineseNameCache = new Map<
    string,
    {
      expiresAt: number;
      value: string;
    }
  >();
  private quoteCtx?: QuoteContext;
  private quoteCtxPromise?: Promise<QuoteContext>;

  private async getQuoteContext() {
    if (this.quoteCtx) {
      return this.quoteCtx;
    }

    if (this.quoteCtxPromise) {
      return this.quoteCtxPromise;
    }

    const config = Config.fromEnv();
    this.quoteCtxPromise = QuoteContext.new(config)
      .then((quoteCtx) => {
        this.quoteCtx = quoteCtx;
        return quoteCtx;
      })
      .finally(() => {
        this.quoteCtxPromise = undefined;
      });

    return this.quoteCtxPromise;
  }

  /**
   * 获取“当前价”（港 / 美股统一）
   */
  async getQuote(symbol: string): Promise<{
    symbol: string;
    price: number;
    timestamp?: string;
  }> {
    const quotes = await this.getQuotes([symbol]);
    const quote = quotes[0];

    if (!quote) {
      throw new Error(`No quote data for ${symbol}`);
    }

    return quote;
  }

  async getQuotes(symbols: string[]): Promise<QuoteResult[]> {
    const uniqueSymbols = Array.from(
      new Set(symbols.map((symbol) => symbol?.trim()).filter(Boolean)),
    );
    const now = Date.now();
    const cachedQuotes: QuoteResult[] = [];
    const missingSymbols: string[] = [];

    for (const symbol of uniqueSymbols) {
      const cached = this.quoteCache.get(symbol);

      if (cached && cached.expiresAt > now) {
        cachedQuotes.push(cached.value);
      } else {
        missingSymbols.push(symbol);
      }
    }

    if (missingSymbols.length === 0) {
      return cachedQuotes;
    }

    const quoteCtx = await this.getQuoteContext();
    const res = await quoteCtx.quote(missingSymbols);

    if (!Array.isArray(res) || res.length === 0) {
      throw new Error(`No quote data for ${missingSymbols.join(',')}`);
    }

    const freshQuotes = res.map((item) => {
      const price = this.extractCurrentPrice(item);

      if (price == null) {
        throw new Error(`Cannot resolve price for ${item.symbol}`);
      }

      const value = {
        symbol: item.symbol,
        price,
        timestamp: formatDateTime(item.timestamp),
      };

      this.quoteCache.set(item.symbol, {
        expiresAt: now + this.cacheTtlMs,
        value,
      });

      return value;
    });

    return [...cachedQuotes, ...freshQuotes];
  }

  /**
   * 批量获取标的中文简称（基于长桥 staticInfo，24h 内存缓存）
   */
  async getChineseNames(symbols: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const uniqueSymbols = Array.from(
      new Set(symbols.map((s) => s?.trim().toUpperCase()).filter(Boolean)),
    );
    if (uniqueSymbols.length === 0) return result;

    const now = Date.now();
    const missing: string[] = [];

    for (const sym of uniqueSymbols) {
      const cached = this.chineseNameCache.get(sym);
      if (cached && cached.expiresAt > now) {
        if (cached.value) result.set(sym, cached.value);
      } else {
        missing.push(sym);
      }
    }

    if (missing.length === 0) return result;

    const quoteCtx = await this.getQuoteContext();
    const applyItems = (items: any[]) => {
      for (const item of items) {
        const sym = String(item.symbol ?? '').trim().toUpperCase();
        const cn = String(item.nameCn || item.nameHk || '').trim();
        if (!sym) continue;
        this.chineseNameCache.set(sym, {
          expiresAt: now + this.nameCacheTtlMs,
          value: cn,
        });
        if (cn) result.set(sym, cn);
      }
    };

    try {
      const infoList = await quoteCtx.staticInfo(missing);
      if (Array.isArray(infoList)) {
        applyItems(infoList);
      }
    } catch {
      for (const sym of missing) {
        try {
          const single = await quoteCtx.staticInfo([sym]);
          if (Array.isArray(single)) {
            applyItems(single);
          }
        } catch {
          // 单只退市或无静态信息时跳过，不影响其他标的
        }
      }
    }

    return result;
  }

  /**
   * ⭐ 核心：统一取“当前价”
   */
  private extractCurrentPrice(item: any): number | null {
    // 1️⃣ 正常盘（港股 / 美股通用）
    if (item.lastDone) {
      return Number(item.lastDone);
    }

    // 2️⃣ 美股盘后
    if (item.postMarketQuote?.lastDone) {
      return Number(item.postMarketQuote.lastDone);
    }

    // 3️⃣ 美股盘前
    if (item.preMarketQuote?.lastDone) {
      return Number(item.preMarketQuote.lastDone);
    }

    // 4️⃣ 兜底：昨收
    if (item.prevClose) {
      return Number(item.prevClose);
    }

    return null;
  }
}
