import { Config, QuoteContext } from 'longport';
import type { TradeOrder } from '../entities/trade-order.entity';
import type { AccountSummary, SymbolSummary } from '../types';
import { Lot, HoldingItem } from '../types';

/**
 * ⭐ 核心：统一取“当前价”
 */
function extractCurrentPrice(item: any): number | null {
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

// 获取行情价
async function getQuote(symbol: string): Promise<{
  symbol: string;
  price: number;
}> {
  const config = Config.fromEnv();
  const quoteCtx = await QuoteContext.new(config);
  // ⚠️ 注意：返回的是数组
  const res = await quoteCtx.quote([symbol]);

  if (!Array.isArray(res) || res.length === 0) {
    throw new Error(`No quote data for ${symbol}`);
  }

  const item = res[0];

  const price = extractCurrentPrice(item);

  if (price == null) {
    throw new Error(`Cannot resolve price for ${symbol}`);
  }

  return {
    symbol: item.symbol,
    price,
  };
}

export function calculatePnlWithShortSupport(orders: TradeOrder[]): {
  realizedPnl: number;
  holdingMap: Map<string, HoldingItem>;
} {
  let realizedPnl = 0;

  /**
   * 每个 symbol 一个 FIFO 队列
   * qty > 0: 多头
   * qty < 0: 空头
   */
  const lotMap = new Map<string, Lot[]>();

  const getLots = (symbol: string): Lot[] => {
    if (!lotMap.has(symbol)) {
      lotMap.set(symbol, []);
    }
    return lotMap.get(symbol)!;
  };

  for (const o of orders) {
    const symbol = o.symbol;
    const price = Number(o.price);
    let remainQty = o.quantity; // BUY > 0, SELL < 0

    const lots = getLots(symbol);

    while (remainQty !== 0 && lots.length > 0) {
      const head = lots[0];

      // 同方向（多对多 / 空对空）直接累积
      if (Math.sign(head.qty) === Math.sign(remainQty)) {
        break;
      }

      const matchedQty = Math.min(Math.abs(head.qty), Math.abs(remainQty));

      // FIFO 已实现盈亏（支持做空）
      realizedPnl += (price - head.price) * matchedQty * Math.sign(head.qty);

      // 更新剩余
      head.qty += matchedQty * Math.sign(remainQty);
      remainQty -= matchedQty * Math.sign(remainQty);

      if (head.qty === 0) {
        lots.shift();
      }
    }

    // 剩余未匹配部分，进入队列
    if (remainQty !== 0) {
      lots.push({ qty: remainQty, price });
    }
  }

  /**
   * 构建 holdingMap（账户最终持仓）
   */
  const holdingMap = new Map<string, HoldingItem>();

  for (const [symbol, lots] of lotMap.entries()) {
    let qty = 0;
    let cost = 0;

    for (const l of lots) {
      qty += l.qty;
      // 成本累计：|数量| * 价格
      cost += Math.abs(l.qty) * l.price;
    }

    if (qty !== 0) {
      holdingMap.set(symbol, {
        symbol,
        qty,
        cost,
        avgPrice: cost / Math.abs(qty),
      });
    }
  }

  return {
    realizedPnl,
    holdingMap,
  };
}
export async function buildAccountSummary(
  orders: TradeOrder[],
): Promise<AccountSummary> {
  const { realizedPnl, holdingMap } = calculatePnlWithShortSupport(orders);

  const buyAmount = orders
    .filter((o) => o.side === 'BUY')
    .reduce((s, o) => s + Number(o.amount), 0);

  const sellAmount = orders
    .filter((o) => o.side === 'SELL')
    .reduce((s, o) => s + Number(o.amount), 0);

  const totalFee = orders.reduce((s, o) => s + Number(o.feeTotal || 0), 0);

  // 只统计多头持仓（qty > 0），不计入空头
  const holdingCount = Array.from(holdingMap.values()).filter(
    (h) => h.qty > 0,
  ).length;

  return {
    orderCount: orders.length,
    buyAmount,
    sellAmount,
    totalFee,

    realizedPnl,
    unrealizedPnl: 0, // 账户视角不算未实现
    totalPnl: realizedPnl - totalFee,

    holdingCount, // 当前持有多少只股票
  };
}

export async function buildSymbolSummary(
  orders: TradeOrder[],
  symbol: string,
): Promise<SymbolSummary> {
  const { realizedPnl, holdingMap } = calculatePnlWithShortSupport(orders);

  const holding = holdingMap.get(symbol);

  const holdingQty = holding?.qty ?? 0;
  const holdingCost = holding?.cost ?? 0;

  const buyAmount = orders
    .filter((o) => o.side === 'BUY')
    .reduce((s, o) => s + Number(o.amount), 0);

  const sellAmount = orders
    .filter((o) => o.side === 'SELL')
    .reduce((s, o) => s + Number(o.amount), 0);

  const totalFee = orders.reduce((s, o) => s + Number(o.feeTotal || 0), 0);

  let currentPrice = 0;
  let marketValue = 0;
  let unrealizedPnl = 0;

  if (holdingQty !== 0) {
    const quote = await getQuote(symbol);
    currentPrice = quote.price;
    marketValue = holdingQty * currentPrice;
    unrealizedPnl = marketValue - holdingCost;
  }

  return {
    symbol,

    orderCount: orders.length,
    buyAmount,
    sellAmount,
    totalFee,

    holdingQty,
    holdingCost,
    avgHoldingPrice: holdingQty !== 0 ? holdingCost / Math.abs(holdingQty) : 0,

    currentPrice,
    marketValue,

    realizedPnl,
    unrealizedPnl,
    totalPnl: realizedPnl + unrealizedPnl - totalFee,
  };
}
