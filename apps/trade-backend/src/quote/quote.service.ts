import { Injectable } from '@nestjs/common';
import { Config, QuoteContext } from 'longport';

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
  private quoteCtx: QuoteContext;

  constructor() {
    this.initQuoteContext();
  }
  private async initQuoteContext() {
    const config = Config.fromEnv();
    this.quoteCtx = await QuoteContext.new(config);
  }
  /**
   * 获取“当前价”（港 / 美股统一）
   */
  async getQuote(symbol: string): Promise<{
    symbol: string;
    price: number;
    timestamp?: string;
  }> {
    // ⚠️ 注意：返回的是数组
    const res = await this.quoteCtx.quote([symbol]);

    if (!Array.isArray(res) || res.length === 0) {
      throw new Error(`No quote data for ${symbol}`);
    }

    const item = res[0];

    const price = this.extractCurrentPrice(item);

    if (price == null) {
      throw new Error(`Cannot resolve price for ${symbol}`);
    }

    return {
      symbol: item.symbol,
      price,
      timestamp: formatDateTime(item.timestamp),
    };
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
