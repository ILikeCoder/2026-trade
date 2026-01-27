import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('trade_order')
export class TradeOrder {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column()
  orderId: string;

  @Column()
  market: string;

  @Column()
  symbol: string;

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
  instrumentType?: 'STOCK' | 'OPTION';

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  feeTotal: number | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @Column({ type: 'timestamp' })
  tradeTime: Date;
}
