import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export type FundingRecordType =
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT';

import type { BrokerType } from './trade-order.entity';

@Entity('trade_funding_record')
export class TradeFundingRecord {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ default: 'LONGPORT' })
  broker: BrokerType;

  @Index({ unique: true })
  @Column()
  eventKey: string;

  @Index()
  @Column()
  recordType: FundingRecordType;

  @Column()
  flowName: string;

  @Column('numeric')
  amount: number; // Signed (+ inflow, - outflow)

  @Column('numeric')
  absAmount: number; // Positive magnitude

  @Column()
  currency: string;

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
