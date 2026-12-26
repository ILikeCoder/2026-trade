import type { TradeCashEvent } from './entities/trade-cash-event.entity';
import type { AccountType, BrokerType, TradeOrder } from './entities/trade-order.entity';
import { contractKey, type ContractSummary, type UnderlyingSummary } from './pnl-engine';
import { roundHalfUp } from '../sync/sync.utils';

export type HindsightSeverity = 'critical' | 'warning' | 'positive' | 'info';
export type HindsightGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface HindsightCampaign {
  roundIndex: number;
  broker: BrokerType;
  symbol: string;
  accountType: AccountType;
  instrumentType: 'STOCK' | 'OPTION' | 'CBBC';
  direction: 'LONG' | 'SHORT';
  status: 'CLOSED' | 'OPEN';
  startTime: string;
  endTime: string;
  holdingHours: number;
  holdingLabel: string;
  orderCount: number;
  addCount: number;
  averagingDownCount: number;
  maxQty: number;
  initialCapital: number;
  maxCapital: number;
  avgEntryPrice: number;
  avgExitPrice: number;
  grossPnl: number;
  feeTotal: number;
  netPnl: number;
  returnPct: number;
  tags: string[];
}

export interface HindsightFinding {
  id: string;
  severity: HindsightSeverity;
  title: string;
  detail: string;
  impactAmount?: number;
}

export interface HindsightWhatIf {
  id: string;
  title: string;
  actualPnl: number;
  simulatedPnl: number;
  deltaAmount: number;
  description: string;
}

export interface HindsightReview {
  score: number;
  grade: HindsightGrade;
  badgeText: string;
  headline: string;
  verdict: string;
  metrics: {
    campaignCount: number;
    stockCampaignCount: number;
    derivativeCampaignCount: number;
    winCampaignCount: number;
    lossCampaignCount: number;
    campaignWinRate: number;
    maxCapitalUsed: number;
    grossPnlBeforeFee: number;
    feeDragPctOfCapital: number;
    avgWinPnl: number;
    avgLossPnl: number;
    payoffRatio: number | null;
  };
  findings: HindsightFinding[];
  whatIfScenarios: HindsightWhatIf[];
  prescriptions: string[];
  campaigns: HindsightCampaign[];
}

function fmtMoney(val: number, currency: string): string {
  const prefix = currency === 'HKD' ? 'HK$' : '$';
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `-${prefix}${abs}` : `${prefix}${abs}`;
}

function fmtSignedMoney(val: number, currency: string): string {
  if (val > 0) return `+${fmtMoney(val, currency)}`;
  return fmtMoney(val, currency);
}

function fmtPrice(val: number): string {
  if (!Number.isFinite(val)) return '-';
  if (Math.abs(val) < 1) {
    return val.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  }
  return val.toFixed(2);
}

function formatHoldingLabel(hours: number, status: 'CLOSED' | 'OPEN'): string {
  const suffix = status === 'OPEN' ? '（持仓中）' : '';
  if (hours < 0.1) return `闪电日内 (<6分钟)${suffix}`;
  if (hours < 1) return `日内 ${Math.round(hours * 60)} 分钟${suffix}`;
  if (hours < 8) return `日内 ${hours.toFixed(1)} 小时${suffix}`;
  const days = hours / 24;
  if (days < 2) return `隔夜 ${days.toFixed(1)} 天${suffix}`;
  return `波段 ${Math.round(days)} 天${suffix}`;
}

/**
 * 按真实时间线将正股与衍生品拆解为独立操作战役（Round-Trip Campaigns）
 */
