import type { TradeOrder } from '../entities/trade-order.entity';
import type { AccountSummary, SymbolSummary } from '../types';
import { Lot, HoldingItem } from '../types';

type QuoteProvider = {
  getQuote(symbol: string): Promise<{
    symbol: string;
    price: number;
  }>;
  getQuotes(symbols: string[]): Promise<
    {
      symbol: string;
      price: number;
    }[]
  >;
};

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
    // 对期权：数量仍然是“张数”，但资金相关计算要乘以 100
    const isOption = o.instrumentType === 'OPTION';
    const moneyMultiplier = isOption ? 100 : 1;

    let remainQty = o.quantity; // BUY > 0, SELL < 0（股票=股数，期权=张数）

    const lots = getLots(symbol);

    while (remainQty !== 0 && lots.length > 0) {
      const head = lots[0];

      // 同方向（多对多 / 空对空）直接累积
      if (Math.sign(head.qty) === Math.sign(remainQty)) {
        break;
      }

      const matchedQty = Math.min(Math.abs(head.qty), Math.abs(remainQty));

      // FIFO 已实现盈亏（支持做空）
      // 股票：price 差 * 股数
      // 期权：price 差 * 张数 * 100（合约乘数）
      realizedPnl +=
        (price - head.price) *
        matchedQty *
        moneyMultiplier *
        Math.sign(head.qty);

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
      // 股票：价格 * 股数
      // 期权：价格 * 张数 * 100
      const isOptionLot = orders.find((o) => o.symbol === symbol)?.instrumentType === 'OPTION';
      const moneyMultiplier = isOptionLot ? 100 : 1;
      cost += Math.abs(l.qty) * l.price * moneyMultiplier;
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
  quoteProvider: QuoteProvider,
): Promise<AccountSummary> {
  const { realizedPnl, holdingMap } = calculatePnlWithShortSupport(orders);

  // ⭐ 使用 toFixed 来避免浮点数精度问题
  const buyAmount = Number(
    orders
      .filter((o) => o.side === 'BUY')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  const sellAmount = Number(
    orders
      .filter((o) => o.side === 'SELL')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  const totalFee = Number(
    orders.reduce((s, o) => s + Number(o.feeTotal || 0), 0).toFixed(2),
  );

  // 只统计多头持仓（qty > 0），不计入空头
  const holdingCount = Array.from(holdingMap.values()).filter(
    (h) => h.qty > 0,
  ).length;

  // 📊 计算未实现盈亏（持仓盈亏）
  let unrealizedPnl = 0;

  // 获取当前所有持仓的行情价
  const symbols = Array.from(holdingMap.keys()).filter((symbol) => {
    const holding = holdingMap.get(symbol)!;
    return holding.qty !== 0; // 有持仓的才需要获取行情
  });

  if (symbols.length > 0) {
    try {
      const quotes = await quoteProvider.getQuotes(symbols);

      if (Array.isArray(quotes)) {
        for (const quote of quotes) {
          const symbol = quote.symbol;
          const holding = holdingMap.get(symbol);
          if (holding) {
            const marketValue = holding.qty * quote.price;
            unrealizedPnl += marketValue - holding.cost;
          }
        }
      }
    } catch (error) {
      console.warn('⚠️ 获取行情失败，未实现盈亏计算为 0:', error);
      unrealizedPnl = 0;
    }
  }

  // 确保精度
  unrealizedPnl = Number(unrealizedPnl.toFixed(2));

  return {
    orderCount: orders.length,
    buyAmount,
    sellAmount,
    totalFee,

    realizedPnl: Number(realizedPnl.toFixed(2)),
    unrealizedPnl,
    totalPnl: Number((realizedPnl + unrealizedPnl - totalFee).toFixed(2)),

    holdingCount, // 当前持有多少只股票
  };
}

export async function buildSymbolSummary(
  orders: TradeOrder[],
  symbol: string,
  quoteProvider: QuoteProvider,
): Promise<SymbolSummary> {
  const { realizedPnl, holdingMap } = calculatePnlWithShortSupport(orders);

  const holding = holdingMap.get(symbol);
  const holdingQty = holding?.qty ?? 0;

  // ⭐ 按时间排序
  const sortedOrders = [...orders].sort(
    (a, b) => new Date(a.tradeTime).getTime() - new Date(b.tradeTime).getTime(),
  );

  // 找出最后一次清仓（持仓变为 0）的位置
  let currentHolding = 0;
  let lastClearIdx = -1;

  for (let i = 0; i < sortedOrders.length; i++) {
    const o = sortedOrders[i];
    // 直接用 quantity（BUY 为正，SELL 为负）
    currentHolding += o.quantity;

    // 如果清仓了，记录位置
    if (currentHolding === 0) {
      lastClearIdx = i;
    }
  }

  // 获取当前建仓周期的订单（从最后清仓之后开始）
  const cycleStartIdx = lastClearIdx + 1;
  const currentCycleOrders = sortedOrders.slice(cycleStartIdx);

  // 📊 buyAmount 和 sellAmount：所有历史订单总额（用于显示交易统计）
  const buyAmount = Number(
    sortedOrders
      .filter((o) => o.side === 'BUY')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  const sellAmount = Number(
    sortedOrders
      .filter((o) => o.side === 'SELL')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  // 手续费用全部订单计算
  const totalFee = Number(
    orders.reduce((s, o) => s + Number(o.feeTotal || 0), 0).toFixed(2),
  );

  // 🔄 只基于当前建仓周期计算持仓成本
  const cycleOnlyBuyAmount = Number(
    currentCycleOrders
      .filter((o) => o.side === 'BUY')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  const cycleOnlySellAmount = Number(
    currentCycleOrders
      .filter((o) => o.side === 'SELL')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  // 摊薄成本 = (当前周期买入 - 当前周期卖出) / 当前持仓数量
  const dilutedCostTotal = cycleOnlyBuyAmount - cycleOnlySellAmount;
  const holdingCost =
    holdingQty !== 0
      ? Number((dilutedCostTotal / Math.abs(holdingQty)).toFixed(2))
      : 0;

  let currentPrice = 0;
  let marketValue = 0;
  let unrealizedPnl = 0;

  if (holdingQty !== 0) {
    try {
      const quote = await quoteProvider.getQuote(symbol);
      currentPrice = quote.price;
      marketValue = holdingQty * currentPrice;
      unrealizedPnl = Number((marketValue - dilutedCostTotal).toFixed(2));
    } catch (error) {
      console.warn('⚠️ 获取行情失败，未实现盈亏计算为 0:', error);
    }
  }

  // ⭐ 总盈亏 = 当前市值 + 总卖出 - 总买入 - 总费用
  // 这样与券商的计算方式一致
  const allBuyAmount = Number(
    sortedOrders
      .filter((o) => o.side === 'BUY')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  const allSellAmount = Number(
    sortedOrders
      .filter((o) => o.side === 'SELL')
      .reduce((s, o) => s + Math.abs(Number(o.amount)), 0)
      .toFixed(2),
  );

  const totalPnlCalc = Number(
    (marketValue + allSellAmount - allBuyAmount - totalFee).toFixed(2),
  );

  return {
    symbol,

    orderCount: orders.length,
    buyAmount,
    sellAmount,
    totalFee,

    holdingQty,
    holdingCost,
    avgHoldingPrice: holdingCost,

    currentPrice,
    marketValue,

    realizedPnl: Number(realizedPnl.toFixed(2)),
    unrealizedPnl,
    totalPnl: totalPnlCalc,
  };
}
