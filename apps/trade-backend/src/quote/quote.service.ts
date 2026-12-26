import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Config, QuoteContext, type SecurityQuote } from 'longport';
import { BrokerConfigService } from '../broker-config/broker-config.service';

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
  private readonly logger = new Logger(QuoteService.name);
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
  private quoteCtx?: Promise<QuoteContext>;

  constructor(private readonly brokerConfigService: BrokerConfigService) {
    brokerConfigService.onConfigChanged((broker) => {
      if (broker !== 'LONGPORT') return;
      this.quoteCtx = undefined;
      this.quoteCache.clear();
      this.chineseNameCache.clear();
    });
  }

  private async createQuoteContext() {
    const { source, values } = this.brokerConfigService.getResolvedCredentials('LONGPORT');
    const { appKey, appSecret, accessToken } = values;
    const config =
      source === 'DB' && appKey && appSecret && accessToken
        ? new Config({ appKey, appSecret, accessToken, enablePrintQuotePackages: false })
        : Config.fromEnv();
    return QuoteContext.new(config);
  }

  private getQuoteContext(): Promise<QuoteContext> {
    if (!this.quoteCtx) {
      // 共用连接中的 Promise；旧连接的失败不能清空热更新后的新连接。
      const pending = this.createQuoteContext().catch(() => {
        if (this.quoteCtx === pending) this.quoteCtx = undefined;
        throw new ServiceUnavailableException('长桥行情连接失败，请检查凭证或稍后重试');
      });
      this.quoteCtx = pending;
    }

    return this.quoteCtx;
  }

  /**
   * 获取“当前价”（港 / 美股统一）
   */
  async getQuote(symbol: string): Promise<QuoteResult> {
    const [quote] = await this.getQuotes([symbol]);
    if (!quote) throw new NotFoundException('未找到可用行情，请检查证券代码');
    return quote;
  }

  async getQuotes(symbols: string[]): Promise<QuoteResult[]> {
    const uniqueSymbols = new Set<string>();
    for (const symbol of symbols) {
      const code = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
      if (!code) continue;
      if (!/^\.?[A-Z0-9]+(?:[.-][A-Z0-9]+)*\.[A-Z]{2,6}$/.test(code)) {
        this.logger.warn('跳过格式不正确的证券代码');
        continue;
      }
      uniqueSymbols.add(code);
    }
    if (!uniqueSymbols.size) {
      throw new BadRequestException('请提供有效的证券代码，如 1810.HK 或 AAPL.US');
    }
    const now = Date.now();
    const quotes: QuoteResult[] = [];
    const missingSymbols: string[] = [];

    for (const symbol of uniqueSymbols) {
      const cached = this.quoteCache.get(symbol);

      if (cached && cached.expiresAt > now) {
        quotes.push(cached.value);
      } else {
        missingSymbols.push(symbol);
      }
    }

    if (missingSymbols.length === 0) {
      return quotes;
    }

    const context = this.getQuoteContext();
    const quoteCtx = await context;
    let res: SecurityQuote[];
    try {
      res = await quoteCtx.quote(missingSymbols);
    } catch (error) {
      if (/invalid symbol|unknown symbol|symbol not found|invalid security/i.test(String(error))) {
        throw new BadRequestException('无效的证券代码');
      }
      throw new ServiceUnavailableException('长桥行情服务暂不可用');
    }

    for (const item of Array.isArray(res) ? res : []) {
      if (!item?.symbol) continue;
      const price = this.extractCurrentPrice(item);

      if (price == null) {
        this.logger.warn(`跳过无有效价格的标的 ${item.symbol}`);
        continue;
      }

      const value = {
        symbol: item.symbol,
        price,
        timestamp: formatDateTime(item.timestamp),
      };

      if (context === this.quoteCtx) {
        this.quoteCache.set(item.symbol, {
          expiresAt: now + this.cacheTtlMs,
          value,
        });
      }
      quotes.push(value);
    }

    if (!quotes.length) {
      throw new NotFoundException('未找到可用行情，请检查证券代码');
    }
    return quotes;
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

    const context = this.getQuoteContext();
    const quoteCtx = await context;
    const applyItems = (items: any[]) => {
      for (const item of items) {
        const sym = String(item.symbol ?? '')
          .trim()
          .toUpperCase();
        const cn = String(item.nameCn || item.nameHk || '').trim();
        if (!sym) continue;
        if (context === this.quoteCtx) {
          this.chineseNameCache.set(sym, {
            expiresAt: now + this.nameCacheTtlMs,
            value: cn,
          });
        }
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
  private extractCurrentPrice(item: SecurityQuote): number | null {
    for (const value of [
      item.lastDone,
      item.postMarketQuote?.lastDone,
      item.preMarketQuote?.lastDone,
      item.prevClose,
    ]) {
      const price = Number(value);
      if (Number.isFinite(price) && price > 0) return price;
    }

    return null;
  }
}