export function buildRoundTripCampaigns(
  summary: UnderlyingSummary,
  contracts: ContractSummary[],
  orders: TradeOrder[],
  cashEvents: TradeCashEvent[],
): HindsightCampaign[] {
  const ascOrders = [...orders].sort(
    (a, b) => new Date(a.tradeTime).getTime() - new Date(b.tradeTime).getTime() || a.id - b.id,
  );

  const ordersByGroup = new Map<string, TradeOrder[]>();
  for (const o of ascOrders) {
    const key = contractKey(o);
    const list = ordersByGroup.get(key) ?? [];
    list.push(o);
    ordersByGroup.set(key, list);
  }

  const splitEventsByGroup = new Map<string, TradeCashEvent[]>();
  const knockoutKeys = new Set<string>();
  for (const ev of cashEvents) {
    const key = contractKey(ev);
    if (ev.eventType === 'CBBC_SETTLEMENT') knockoutKeys.add(key);
    if (ev.closeRemainingPosition || ev.eventType === 'SPLIT_RESIDUAL') {
      const list = splitEventsByGroup.get(key) ?? [];
      list.push(ev);
      splitEventsByGroup.set(key, list);
    }
  }

  const campaigns: HindsightCampaign[] = [];

  // 1. 正股逐轮战役回放
  for (const [groupKey, groupOrders] of ordersByGroup.entries()) {
    if ((groupOrders[0].instrumentType ?? 'STOCK') !== 'STOCK') continue;
    const [broker, accRaw, sym] = groupKey.split('::') as [BrokerType, AccountType, string];
    const splitEvs = splitEventsByGroup.get(groupKey) ?? [];

    let cur: {
      direction: 'LONG' | 'SHORT';
      startTime: Date;
      endTime: Date;
      orderCount: number;
      addCount: number;
      averagingDownCount: number;
      netQty: number;
      maxQty: number;
      initialCapital: number;
      entryQtyTotal: number;
      entryAmountTotal: number;
      exitQtyTotal: number;
      exitAmountTotal: number;
      feeTotal: number;
      firstEntryPrice: number;
    } | null = null;

    const finalizeStockCampaign = (
      c: NonNullable<typeof cur>,
      isClosed: boolean,
      extraExitProceeds = 0,
      extraTag?: string,
    ) => {
      const hours = Math.max(0, (c.endTime.getTime() - c.startTime.getTime()) / 3_600_000);
      const avgEntry = c.entryQtyTotal > 0 ? c.entryAmountTotal / c.entryQtyTotal : 0;
      const totalExitAmount = c.exitAmountTotal + extraExitProceeds;
      const markOpenValue =
        !isClosed && summary.currentPrice > 0 ? Math.abs(c.netQty) * summary.currentPrice : 0;
      const effectiveExitAmount = totalExitAmount + markOpenValue;
      const effectiveExitQty = c.exitQtyTotal + (!isClosed ? Math.abs(c.netQty) : 0);
      const avgExit = effectiveExitQty > 0 ? effectiveExitAmount / effectiveExitQty : 0;

      const grossPnl =
        c.direction === 'LONG'
          ? roundHalfUp(effectiveExitAmount - c.entryAmountTotal, 2)
          : roundHalfUp(c.entryAmountTotal - effectiveExitAmount, 2);
      const netPnl = roundHalfUp(grossPnl - c.feeTotal, 2);
      const maxCapital = roundHalfUp(Math.max(c.initialCapital, avgEntry * c.maxQty), 2);
      const returnPct = maxCapital > 0 ? roundHalfUp((netPnl / maxCapital) * 100, 2) : 0;

      const tags: string[] = [];
      if (accRaw === 'SUB') tags.push('日内融');
      if (c.direction === 'SHORT') tags.push('融券做空');
      if (hours < 8 && isClosed) tags.push('日内T+0');
      if (c.averagingDownCount > 0 && netPnl < 0) tags.push('逆势补仓割肉');
      else if (c.averagingDownCount > 0 && netPnl > 0) tags.push('逢低补仓解套');
      if (grossPnl > 0 && netPnl < 0) tags.push('手续费吃光毛利');
      if (returnPct <= -12) tags.push('深套重伤');
      else if (returnPct >= 10) tags.push('漂亮波段');
      if (extraTag) tags.push(extraTag);

      campaigns.push({
        roundIndex: 0,
        broker,
        symbol: sym,
        accountType: accRaw,
        instrumentType: 'STOCK',
        direction: c.direction,
        status: isClosed ? 'CLOSED' : 'OPEN',
        startTime: c.startTime.toISOString(),
        endTime: c.endTime.toISOString(),
        holdingHours: roundHalfUp(hours, 2),
        holdingLabel: formatHoldingLabel(hours, isClosed ? 'CLOSED' : 'OPEN'),
        orderCount: c.orderCount,
        addCount: c.addCount,
        averagingDownCount: c.averagingDownCount,
        maxQty: c.maxQty,
        initialCapital: roundHalfUp(c.initialCapital, 2),
        maxCapital,
        avgEntryPrice: roundHalfUp(avgEntry, 4),
        avgExitPrice: roundHalfUp(avgExit, 4),
        grossPnl,
        feeTotal: roundHalfUp(c.feeTotal, 2),
        netPnl,
        returnPct,
        tags,
      });
    };

    for (const o of groupOrders) {
      const signedQty = Number(o.quantity);
      const absQty = Math.abs(signedQty);
      if (absQty === 0) continue;
      const amt = Math.abs(Number(o.amount));
      const price = Number(o.price);
      const fee = Number(o.feeTotal ?? 0);
      const t = new Date(o.tradeTime);

      if (!cur) {
        cur = {
          direction: signedQty > 0 ? 'LONG' : 'SHORT',
          startTime: t,
          endTime: t,
          orderCount: 1,
          addCount: 0,
          averagingDownCount: 0,
          netQty: signedQty,
          maxQty: absQty,
          initialCapital: amt,
          entryQtyTotal: absQty,
          entryAmountTotal: amt,
          exitQtyTotal: 0,
          exitAmountTotal: 0,
          feeTotal: fee,
          firstEntryPrice: price,
        };
        continue;
      }

      const sameDir =
        (cur.direction === 'LONG' && signedQty > 0) || (cur.direction === 'SHORT' && signedQty < 0);

      if (sameDir) {
        const runningAvg = cur.entryQtyTotal > 0 ? cur.entryAmountTotal / cur.entryQtyTotal : price;
        const isAvgDown =
          cur.direction === 'LONG'
            ? price < Math.min(cur.firstEntryPrice, runningAvg) * 0.985
            : price > Math.max(cur.firstEntryPrice, runningAvg) * 1.015;

        cur.orderCount++;
        cur.addCount++;
        if (isAvgDown) cur.averagingDownCount++;
        cur.netQty += signedQty;
        cur.maxQty = Math.max(cur.maxQty, Math.abs(cur.netQty));
        cur.entryQtyTotal += absQty;
        cur.entryAmountTotal += amt;
        cur.feeTotal += fee;
        cur.endTime = t;
      } else {
        const openAbs = Math.abs(cur.netQty);
        if (absQty <= openAbs) {
          // 减仓或恰好清仓
          cur.orderCount++;
          cur.netQty += signedQty;
          cur.exitQtyTotal += absQty;
          cur.exitAmountTotal += amt;
          cur.feeTotal += fee;
          cur.endTime = t;

          if (cur.netQty === 0) {
            finalizeStockCampaign(cur, true);
            cur = null;
          }
        } else {
          // 反手单：先平旧仓，再开新方向仓
          const closeRatio = openAbs / absQty;
          const openRatio = 1 - closeRatio;

          cur.orderCount++;
          cur.netQty = 0;
          cur.exitQtyTotal += openAbs;
          cur.exitAmountTotal += amt * closeRatio;
          cur.feeTotal += fee * closeRatio;
          cur.endTime = t;
          finalizeStockCampaign(cur, true);

          const remQty = absQty - openAbs;
          const newSigned = signedQty > 0 ? remQty : -remQty;
          cur = {
            direction: newSigned > 0 ? 'LONG' : 'SHORT',
            startTime: t,
            endTime: t,
            orderCount: 1,
            addCount: 0,
            averagingDownCount: 0,
            netQty: newSigned,
            maxQty: remQty,
            initialCapital: amt * openRatio,
            entryQtyTotal: remQty,
            entryAmountTotal: amt * openRatio,
            exitQtyTotal: 0,
            exitAmountTotal: 0,
            feeTotal: fee * openRatio,
            firstEntryPrice: price,
          };
        }
      }
    }

    if (cur) {
      if (splitEvs.length > 0) {
        const residualSum = splitEvs.reduce((s, e) => s + Number(e.amount ?? 0), 0);
        const lastEvTime = new Date(splitEvs[splitEvs.length - 1]!.eventTime);
        if (lastEvTime > cur.endTime) cur.endTime = lastEvTime;
        finalizeStockCampaign(cur, true, residualSum, '合股现金清退');
      } else {
        finalizeStockCampaign(cur, cur.netQty === 0);
      }
    }
  }

  // 2. 衍生品合约战役（每个期权 / 牛熊证合约作为一轮独立衍生品博弈）
  for (const c of contracts) {
    if (c.instrumentType === 'STOCK') continue;
    const key = contractKey(c);
    const cOrders = ordersByGroup.get(key) ?? [];
    const startT = cOrders[0] ? new Date(cOrders[0].tradeTime) : new Date();
    const endT = cOrders.length > 0 ? new Date(cOrders[cOrders.length - 1]!.tradeTime) : startT;
    const hours = Math.max(0, (endT.getTime() - startT.getTime()) / 3_600_000);
    const isClosed = c.holdingQty === 0;
    const tags: string[] = [c.instrumentType === 'CBBC' ? '港股牛熊证' : '美股期权'];
    const hasKnockout = knockoutKeys.has(key);
    const hasNonExercise = cOrders.some((o) => o.orderTag === 'NonExercise');
    if (hasKnockout) tags.push('打靶爆证强赎');
    if (hasNonExercise || (isClosed && c.sellAmount === 0 && c.totalPnl < 0)) {
      tags.push('到期归零');
    }
    if (c.totalPnl > 0) tags.push('衍生品获利');

    const buyOrders = cOrders.filter((o) => Number(o.quantity) > 0);
    const sellOrders = cOrders.filter((o) => Number(o.quantity) < 0);
    const totalBuyUnits = buyOrders.reduce((s, o) => s + Math.abs(Number(o.quantity)), 0);
    const totalSellUnits = sellOrders.reduce((s, o) => s + Math.abs(Number(o.quantity)), 0);
    const mult = c.contractMultiplier || 1;

    campaigns.push({
      roundIndex: 0,
      broker: c.broker || 'LONGPORT',
      symbol: c.symbol,
      accountType: c.accountType || 'MAIN',
      instrumentType: c.instrumentType,
      direction: 'LONG',
      status: isClosed ? 'CLOSED' : 'OPEN',
      startTime: startT.toISOString(),
      endTime: endT.toISOString(),
      holdingHours: roundHalfUp(hours, 2),
      holdingLabel: formatHoldingLabel(hours, isClosed ? 'CLOSED' : 'OPEN'),
      orderCount: c.orderCount,
      addCount: Math.max(0, buyOrders.length - 1),
      averagingDownCount: 0,
      maxQty: totalBuyUnits,
      initialCapital: roundHalfUp(
        buyOrders[0] ? Math.abs(Number(buyOrders[0].amount)) : c.buyAmount,
        2,
      ),
      maxCapital: roundHalfUp(c.buyAmount, 2),
      avgEntryPrice: totalBuyUnits > 0 ? roundHalfUp(c.buyAmount / (totalBuyUnits * mult), 4) : 0,
      avgExitPrice:
        totalSellUnits > 0
          ? roundHalfUp((c.sellAmount + c.corpActionProceeds) / (totalSellUnits * mult), 4)
          : 0,
      grossPnl: roundHalfUp(c.totalPnl + c.totalFee, 2),
      feeTotal: roundHalfUp(c.totalFee, 2),
      netPnl: roundHalfUp(c.totalPnl, 2),
      returnPct: c.buyAmount > 0 ? roundHalfUp((c.totalPnl / c.buyAmount) * 100, 2) : 0,
      tags,
    });
  }

  campaigns.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
  campaigns.forEach((c, idx) => {
    c.roundIndex = idx + 1;
  });

  return campaigns;
}

