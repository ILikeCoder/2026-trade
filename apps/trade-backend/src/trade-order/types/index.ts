export type Lot = {
  qty: number; // 正数表示多头，负数表示空头
  price: number;
};

export type HoldingItem = {
  symbol: string;
  qty: number; // 净持仓
  cost: number; // 剩余成本（绝对值）
  avgPrice: number; // 平均价
};
// 账户汇总
export type AccountSummary = {
  orderCount: number; // 总成交笔数
  buyAmount: number; // 总买入金额
  sellAmount: number; // 总卖出金额
  totalFee: number; // 总手续费

  realizedPnl: number; // 已实现盈亏（含股票 + 期权）
  unrealizedPnl: number; // 未实现盈亏（当前持仓）
  totalPnl: number; // 总盈亏 = realized + unrealized - fee

  holdingCount: number; // 当前持仓股票数（多少只）
};

// 单股票汇总
export type SymbolSummary = {
  symbol: string;

  orderCount: number;
  buyAmount: number;
  sellAmount: number;
  totalFee: number;

  holdingQty: number;
  holdingCost: number;
  avgHoldingPrice: number;

  currentPrice: number;
  marketValue: number;

  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
};
