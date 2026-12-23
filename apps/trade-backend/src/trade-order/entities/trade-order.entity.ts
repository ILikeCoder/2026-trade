import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export type InstrumentType = 'STOCK' | 'OPTION' | 'CBBC';
export type AccountType = 'MAIN' | 'SUB';
export type BrokerType = 'LONGPORT' | 'TIGER' | 'HSTONG' | 'IBKR';
export type BrokerFilterType = BrokerType | 'ALL';

export function normalizeBroker(input?: string | null): BrokerType {
  const upper = (input ?? '').trim().toUpperCase();
  if (upper === 'TIGER') return 'TIGER';
  if (upper === 'HSTONG') return 'HSTONG';
  if (upper === 'IBKR') return 'IBKR';
  return 'LONGPORT';
}

export function normalizeBrokerFilter(input?: string | null): BrokerFilterType {
  const upper = (input ?? '').trim().toUpperCase();
  if (upper === 'ALL') return 'ALL';
  return normalizeBroker(upper);
}

@Entity('trade_order')
export class TradeOrder {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ default: 'LONGPORT' })
  broker: BrokerType;

  @Index()
  @Column({ default: 'MAIN' })
  accountType: AccountType;

  @Index({ unique: true })
  @Column()
  orderId: string;

  @Column()
  market: string;

  @Index()
  @Column()
  symbol: string;

  @Index()
  @Column({ nullable: true })
  underlyingSymbol?: string;

  @Column()
  stockName: string;

  @Column()
  side: string;

  @Column()
  currency: string;

  @Column('int')
  quantity: number;

  @Column('numeric')
  price: number;

  @Column('numeric')
  amount: number;

  @Column({ nullable: true })
  instrumentType?: InstrumentType;

  @Column({ type: 'int', default: 1 })
  contractMultiplier: number;

  @Column({ nullable: true })
  orderStatus?: string;

  @Column({ nullable: true })
  orderTag?: string;

  @Column({ nullable: true })
  orderType?: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  feeTotal: number | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @Column({ type: 'timestamp' })
  tradeTime: Date;
}