/**
 * 纯本地量化「事后诸葛亮」复盘推演引擎
 */
export function buildHindsightReview(
  summary: UnderlyingSummary,
  contracts: ContractSummary[],
  orders: TradeOrder[],
  cashEvents: TradeCashEvent[],
): HindsightReview {
  const cur = summary.currency;
  const campaigns = buildRoundTripCampaigns(summary, contracts, orders, cashEvents);
  const stockCampaigns = campaigns.filter((c) => c.instrumentType === 'STOCK');
  const derivCampaigns = campaigns.filter((c) => c.instrumentType !== 'STOCK');

  const winCampaigns = campaigns.filter((c) => c.netPnl > 0);
  const lossCampaigns = campaigns.filter((c) => c.netPnl < 0);
  const campaignWinRate =
    campaigns.length > 0 ? roundHalfUp((winCampaigns.length / campaigns.length) * 100, 1) : 0;

  const maxCapitalUsed = roundHalfUp(
    Math.max(
      ...campaigns.map((c) => c.maxCapital),
      summary.buyAmount > 0 ? Math.min(summary.buyAmount, 50_000) : 0,
      1,
    ),
    2,
  );

  const grossPnlBeforeFee = roundHalfUp(summary.totalPnl + summary.totalFee, 2);
  const feeDragPctOfCapital = roundHalfUp(
    (summary.totalFee / Math.max(maxCapitalUsed, 1)) * 100,
    2,
  );

  const avgWinPnl =
    winCampaigns.length > 0
      ? roundHalfUp(winCampaigns.reduce((s, c) => s + c.netPnl, 0) / winCampaigns.length, 2)
      : 0;
  const avgLossPnl =
    lossCampaigns.length > 0
      ? roundHalfUp(lossCampaigns.reduce((s, c) => s + c.netPnl, 0) / lossCampaigns.length, 2)
      : 0;
  const payoffRatio =
    avgWinPnl > 0 && avgLossPnl < 0 ? roundHalfUp(avgWinPnl / Math.abs(avgLossPnl), 2) : null;

  const findings: HindsightFinding[] = [];
  const whatIfScenarios: HindsightWhatIf[] = [];
  const prescriptions: string[] = [];

  // =========================================================================
  // 诊断 1：衍生品（期权 / 牛熊证）归零或爆证拖累
  // =========================================================================
  if (summary.hasDerivatives) {
    const knockoutEvents = cashEvents.filter((e) => e.eventType === 'CBBC_SETTLEMENT');
    const zeroedDeriv = derivCampaigns.filter(
      (c) => c.tags.includes('到期归零') || c.tags.includes('打靶爆证强赎'),
    );
    const derivTypeLabel = summary.derivativeType === 'CBBC' ? '牛熊证' : '期权';

    if (summary.derivativePnl < 0) {
      if (summary.stockPnl > 0 && summary.totalPnl < 0) {
        findings.push({
          id: 'DERIVATIVE_WIPED_STOCK_GAIN',
          severity: 'critical',
          title: `正股明明赚钱，却被${derivTypeLabel}一把亏穿总账`,
          detail: `你在 ${summary.underlyingSymbol} 正股上其实净赚了 ${fmtSignedMoney(
            summary.stockPnl,
            cur,
          )}，方向判断并不差；但 ${
            derivCampaigns.length
          } 个${derivTypeLabel}合约净亏 ${fmtSignedMoney(
            summary.derivativePnl,
            cur,
          )}，直接把正股利润全部吞掉还倒亏 ${fmtSignedMoney(
            summary.totalPnl,
            cur,
          )}。杠杆衍生品的时间损耗与高波动容错率极低，是这只票亏损的头号元凶。`,
          impactAmount: summary.derivativePnl,
        });
      } else if (knockoutEvents.length > 0) {
        const koSyms = knockoutEvents.map((e) => e.symbol).join('、');
        findings.push({
          id: 'CBBC_KNOCKOUT_BLOWUP',
          severity: 'critical',
          title: `牛熊证触及收回价「打靶爆证」（${knockoutEvents.length} 次强赎）`,
          detail: `合约 ${koSyms} 触及强制收回价被直接打靶，仅收回微薄残值，牛熊证板块累计净亏 ${fmtSignedMoney(
            summary.derivativePnl,
            cur,
          )}。牛熊证最致命的缺陷是「路径依赖」——哪怕正股后面反弹回来，打靶那一刻你的仓位就已经永久出局了。`,
          impactAmount: summary.derivativePnl,
        });
      } else if (!summary.hasStock) {
        findings.push({
          id: 'NAKED_OPTION_GAMBLE',
          severity: 'critical',
          title: `纯裸买${derivTypeLabel}博方向，时间价值（Theta）快速归零`,
          detail: `你在该标的上未配置正股，直接裸做 ${
            derivCampaigns.length
          } 个${derivTypeLabel}合约，净亏 ${fmtSignedMoney(summary.derivativePnl, cur)}${
            zeroedDeriv.length > 0
              ? `（其中 ${zeroedDeriv.length} 个合约拿到到期归零/放弃行权）`
              : ''
          }。买方期权不仅要看对方向，还要在到期前涨够幅度，胜率天然处于劣势。`,
          impactAmount: summary.derivativePnl,
        });
      } else {
        findings.push({
          id: 'DERIVATIVE_EXTRA_LOSS',
          severity: 'warning',
          title: `${derivTypeLabel}放大回撤（衍生品净亏 ${fmtSignedMoney(
            summary.derivativePnl,
            cur,
          )}）`,
          detail: `在正股交易之外叠加了 ${
            derivCampaigns.length
          } 个${derivTypeLabel}合约，额外增加了 ${fmtMoney(
            Math.abs(summary.derivativePnl),
            cur,
          )} 亏损${zeroedDeriv.length > 0 ? `（含 ${zeroedDeriv.length} 笔到期归零/打靶）` : ''}。`,
          impactAmount: summary.derivativePnl,
        });
      }

      whatIfScenarios.push({
        id: 'WHATIF_NO_DERIVATIVES',
        title: `如果当时只做正股、完全不碰${derivTypeLabel}`,
        actualPnl: summary.totalPnl,
        simulatedPnl: roundHalfUp(summary.stockPnl, 2),
        deltaAmount: roundHalfUp(Math.abs(summary.derivativePnl), 2),
        description: `砍掉全部 ${
          derivCampaigns.length
        } 个${derivTypeLabel}合约后，这只标的最终盈亏将从 ${fmtSignedMoney(
          summary.totalPnl,
          cur,
        )} 变为 ${fmtSignedMoney(roundHalfUp(summary.stockPnl, 2), cur)}，直接少亏 ${fmtMoney(
          Math.abs(summary.derivativePnl),
          cur,
        )}。`,
      });

      prescriptions.push(
        `【工具铁律】在 ${summary.underlyingSymbol} 上彻底禁用牛熊证与临近到期的末日期权买方；看多/看空只用正股（无时间损耗、无打靶强赎线），若一定要用期权，只允许选距到期 >45 天且仓位不超过本金 5% 的合约。`,
      );
    } else if (summary.derivativePnl > 0) {
      findings.push({
        id: 'DERIVATIVE_WIN',
        severity: 'positive',
        title: `${derivTypeLabel}波段节奏精准（净赚 ${fmtSignedMoney(
          summary.derivativePnl,
          cur,
        )}）`,
        detail: `${derivCampaigns.length} 个${derivTypeLabel}合约合计贡献 ${fmtSignedMoney(
          summary.derivativePnl,
          cur,
        )} 净利，做到了快进快出、及时止盈没有恋战。`,
        impactAmount: summary.derivativePnl,
      });
    }
  }

  // =========================================================================
  // 诊断 2：逆势向下补仓 / 亏损加仓（Averaging Down into Losers）
  // =========================================================================
  const avgDownLosingCampaigns = stockCampaigns.filter(
    (c) =>
      c.averagingDownCount > 0 &&
      c.netPnl < 0 &&
      (c.returnPct <= -2.5 || Math.abs(c.netPnl) >= 300),
  );
  if (avgDownLosingCampaigns.length > 0) {
    const worst = [...avgDownLosingCampaigns].sort((a, b) => a.netPnl - b.netPnl)[0]!;
    const isShortWorst = worst.direction === 'SHORT';
    const totalAvgDownLoss = roundHalfUp(
      avgDownLosingCampaigns.reduce((s, c) => s + c.netPnl, 0),
      2,
    );
    // 估算如果首仓跌 7% 直接止损、不向下补仓能少亏多少
    const cappedLoss = roundHalfUp(
      avgDownLosingCampaigns.reduce(
        (s, c) => s - Math.min(Math.abs(c.netPnl), c.initialCapital * 0.07 + c.feeTotal),
        0,
      ),
      2,
    );
    const savedByNoAvgDown = roundHalfUp(cappedLoss - totalAvgDownLoss, 2);

    findings.push({
      id: 'AVERAGING_DOWN_TRAP',
      severity: 'critical',
      title: isShortWorst
        ? `逆势摸顶加空，把小亏放大（${avgDownLosingCampaigns.length} 轮）`
        : `浮亏后逆势补仓摊平，把小亏滚成了大亏（${avgDownLosingCampaigns.length} 轮）`,
      detail: isShortWorst
        ? `典型案例在第 ${worst.roundIndex} 轮做空：开空被套后逆势加空 ${
            worst.averagingDownCount
          } 次，峰值仓位滚大到 ${fmtMoney(worst.maxCapital, cur)}（开空均价 ${fmtPrice(
            worst.avgEntryPrice,
          )}），最终在均价 ${fmtPrice(worst.avgExitPrice)} 止损平空，单轮净亏 ${fmtSignedMoney(
            worst.netPnl,
            cur,
          )}。上涨趋势中摸顶加空极易遭遇逼空重创。`
        : `典型案例在第 ${worst.roundIndex} 轮：建仓被套后向下补仓 ${
            worst.averagingDownCount
          } 次，峰值本金滚大到 ${fmtMoney(worst.maxCapital, cur)}（均价 ${fmtPrice(
            worst.avgEntryPrice,
          )}），最终在均价 ${fmtPrice(worst.avgExitPrice)} 割肉离场，单轮净亏 ${fmtSignedMoney(
            worst.netPnl,
            cur,
          )}。下跌趋势中补仓不是“摊薄成本”，而是在错误头寸上加注。`,
      impactAmount: totalAvgDownLoss,
    });

    if (savedByNoAvgDown > 10) {
      const simTotal = roundHalfUp(summary.totalPnl + savedByNoAvgDown, 2);
      whatIfScenarios.push({
        id: 'WHATIF_HARD_STOP_NO_AVGDOWN',
        title: '如果首笔被套跌 7% 直接止损、严禁向下补仓',
        actualPnl: summary.totalPnl,
        simulatedPnl: simTotal,
        deltaAmount: savedByNoAvgDown,
        description: `只要管住补仓的手，按首仓本金 -7% 硬止损离场，那 ${
          avgDownLosingCampaigns.length
        } 轮逆势补仓战役可从 ${fmtSignedMoney(totalAvgDownLoss, cur)} 压缩至 ${fmtSignedMoney(
          cappedLoss,
          cur,
        )}，直接挽回 ${fmtMoney(savedByNoAvgDown, cur)}。`,
      });
    }

    prescriptions.push(
      `【加仓铁律】绝对禁止在浮亏状态下补仓摊平成本！只有当首笔仓位已经产生 >3% 浮盈验证方向正确后，才允许顺势金字塔加仓；首仓浮亏达 -7% 无条件砍仓认错。`,
    );
  }

  // =========================================================================
  // 诊断 3：单轮深套不肯止损（无补仓但死扛超 -12%）
  // =========================================================================
  const deepHoldLosses = stockCampaigns.filter(
    (c) => c.averagingDownCount === 0 && c.returnPct <= -12 && c.netPnl < 0,
  );
  if (deepHoldLosses.length > 0) {
    const worstHold = [...deepHoldLosses].sort((a, b) => a.returnPct - b.returnPct)[0]!;
    const savedOnDeepHold = roundHalfUp(
      deepHoldLosses.reduce((s, c) => {
        const cap7 = c.maxCapital * 0.07 + c.feeTotal;
        return s + Math.max(0, Math.abs(c.netPnl) - cap7);
      }, 0),
      2,
    );

    findings.push({
      id: 'DEEP_DRAWDOWN_NO_STOP',
      severity: 'critical',
      title: `缺乏硬止损保护，单轮死扛回撤达 ${worstHold.returnPct}%`,
      detail: `第 ${worstHold.roundIndex} 轮以均价 ${fmtPrice(
        worstHold.avgEntryPrice,
      )} 介入后一路扛到 ${fmtPrice(worstHold.avgExitPrice)} 才砍仓（${
        worstHold.holdingLabel
      }），单轮净亏 ${fmtSignedMoney(
        worstHold.netPnl,
        cur,
      )}。没有预设退出点的交易，最终往往在心理防线崩溃的最差位置离场。`,
      impactAmount: worstHold.netPnl,
    });

    if (
      savedOnDeepHold > 10 &&
      !whatIfScenarios.some((w) => w.id === 'WHATIF_HARD_STOP_NO_AVGDOWN')
    ) {
      whatIfScenarios.push({
        id: 'WHATIF_7PCT_STOP_LOSS',
        title: '如果每轮严格执行 -7% 机械止损线',
        actualPnl: summary.totalPnl,
        simulatedPnl: roundHalfUp(summary.totalPnl + savedOnDeepHold, 2),
        deltaAmount: savedOnDeepHold,
        description: `将深度套牢轮次的亏损锁死在 -7% 止损线内，总盈亏可改善 ${fmtSignedMoney(
          savedOnDeepHold,
          cur,
        )}。`,
      });
    }

    if (!prescriptions.some((p) => p.includes('-7%'))) {
      prescriptions.push(
        `【止损铁律】买入成交后 1 分钟内同步挂好 -7% 自动止损条件单（如买入价 ${fmtPrice(
          worstHold.avgEntryPrice,
        )}，止损价直接设在 ${fmtPrice(
          worstHold.avgEntryPrice * 0.93,
        )}），把去留交给系统而不是盘中情绪。`,
      );
    }
  }

  // =========================================================================
  // 诊断 4：清仓后走势验证（卖飞踏空 vs 教科书逃顶/救命止损）
  // =========================================================================
  if (
    summary.holdingQty === 0 &&
    summary.lastExitPrice &&
    summary.currentPrice > 0 &&
    summary.postExitChangePct !== null
  ) {
    const pct = summary.postExitChangePct;
    const lastStockCampaign =
      stockCampaigns.length > 0 ? stockCampaigns[stockCampaigns.length - 1] : null;
    const isLastShort = lastStockCampaign?.direction === 'SHORT';
    const refShares = lastStockCampaign?.maxQty ?? 0;

    if (isLastShort && lastStockCampaign && lastStockCampaign.avgExitPrice > 0) {
      const shortCoverPrice = lastStockCampaign.avgExitPrice;
      const shortPostPct = roundHalfUp(
        ((summary.currentPrice - shortCoverPrice) / shortCoverPrice) * 100,
        2,
      );
      if (shortPostPct >= 25) {
        const avoidedSqueeze = roundHalfUp(refShares * (summary.currentPrice - shortCoverPrice), 2);
        findings.push({
          id: 'GREAT_SHORT_COVER_ESCAPE',
          severity: 'positive',
          title: `平空保命！平仓后该股继续逼空大涨 +${shortPostPct.toFixed(2)}%`,
          detail: `事后回看，你在均价 ${fmtPrice(
            shortCoverPrice,
          )} 果断平空止损非常关键——现价已飙升至 ${fmtPrice(
            summary.currentPrice,
          )}（较平空价再涨 +${shortPostPct.toFixed(
            2,
          )}%）。如果当时继续死扛空单不认输，按峰值 ${refShares} 股测算还会额外亏损约 ${fmtMoney(
            avoidedSqueeze,
            cur,
          )}，甚至面临强平爆仓风险。`,
        });
      } else if (summary.totalPnl < 0 && shortPostPct <= -30) {
        findings.push({
          id: 'SHORT_COVERED_BEFORE_DROP',
          severity: 'info',
          title: `看空方向其实对了，但提前被洗出局：平空后标的暴跌 ${shortPostPct.toFixed(2)}%`,
          detail: `你在均价 ${fmtPrice(shortCoverPrice)} 平空止损后，该股现价已跌至 ${fmtPrice(
            summary.currentPrice,
          )}（${shortPostPct.toFixed(
            2,
          )}%）。这说明你大方向判断并不差，但入场时机偏早且做空天然惧怕盘中逼空波动，被迫在见顶前交出了筹码。`,
        });
      }
    } else if (summary.totalPnl < 0 && pct >= 25) {
      const missedRebound = roundHalfUp(
        refShares * 0.5 * (summary.currentPrice - summary.lastExitPrice),
        2,
      );
      findings.push({
        id: 'PANIC_SOLD_BEFORE_RALLY',
        severity: 'warning',
        title: `割在阶段低点：清仓后标的反而大涨 +${pct.toFixed(2)}%`,
        detail: `你末次在 ${fmtPrice(summary.lastExitPrice)} 清仓止损后，该股现价已涨至 ${fmtPrice(
          summary.currentPrice,
        )}（+${pct.toFixed(
          2,
        )}%）。这通常说明买点切入在回调半山腰、仓位又偏重，导致主升浪启动前的最后一次洗盘把你震出了局。`,
      });
      if (missedRebound > 10) {
        whatIfScenarios.push({
          id: 'WHATIF_HALF_SIZE_WIDER_BREATH',
          title: '如果当时半仓介入、留一半筹码拿到现价',
          actualPnl: summary.totalPnl,
          simulatedPnl: roundHalfUp(summary.totalPnl + missedRebound, 2),
          deltaAmount: missedRebound,
          description: `轻仓才拿得住震荡：若保留 50% 仓位（约 ${Math.round(
            refShares * 0.5,
          )} 股）从清仓价 ${fmtPrice(summary.lastExitPrice)} 拿到现价 ${fmtPrice(
            summary.currentPrice,
          )}，可多收回 ${fmtMoney(missedRebound, cur)}。`,
        });
      }
      prescriptions.push(
        `【择时与仓位铁律】高波动标的建仓仓位减半，避免买在情绪高潮点；若基本面未变只是短线洗盘，不要一把清零，减半仓降压后再看右侧企稳信号。`,
      );
    } else if (summary.totalPnl > 0 && pct >= 35) {
      const runnerGain = roundHalfUp(
        refShares * 0.3 * (summary.currentPrice - summary.lastExitPrice),
        2,
      );
      findings.push({
        id: 'SOLD_WINNER_TOO_EARLY',
        severity: 'info',
        title: `选股眼光毒辣但卖飞主升浪：清仓后继续大涨 +${pct.toFixed(2)}%`,
        detail: `这只票你成功赚到了 ${fmtSignedMoney(
          summary.totalPnl,
          cur,
        )}，但末次卖出价 ${fmtPrice(summary.lastExitPrice)} 之后股价一路涨到 ${fmtPrice(
          summary.currentPrice,
        )}（+${pct.toFixed(2)}%），属于典型的“看对大牛股、赚了顿快餐钱就全清了”。`,
      });
      if (runnerGain > 10) {
        whatIfScenarios.push({
          id: 'WHATIF_KEEP_30PCT_RUNNER',
          title: '如果止盈时只卖 70%、留 30% 利润底仓让利润奔跑',
          actualPnl: summary.totalPnl,
          simulatedPnl: roundHalfUp(summary.totalPnl + runnerGain, 2),
          deltaAmount: runnerGain,
          description: `保留 30% 底仓拿到现价 ${fmtPrice(
            summary.currentPrice,
          )}，这只票总收益将从 ${fmtSignedMoney(summary.totalPnl, cur)} 扩大至 ${fmtSignedMoney(
            roundHalfUp(summary.totalPnl + runnerGain, 2),
            cur,
          )}。`,
        });
      }
      prescriptions.push(
        `【止盈铁律】遇到强势盈利标的禁止“一键全清”：达到第一目标位先止盈 60%~70% 锁定胜局，剩下 30% 底仓把止损上移到成本价，用 10 日均线或移动止盈跟踪到趋势真正走坏为止。`,
      );
    } else if (pct <= -30) {
      const avoidedDrop = roundHalfUp(
        refShares * (summary.lastExitPrice - summary.currentPrice),
        2,
      );
      findings.push({
        id: 'GREAT_ESCAPE_BEFORE_CRASH',
        severity: 'positive',
        title: `救命级离场！清仓后该标的暴跌 ${pct.toFixed(2)}%`,
        detail: `事后回看，你在 ${fmtPrice(
          summary.lastExitPrice,
        )} 的清仓操作非常明智——现价已跌至 ${fmtPrice(summary.currentPrice)}（跌幅 ${pct.toFixed(
          2,
        )}%）。${
          summary.totalPnl >= 0
            ? '你不仅赚到了钱，还精准逃在崩盘前！'
            : '虽然当时砍仓亏了钱，但果断认赔救了命，死扛到现在本金几乎要归零！'
        }${
          avoidedDrop > 0
            ? `按峰值 ${refShares} 股测算，这波离场帮你躲过了约 ${fmtMoney(
                avoidedDrop,
                cur,
              )} 的后续蒸发。`
            : ''
        }`,
      });
    }
  }

  // =========================================================================
  // 诊断 5：赚小钱亏大钱 / 持仓耐心倒挂（Payoff Asymmetry）
  // =========================================================================
  if (
    winCampaigns.length >= 1 &&
    lossCampaigns.length >= 1 &&
    campaigns.length >= 2 &&
    payoffRatio !== null &&
    payoffRatio < 0.7
  ) {
    const avgWinHrs = winCampaigns.reduce((s, c) => s + c.holdingHours, 0) / winCampaigns.length;
    const avgLossHrs = lossCampaigns.reduce((s, c) => s + c.holdingHours, 0) / lossCampaigns.length;
    const patienceNote =
      avgLossHrs > avgWinHrs * 1.5
        ? `盈利轮次平均只拿了 ${
            avgWinHrs < 24 ? `${avgWinHrs.toFixed(1)} 小时` : `${(avgWinHrs / 24).toFixed(1)} 天`
          }就急着落袋，亏损轮次却死扛了 ${
            avgLossHrs < 24 ? `${avgLossHrs.toFixed(1)} 小时` : `${(avgLossHrs / 24).toFixed(1)} 天`
          }。`
        : '';

    findings.push({
      id: 'ASYMMETRIC_PAYOFF',
      severity: 'warning',
      title: `赚小钱亏大钱：盈亏比仅 ${payoffRatio}:1（赢 ${winCampaigns.length} 轮不够赔 ${lossCampaigns.length} 轮）`,
      detail: `你在该标的上共操作 ${campaigns.length} 轮，盈利轮平均只赚 ${fmtSignedMoney(
        avgWinPnl,
        cur,
      )}，而亏损轮平均每轮亏掉 ${fmtSignedMoney(
        avgLossPnl,
        cur,
      )}。${patienceNote}哪怕胜率过半，只要一次失控大亏就会把前面攒的碎银子全部吐回去。`,
    });

    prescriptions.push(
      `【盈亏比铁律】开仓前先算赔率：预期盈利空间不足止损空间 2 倍（盈亏比 < 2:1）的鸡肋位置直接放弃不出手。`,
    );
  }

  // =========================================================================
  // 诊断 6：高频刷单与手续费侵蚀（Overtrading & Fee Bleed）
  // =========================================================================
  const feeRatioToAbsPnl =
    Math.abs(grossPnlBeforeFee) > 0 ? summary.totalFee / Math.abs(grossPnlBeforeFee) : 0;
  if (grossPnlBeforeFee > 0 && summary.totalPnl < 0) {
    findings.push({
      id: 'FEE_TURNED_WIN_TO_LOSS',
      severity: 'critical',
      title: `毛利本来赚钱，硬生生被手续费吃成净亏损！`,
      detail: `如果不算摩擦成本，你在 ${
        summary.underlyingSymbol
      } 上的买卖价差+分红其实毛赚了 ${fmtSignedMoney(grossPnlBeforeFee, cur)}；但 ${
        summary.orderCount
      } 笔进出累计交了 ${fmtMoney(
        summary.totalFee,
        cur,
      )} 手续费/税费，最终反倒净亏 ${fmtSignedMoney(summary.totalPnl, cur)}——纯属给券商免费打工。`,
      impactAmount: -summary.totalFee,
    });
  } else if (
    (summary.orderCount >= 8 && summary.totalFee >= 25 && feeDragPctOfCapital >= 1.2) ||
    (summary.orderCount >= 10 && feeRatioToAbsPnl >= 0.25)
  ) {
    const halfFeeSaved = roundHalfUp(summary.totalFee * 0.5, 2);
    findings.push({
      id: 'OVERTRADING_FEE_BLEED',
      severity: 'warning',
      title: `高频进出摩擦过重：${summary.orderCount} 笔订单磨掉 ${fmtMoney(
        summary.totalFee,
        cur,
      )} 手续费`,
      detail: `你在这一只票上来回折腾了 ${campaigns.length} 轮（共 ${summary.orderCount} 笔成交），单手续费就占了单轮峰值本金的 ${feeDragPctOfCapital}%。尤其在按股收费的港美股券商下，频繁刷短线低价股会持续慢性失血。`,
      impactAmount: -summary.totalFee,
    });

    whatIfScenarios.push({
      id: 'WHATIF_CUT_TRADES_IN_HALF',
      title: '如果过滤掉一半冲动短线单、改为波段低频出手',
      actualPnl: summary.totalPnl,
      simulatedPnl: roundHalfUp(summary.totalPnl + halfFeeSaved, 2),
      deltaAmount: halfFeeSaved,
      description: `仅将交易笔数从 ${
        summary.orderCount
      } 笔压缩一半，光确定的手续费就能直接省回 ${fmtMoney(halfFeeSaved, cur)}。`,
    });

    prescriptions.push(
      `【频次铁律】同一只标的每天最多允许一买一卖，连续止损 2 次后强制拉入“冷静期”观察 3 个交易日，杜绝盘中上头反复刷单报复市场。`,
    );
  }

  // =========================================================================
  // 诊断 7：做空被逼空 & 合股损耗兜底识别
  // =========================================================================
  const losingShorts = stockCampaigns.filter((c) => c.direction === 'SHORT' && c.netPnl < 0);
  if (losingShorts.length > 0) {
    const shortLossSum = roundHalfUp(
      losingShorts.reduce((s, c) => s + c.netPnl, 0),
      2,
    );
    findings.push({
      id: 'SHORT_SQUEEZE_LOSS',
      severity: 'warning',
      title: `融券做空逆势抗单（${losingShorts.length} 轮做空净亏 ${fmtSignedMoney(
        shortLossSum,
        cur,
      )}）`,
      detail: `做空天然面临“收益上限 100%、亏损理论无限”的不对称风险，一旦碰到强势逼空拉升极易心态失衡被动高位平空，同时还会产生额外融券借股利息。`,
      impactAmount: shortLossSum,
    });
    prescriptions.push(
      `【做空铁律】尽量少裸空强势题材股；若做空，必须在突破前高或浮亏 -5% 时立即平空认输，绝不隔夜死扛空单。`,
    );
  }

  const hasSplitEvent = cashEvents.some((e) => e.eventType === 'SPLIT_RESIDUAL');
  if (hasSplitEvent) {
    findings.push({
      id: 'REVERSE_SPLIT_DECAY',
      severity: 'info',
      title: '遭遇合股（Reverse Split）碎股清退，警惕杠杆 ETF / 仙股长期损耗',
      detail: `该标的发生过合股并产生碎股现金残值清退。通常触发合股的标的（两倍杠杆 ETF 或持续阴跌仙股）长期持有存在严重的波动率损耗与缩股稀释，只适合极短线快进快出，绝不可留底仓死拿。`,
    });
  }

  // 若无明显病灶且整体盈利，补充正向复盘总结
  if (findings.length === 0 && summary.totalPnl >= 0) {
    findings.push({
      id: 'CLEAN_PROFITABLE_EXECUTION',
      severity: 'positive',
      title: `操作干脆利落，成功兑现 ${fmtSignedMoney(summary.totalPnl, cur)} 净利`,
      detail: `共执行 ${campaigns.length} 轮（${summary.orderCount} 笔成交），没有出现逆势死扛或手续费失控的问题，买卖均价差把握得当。`,
      impactAmount: summary.totalPnl,
    });
  } else if (findings.length === 0 && summary.totalPnl < 0) {
    findings.push({
      id: 'CONTROLLED_SMALL_LOSS',
      severity: 'info',
      title: `常规试错止损（净亏 ${fmtSignedMoney(summary.totalPnl, cur)}，风险整体可控）`,
      detail: `共 ${summary.orderCount} 笔成交，属于正常交易试错摩擦成本，未演变成失控深套，继续保持纪律即可。`,
      impactAmount: summary.totalPnl,
    });
  }

  if (prescriptions.length === 0) {
    prescriptions.push(
      `【保持纪律】这只标的的操作纪律良好：继续坚持“买前定止损、浮亏不加仓、盈利分批走”的标准动作，把成功模式复制到其他高流动性主流标的上。`,
    );
  }

  // =========================================================================
  // 综合操作评分（0 ~ 100）与等级评定
  // =========================================================================
  let score = 70;
  const totalReturnVsCap = (summary.totalPnl / Math.max(maxCapitalUsed, 1)) * 100;
  if (summary.totalPnl > 0) {
    score += Math.min(20, Math.max(6, totalReturnVsCap * 0.6));
  } else if (summary.totalPnl < 0) {
    score -= Math.min(35, Math.max(6, Math.abs(totalReturnVsCap) * 0.8));
  }

  if (avgDownLosingCampaigns.length > 0) score -= 12;
  if (deepHoldLosses.length > 0) score -= 10;
  if (summary.hasDerivatives && summary.derivativePnl < 0) {
    const derivImpact =
      Math.abs(summary.derivativePnl) / Math.max(Math.abs(summary.stockPnl), maxCapitalUsed, 1);
    score -= derivImpact >= 0.3 ? 12 : 4;
  }
  if (grossPnlBeforeFee > 0 && summary.totalPnl < 0) score -= 10;
  else if (feeDragPctOfCapital > 2) score -= 6;
  if (
    summary.postExitChangePct !== null &&
    summary.postExitChangePct <= -35 &&
    summary.holdingQty === 0
  ) {
    score += 8; // 果断逃顶/救命止损加分
  }

  score = Math.max(15, Math.min(96, Math.round(score)));
  const grade: HindsightGrade =
    score >= 85 ? 'S' : score >= 75 ? 'A' : score >= 60 ? 'B' : score >= 45 ? 'C' : 'D';

  const badgeText =
    grade === 'S'
      ? '教科书级实战'
      : grade === 'A'
      ? '纪律良好'
      : grade === 'B'
      ? '中规中矩·有改进空间'
      : grade === 'C'
      ? '节奏失误·需纠偏'
      : '重灾区·必须立规矩';

  // 生成一段有血有肉的「事后诸葛亮」核心复盘点评
  const topCritical = findings.find((f) => f.severity === 'critical');
  const topPositive = findings.find((f) => f.severity === 'positive');

  let headline: string;
  let verdict: string;

  if (summary.totalPnl < 0) {
    headline = topCritical
      ? topCritical.title
      : `${summary.underlyingSymbol} 累计亏损 ${fmtMoney(
          Math.abs(summary.totalPnl),
          cur,
        )}：复盘核心症结`;
    const parts: string[] = [
      `事后诸葛亮复盘来看，你在 ${summary.underlyingSymbol}（${summary.displayName}）上共出手 ${
        campaigns.length
      } 轮（${summary.orderCount} 笔成交），最终净亏 ${fmtSignedMoney(
        summary.totalPnl,
        cur,
      )}（含手续费/税费 ${fmtMoney(summary.totalFee, cur)}）。`,
    ];
    if (topCritical) {
      parts.push(`最伤本金的败笔在于：${topCritical.detail}`);
    }
    if (whatIfScenarios[0]) {
      parts.push(`回测推演显示，${whatIfScenarios[0].description}`);
    }
    if (topPositive) {
      parts.push(`不过也有值得肯定的一点：${topPositive.title}。`);
    }
    verdict = parts.join(' ');
  } else {
    headline = topPositive
      ? topPositive.title
      : `${summary.underlyingSymbol} 累计净赚 ${fmtSignedMoney(
          summary.totalPnl,
          cur,
        )}：成功经验与优化点`;
    const parts: string[] = [
      `你在 ${summary.underlyingSymbol}（${summary.displayName}）上共操作 ${campaigns.length} 轮（${
        summary.orderCount
      } 笔成交），扣完 ${fmtMoney(summary.totalFee, cur)} 费用后净赚 ${fmtSignedMoney(
        summary.totalPnl,
        cur,
      )}。`,
    ];
    if (topCritical) {
      parts.push(`但本可以赚得更多——${topCritical.detail}`);
    } else if (whatIfScenarios[0]) {
      parts.push(`进一步优化空间：${whatIfScenarios[0].description}`);
    } else {
      parts.push(`整体进出节奏克制、止盈果断，是可以作为标准模板保留下来的正向交易。`);
    }
    verdict = parts.join(' ');
  }

  return {
    score,
    grade,
    badgeText,
    headline,
    verdict,
    metrics: {
      campaignCount: campaigns.length,
      stockCampaignCount: stockCampaigns.length,
      derivativeCampaignCount: derivCampaigns.length,
      winCampaignCount: winCampaigns.length,
      lossCampaignCount: lossCampaigns.length,
      campaignWinRate,
      maxCapitalUsed,
      grossPnlBeforeFee,
      feeDragPctOfCapital,
      avgWinPnl,
      avgLossPnl,
      payoffRatio,
    },
    findings,
    whatIfScenarios,
    prescriptions,
    campaigns,
  };
}
