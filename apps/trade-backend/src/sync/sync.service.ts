// src/sync/sync.service.ts

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Config, TradeContext, Market, OrderSide, OrderStatus } from 'longport';
import { TradeOrder } from '../trade-order/entities/trade-order.entity';
import { TradeOrderFee } from '../trade-order/entities/trade-order-fee.entity';
import { normalizeMoney } from '../utils/money';
// 明日计划接同步所有数据接口+统计数据
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);
  private tradeCtx: TradeContext;

  constructor(
    @InjectRepository(TradeOrder)
    private readonly tradeOrderRepo: Repository<TradeOrder>,

    @InjectRepository(TradeOrderFee)
    private readonly tradeOrderFeeRepo: Repository<TradeOrderFee>,
  ) {
    this.initTradeContext();
  }

  /* =========================
     初始化 LongPort SDK
  ========================= */
  private async initTradeContext() {
    const config = Config.fromEnv();
    this.tradeCtx = await TradeContext.new(config);
  }
  inferInstrumentType(symbol: string): 'STOCK' | 'OPTION' {
    // 例：CRWV251219C82000.US
    if (/^[A-Z]+[0-9]{6}[CP][0-9]+\.US$/.test(symbol)) {
      return 'OPTION';
    }
    return 'STOCK';
  }
  /* =========================
     同步历史订单
  ========================= */
  async syncHistory(params: { market: 'US' | 'HK' }) {
    const { market } = params;

    if (!this.tradeCtx) {
      throw new Error('TradeContext not initialized');
    }

    this.logger.log(
      `🚀 Sync start | market=${market} | ${new Date(
        2025,
        0,
        1,
      ).toISOString()} ~ ${new Date().toISOString()}`,
    );

    /* =========================
       1️⃣ 拉券商历史订单
    ========================= */
    const orders = await this.tradeCtx.historyOrders({
      market: market === 'US' ? Market.US : Market.HK,
      startAt: new Date(2026, 0, 1),
      endAt: new Date(),
      status: [OrderStatus.Filled, OrderStatus.New],
    });

    let inserted = 0;
    let updated = 0;

    /* =========================
       2️⃣ 逐笔处理订单
    ========================= */
    for (const o of orders) {
      const d = await this.tradeCtx.orderDetail(o.orderId);

      /* ===== 成交信息（完全按 Excel 逻辑）===== */

      const executedQty = Number(d.executedQuantity ?? 0);
      const price = normalizeMoney(d.executedPrice, 2);

      const isBuy = d.side === OrderSide.Buy;

      // 买入数量为正，卖出为负
      const quantity = isBuy ? executedQty : -executedQty;

      // 买入金额为负，卖出为正（与你说的规则一致）
      const rawAmount = price * executedQty;
      const amount = isBuy
        ? -normalizeMoney(rawAmount)
        : normalizeMoney(rawAmount);

      // 手续费
      const feeTotal = normalizeMoney(d.chargeDetail?.totalAmount);

      const tradeTime = d.updatedAt ?? d.submittedAt;
      /* =========================
         3️⃣ upsert trade_order
      ========================= */
      // 根据 symbol 后缀自动修正 market（防止数据混乱）
      let correctedMarket = market;
      if (d.symbol.endsWith('.HK')) {
        correctedMarket = 'HK';
      } else if (d.symbol.endsWith('.US')) {
        correctedMarket = 'US';
      }

      const upsertResult = await this.tradeOrderRepo.upsert(
        {
          orderId: d.orderId,
          market: correctedMarket,
          symbol: d.symbol,
          stockName: d.stockName,
          side: isBuy ? 'BUY' : 'SELL',
          currency: d.currency,
          quantity,
          price,
          amount,
          feeTotal,
          tradeTime,
          instrumentType: this.inferInstrumentType(d.symbol),
        },
        ['orderId'],
      );

      if (upsertResult.identifiers.length > 0) {
        inserted++;
      } else {
        updated++;
      }

      /* =========================
         4️⃣ 重建手续费明细
      ========================= */
      await this.tradeOrderFeeRepo.delete({
        orderId: d.orderId,
      });

      const feeEntities: TradeOrderFee[] =
        d.chargeDetail?.items?.flatMap((group) =>
          group.fees.map((fee) =>
            this.tradeOrderFeeRepo.create({
              orderId: d.orderId,
              market: correctedMarket,
              feeCode: fee.code,
              feeName: mapFeeName(correctedMarket, fee.code),
              amount: Number(fee.amount),
              currency: fee.currency,
            }),
          ),
        ) ?? [];

      if (feeEntities.length > 0) {
        await this.tradeOrderFeeRepo.insert(feeEntities);
      }
    }

    this.logger.log(
      `✅ Sync done | total=${orders.length}, inserted=${inserted}, updated=${updated}`,
    );

    return {
      total: orders.length,
      inserted,
      updated,
    };
  }
}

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
};

const US_FEE_NAME_MAP: Record<string, string> = {
  Commission: '佣金',
  PlatformFee: '平台费',
  CATFee: '综合审计跟踪费用',
  ClearingFee: '交收费',
  SECTransactionFee: '证券交易委员会费',
  TradingActivityFee: '交易活动收费',
};

function mapFeeName(market: 'US' | 'HK', code: string) {
  return (
    (market === 'HK' ? HK_FEE_NAME_MAP[code] : US_FEE_NAME_MAP[code]) ??
    '其他交易费用'
  );
}
