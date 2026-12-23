import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export type CashEventType =
  | 'DIVIDEND'
  | 'DIVIDEND_FEE'
  | 'CBBC_SETTLEMENT'
  | 'CORP_ACTION_FEE'
  | 'SPLIT_RESIDUAL'
  | 'SHORT_INTEREST'
  | 'DEBIT_INTEREST'
  | 'IPO_INTEREST'
  | 'SBL_FEE'
  | 'IPO_HANDLING_FEE'
  | 'MMF_FLOW'
  | 'PROMO_REWARD'
  | 'FX_CONVERSION';

import type { BrokerType } from './trade-order.entity';

@Entity('trade_cash_event')
export class TradeCashEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ default: 'LONGPORT' })
  broker: BrokerType;

  @Index()
  @Column({ default: 'MAIN' })
  accountType: 'MAIN' | 'SUB';

  @Index({ unique: true })
  @Column()
  eventKey: string;

  @Index()
  @Column()
  market: string; // 'US' | 'HK'

  @Index()
  @Column()
  symbol: string; // e.g. '57176.HK', 'CRWG.US', '3288.HK'

  @Index()
  @Column()
  underlyingSymbol: string; // e.g. '1810.HK', 'CRWG.US', '3288.HK'

  @Column()
  eventType: CashEventType;

  @Column()
  flowName: string; // Raw LongPort transactionFlowName

  @Column('numeric')
  amount: number; // Signed cash flow (+ inflow, - outflow/fee)

  @Column()
  currency: string;

  @Column({ type: 'int', nullable: true })
  settledQuantity: number | null; // e.g. -2080000 for CBBC knock-out

  @Column({ type: 'boolean', default: false })
  closeRemainingPosition: boolean; // true for reverse-split cash-in-lieu residual

  @Column({ type: 'text', default: '' })
  description: string;

  @Index()
  @Column({ type: 'timestamp' })
  eventTime: Date;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
