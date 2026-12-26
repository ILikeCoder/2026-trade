export type BrokerType = 'HSTONG' | 'IBKR' | 'LONGPORT' | 'TIGER';
export type BrokerFilter = 'ALL' | BrokerType;
export type AccountMode = 'COMBINED' | 'MAIN' | 'SUB';
export type MarketFilter = 'HK' | 'US';
export type InstrumentType = 'CBBC' | 'OPTION' | 'STOCK';

export interface BrokerStatusItem {
  accountMasked?: null | string;
  broker: BrokerType;
  configured: boolean;
  connected: boolean;
  deviceBindInstalled?: boolean;
  gatewayAddress?: string;
  gatewayReachable?: boolean;
  hasSubAccount?: boolean;
  message: string;
  mode: string;
  name: string;
  orderCount: number;
  requiredEnv: string[];
  sdkLoaded?: boolean;
}

export type BrokersStatusMap = Record<BrokerType, BrokerStatusItem>;

export interface FeeBreakdownItem {
  amount: number;
  count: number;
  currency: string;
  feeCode: string;
  feeName: string;
  market: 'HK' | 'US';
}

export interface MarketOverview {
  buyAmount: number;
  corpActionFee: number;
  currency: string;
  derivativeOrderCount: number;
  derivativePnl: number;
  dividendFee: number;
  dividendGross: number;
  dividendNet: number;
  market: 'HK' | 'US';
  openHoldingCount: number;
  orderCount: number;
  realizedPnl: number;
  sellAmount: number;
  shortInterest: number;
  splitResidualAmount?: number;
  stockOrderCount: number;
  stockPnl: number;
  totalFee: number;
  totalPnl: number;
  tradeFee: number;
  underlyingCount: number;
  unrealizedPnl: number;
}

export type FundingRecordType =
  | 'DEPOSIT'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'WITHDRAWAL';

export interface FundingSummary {
  byCurrency: {
    hkd: {
      deposit: number;
      netDeposit: number;
      netTransfer: number;
      transferIn: number;
      transferOut: number;
      withdrawal: number;
    };
    usd: {
      deposit: number;
      netDeposit: number;
      netTransfer: number;
      transferIn: number;
      transferOut: number;
      withdrawal: number;
    };
  };
  combinedHkd: {
    netDeposit: number;
    netTransfer: number;
    totalDeposit: number;
    totalNetInflow: number;
    totalWithdrawal: number;
  };
  combinedUsd: {
    netDeposit: number;
    netTransfer: number;
    totalDeposit: number;
    totalNetInflow: number;
    totalWithdrawal: number;
  };
  depositCount: number;
  totalCount: number;
  transferInCount: number;
  transferOutCount: number;
  withdrawalCount: number;
}

export interface FundingRecordItem {
  absAmount: number;
  amount: number;
  amountHkd: number;
  amountUsd: number;
  cumulativeNetHkd: number;
  currency: string;
  description: string;
  eventKey: string;
  eventTime: string;
  flowName: string;
  id: number;
  recordType: FundingRecordType;
}

export interface FundingResponse {
  items: FundingRecordItem[];
  summary: FundingSummary;
  usdToHkd: number;
}

export interface InterestSummary {
  debitCount: number;
  debitInterestHkd: number;
  debitInterestUsd: number;
  debitTotalHkd: number;
  debitTotalUsd: number;
  ipoCount: number;
  ipoInterestHkd: number;
  ipoTotalHkd?: number;
  pureInterestHkd: number;
  pureInterestUsd: number;
  sblCount: number;
  sblFeeHkd: number;
  sblTotalHkd?: number;
  shortCount: number;
  shortInterestBySymbol: Array<{
    amount: number;
    count: number;
    currency: string;
    symbol: string;
  }>;
  shortInterestHkd: number;
  shortInterestUsd: number;
  shortTotalHkd: number;
  shortTotalUsd: number;
  totalCount: number;
  totalFinancingHkd: number;
  totalFinancingUsd: number;
}

export interface InterestRecordItem {
  amount: number;
  amountHkd: number;
  amountUsd: number;
  currency: string;
  description: string;
  eventKey: string;
  eventTime: string;
  eventType: 'DEBIT_INTEREST' | 'IPO_INTEREST' | 'SBL_FEE' | 'SHORT_INTEREST';
  flowName: string;
  id: number;
  market: string;
  symbol: string;
}

export interface InterestResponse {
  items: InterestRecordItem[];
  summary: InterestSummary;
  usdToHkd: number;
}

