import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type SupportedConfigBroker =
  | 'LONGPORT'
  | 'TIGER'
  | 'HSTONG'
  | 'IBKR'
  | 'USMART';

export type BrokerAuthMode = 'OPENAPI' | 'EXCEL_IMPORT' | 'FLEX_QUERY';

// 保留旧表的 timestamp 类型：直接改为 timestamptz 会让 synchronize
// 删除再重建已有列。pg 按进程本地时区读写裸时间，这里显式映射为 UTC。
export const utcTimestamp = {
  to(date: Date | null) {
    if (!date) return date;
    return new Date(date.toISOString().slice(0, -1));
  },
  from(date: Date | null) {
    if (!date) return date;
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  },
};

@Entity('broker_config')
export class BrokerConfigEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column()
  broker: SupportedConfigBroker;

  @Column({ default: true })
  enabled: boolean;

  @Column({ default: 'OPENAPI' })
  authMode: BrokerAuthMode;

  /**
   * AES-256-GCM encrypted JSON blob (`ivHex:tagHex:cipherHex`).
   * Never returned in plaintext over HTTP.
   */
  @Column({ type: 'text', default: '' })
  encryptedPayload: string;

  /**
   * Non-sensitive metadata JSON (masked preview, configured fields, etc.)
   */
  @Column({ type: 'text', default: '{}' })
  metaJson: string;

  @Column({ type: 'timestamp', nullable: true, transformer: utcTimestamp })
  lastTestedAt: Date | null;

  @Column({ type: 'boolean', nullable: true })
  lastTestOk: boolean | null;

  @Column({ type: 'text', default: '' })
  lastTestMessage: string;

  @CreateDateColumn({ type: 'timestamp', transformer: utcTimestamp })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp', transformer: utcTimestamp })
  updatedAt: Date;
}
