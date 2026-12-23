// src/trade-order/entities/trade-order-fee.entity.ts

import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  Index,
  CreateDateColumn,
} from 'typeorm';

import type { BrokerType } from './trade-order.entity';

@Entity('trade_order_fee')
@Index(['orderId'])
export class TradeOrderFee {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ default: 'LONGPORT' })
  broker: BrokerType;

  @Index()
  @Column({ default: 'MAIN' })
  accountType: 'MAIN' | 'SUB';

  @Column()
  orderId: string; // 对应 trade_order.orderId（逻辑外键）

  @Column()
  market: string; // 'US' | 'HK'

  @Column()
  feeCode: string; // PlatformFee / StampDuty / CATFee ...

  @Column()
  feeName: string; // 中文名（给报表 / 前端）

  @Column('numeric')
  amount: number;

  @Column()
  currency: string;

  @CreateDateColumn()
  createdAt: Date;
}