export interface SubAccountSummary {
  name: string;
  netPnlHkd: number;
  netPnlUsd: number;
  orderCount?: number;
  totalAllocatedUsd: number;
  totalReturnedUsd: number;
  transferCount: number;
  transferNetHkd?: number;
  transferNetUsd?: number;
  transfers: FundingRecordItem[];
  underlyingCount?: number;
}

export interface AssetLedgerSummary {
  allAccountsAssetPnlHkd: number;
  financingCostHkd: number;
  fxConversionCount: number;
  fxNetHkd: number;
  fxNetUsd: number;
  fxSpreadHkd: number;
  ipoHandlingCount: number;
  ipoHandlingFeeHkd: number;
  mainAssetExclPromoHkd: number;
  mainAssetInclPromoHkd: number;
  mainUnderlyingCount?: number;
  mmfHkd: number;
  mmfUsd: number;
  mmfYieldHkd: number;
  promoCount: number;
  promoHkd: number;
  promoRewardHkd: number;
  promoUsd: number;
  subAccountPnlHkd: number;
  tradePnlHkd: number;
}

export interface TradeOverviewResponse {
  allAccountsCombinedHkd?: {
    currency: string;
    derivativePnl: number;
    dividendNet: number;
    stockPnl: number;
    subAccountPnl: number;
    totalFee: number;
    totalPnl: number;
    usdToHkd: number;
  };
  allAccountsCombinedUsd?: {
    currency: string;
    derivativeOrderCount: number;
    derivativePnl: number;
    dividendNet: number;
    openHoldingCount: number;
    orderCount: number;
    realizedPnl: number;
    shortInterest: number;
    stockOrderCount: number;
    stockPnl: number;
    subAccountPnl: number;
    totalFee: number;
    totalPnl: number;
    underlyingCount: number;
    unrealizedPnl: number;
    usdToHkd: number;
  };
  assetLedger?: AssetLedgerSummary;
  combinedHkd: {
    currency: string;
    derivativePnl: number;
    dividendNet: number;
    stockPnl: number;
    totalFee: number;
    totalPnl: number;
    usdToHkd: number;
  };
  combinedUsd: {
    currency: string;
    derivativeOrderCount: number;
    derivativePnl: number;
    dividendNet: number;
    openHoldingCount: number;
    orderCount: number;
    realizedPnl: number;
    shortInterest: number;
    stockOrderCount: number;
    stockPnl: number;
    totalFee: number;
    totalPnl: number;
    underlyingCount: number;
    unrealizedPnl: number;
    usdToHkd: number;
  };
  feeBreakdown: {
    hk: FeeBreakdownItem[];
    us: FeeBreakdownItem[];
  };
  funding?: FundingSummary;
  hk: MarketOverview;
  interest?: InterestSummary;
  subAccount?: SubAccountSummary;
  us: MarketOverview;
  usdToHkd: number;
}

export interface ContractSummary {
  accountType?: 'MAIN' | 'SUB';
  avgHoldingPrice: number;
  broker?: BrokerType;
  buyAmount: number;
  contractMultiplier: number;
  corpActionFee: number;
  corpActionProceeds: number;
  currency: string;
  currentPrice: number;
  dividendFee: number;
  dividendGross: number;
  dividendNet: number;
  holdingCost: number;
  holdingQty: number;
  instrumentType: InstrumentType;
  lastTradeTime: null | string;
  market: 'HK' | 'US';
  marketValue: number;
  orderCount: number;
  quoteUnavailable: boolean;
  realizedPnl: number;
  sellAmount: number;
  shortInterest: number;
  splitResidualAmount?: number;
  stockName: string;
  symbol: string;
  totalFee: number;
  totalPnl: number;
  tradeFee: number;
  underlyingSymbol: string;
  unrealizedPnl: number;
}

export interface UnderlyingSummary {
  avgHoldingPrice: number;
  buyAmount: number;
  cashEventCount: number;
  contracts: ContractSummary[];
  corpActionFee: number;
  currency: string;
  currentPrice: number;
  derivativeContractCount: number;
  derivativeOpenCount: number;
  derivativeOrderCount: number;
  derivativePnl: number;
  derivativeType: 'CBBC' | 'OPTION' | null;
  displayName: string;
  dividendFee: number;
  dividendGross: number;
  dividendNet: number;
  hasDerivatives: boolean;
  hasStock: boolean;
  holdingCost: number;
  holdingQty: number;
  lastExitPrice: null | number;
  lastExitTime: null | string;
  lastTradeTime: null | string;
  market: 'HK' | 'US';
  marketValue: number;
  orderCount: number;
  postExitChangePct: null | number;
  realizedPnl: number;
  sellAmount: number;
  shortInterest: number;
  splitResidualAmount?: number;
  stockOrderCount: number;
  stockPnl: number;
  totalFee: number;
  totalPnl: number;
  tradeFee: number;
  underlyingSymbol: string;
  unrealizedPnl: number;
}

