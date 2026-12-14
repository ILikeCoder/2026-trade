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

@Entity('trade_order')
export class TradeOrder {
  @PrimaryGeneratedColumn()
  id: number;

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
