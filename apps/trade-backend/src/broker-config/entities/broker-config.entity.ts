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

  @Column({ type: 'timestamp', nullable: true })
  lastTestedAt: Date | null;

  @Column({ type: 'boolean', nullable: true })
  lastTestOk: boolean | null;

  @Column({ type: 'text', default: '' })
  lastTestMessage: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