export interface UnderlyingsResponse {
  items: UnderlyingSummary[];
  lossCount: number;
  total: number;
  winCount: number;
  winRate: number;
}

export interface TradeOrderItem {
  accountType?: 'MAIN' | 'SUB';
  amount: number | string;
  broker?: BrokerType;
  contractMultiplier?: number;
  currency: string;
  feeTotal: null | number | string;
  id: number;
  instrumentType: InstrumentType;
  market: 'HK' | 'US';
  orderId: string;
  orderStatus?: string;
  orderTag?: string;
  orderType?: string;
  price: number | string;
  quantity: number;
  side: 'BUY' | 'SELL';
  stockName: string;
  symbol: string;
  tradeTime: string;
  underlyingSymbol: string;
}

export interface TradeCashEventItem {
  amount: number | string;
  closeRemainingPosition: boolean;
  currency: string;
  description: string;
  eventKey: string;
  eventTime: string;
  eventType:
    | 'CBBC_SETTLEMENT'
    | 'CORP_ACTION_FEE'
    | 'DIVIDEND'
    | 'DIVIDEND_FEE'
    | 'SHORT_INTEREST'
    | 'SPLIT_RESIDUAL';
  flowName: string;
  id: number;
  market: 'HK' | 'US';
  settledQuantity: null | number;
  symbol: string;
  underlyingSymbol: string;
}

export interface HindsightCampaign {
  accountType: 'MAIN' | 'SUB';
  addCount: number;
  averagingDownCount: number;
  avgEntryPrice: number;
  avgExitPrice: number;
  broker?: BrokerType;
  direction: 'LONG' | 'SHORT';
  endTime: string;
  feeTotal: number;
  grossPnl: number;
  holdingHours: number;
  holdingLabel: string;
  initialCapital: number;
  instrumentType: 'CBBC' | 'OPTION' | 'STOCK';
  maxCapital: number;
  maxQty: number;
  netPnl: number;
  orderCount: number;
  returnPct: number;
  roundIndex: number;
  startTime: string;
  status: 'CLOSED' | 'OPEN';
  symbol: string;
  tags: string[];
}

export interface HindsightFinding {
  detail: string;
  id: string;
  impactAmount?: number;
  severity: 'critical' | 'info' | 'positive' | 'warning';
  title: string;
}

export interface HindsightWhatIf {
  actualPnl: number;
  deltaAmount: number;
  description: string;
  id: string;
  simulatedPnl: number;
  title: string;
}

export interface HindsightReview {
  badgeText: string;
  campaigns: HindsightCampaign[];
  findings: HindsightFinding[];
  grade: 'A' | 'B' | 'C' | 'D' | 'S';
  headline: string;
  metrics: {
    avgLossPnl: number;
    avgWinPnl: number;
    campaignCount: number;
    campaignWinRate: number;
    derivativeCampaignCount: number;
    feeDragPctOfCapital: number;
    grossPnlBeforeFee: number;
    lossCampaignCount: number;
    maxCapitalUsed: number;
    payoffRatio: null | number;
    stockCampaignCount: number;
    winCampaignCount: number;
  };
  prescriptions: string[];
  score: number;
  verdict: string;
  whatIfScenarios: HindsightWhatIf[];
}

export interface UnderlyingDetailResponse {
  cashEvents: TradeCashEventItem[];
  contracts: ContractSummary[];
  feeBreakdown: FeeBreakdownItem[];
  hindsightReview?: HindsightReview;
  orders: TradeOrderItem[];
  summary: UnderlyingSummary;
}

export interface ReconcileResponse {
  brokerPositionCount: number;
  dbOpenHoldingCount: number;
  diffCount: number;
  diffs: Array<{
    brokerQty: number;
    dbQty: number;
    diffQty: number;
    instrumentType: string;
    market: string;
    stockName: string;
    symbol: string;
  }>;
  matched: boolean;
}
