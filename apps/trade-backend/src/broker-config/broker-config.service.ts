import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Repository } from 'typeorm';

import {
  BrokerConfigEntity,
  type BrokerAuthMode,
  type SupportedConfigBroker,
} from './entities/broker-config.entity';

export interface BrokerFieldSpec {
  key: string;
  label: string;
  secret: boolean;
  required?: boolean;
  multiline?: boolean;
  placeholder?: string;
  hint?: string;
}

export interface BrokerCatalogItem {
  broker: SupportedConfigBroker;
  name: string;
  subtitle: string;
  defaultAuthMode: BrokerAuthMode;
  supportedAuthModes: Array<{ label: string; value: BrokerAuthMode }>;
  integrationStatus: 'LIVE' | 'ARCHIVE' | 'READY';
  docsNote: string;
  fields: BrokerFieldSpec[];
}

export const SUPPORTED_BROKERS: SupportedConfigBroker[] = [
  'LONGPORT',
  'TIGER',
  'HSTONG',
  'IBKR',
  'USMART',
];

export const BROKER_CATALOG: BrokerCatalogItem[] = [
  {
    broker: 'LONGPORT',
    name: '长桥证券 (LongPort)',
    subtitle: 'OpenAPI SDK · 支持主账户与日内融子账户，提供实时港美股行情',
    defaultAuthMode: 'OPENAPI',
    supportedAuthModes: [{ label: 'OpenAPI 令牌', value: 'OPENAPI' }],
    integrationStatus: 'LIVE',
    docsNote:
      '可在长桥开发者后台刷新 Access Token；保存后加密写入本地 PostgreSQL 并刷新内存缓存，无需重启服务。',
    fields: [
      {
        key: 'appKey',
        label: 'App Key',
        secret: false,
        required: true,
        placeholder: '输入长桥 LONGPORT_APP_KEY',
      },
      {
        key: 'appSecret',
        label: 'App Secret',
        secret: true,
        required: true,
        placeholder: '留空则保留已保存的 Secret',
      },
      {
        key: 'accessToken',
        label: '主账户 Access Token',
        secret: true,
        required: true,
        multiline: true,
        placeholder: '输入主账户 JWT Access Token（留空保留原值）',
      },
      {
        key: 'subAccessToken',
        label: '日内融子账户 Access Token（可选）',
        secret: true,
        required: false,
        multiline: true,
        placeholder: '如开通了日内融子账户，可在此配置子账户 Token',
      },
    ],
  },
  {
    broker: 'TIGER',
    name: '老虎证券 (Tiger Brokers)',
    subtitle: 'OpenAPI REST (RSA) · 支持美港股成交、分红、IPO 中签与实时持仓对账',
    defaultAuthMode: 'OPENAPI',
    supportedAuthModes: [{ label: 'OpenAPI RSA 密钥', value: 'OPENAPI' }],
    integrationStatus: 'LIVE',
    docsNote:
      '支持直接填写 Tiger ID、资金账号与 RSA 私钥（PK8 / PK1），也可一键从 ~/.tigeropen 或 .env 导入并加密入库。',
    fields: [
      {
        key: 'tigerId',
        label: 'Tiger ID',
        secret: false,
        required: true,
        placeholder: '例如 2015xxxx',
      },
      {
        key: 'account',
        label: '资金账号 (Account)',
        secret: false,
        required: true,
        placeholder: '例如 944xxxx',
      },
      {
        key: 'privateKey',
        label: 'RSA 私钥 (PK8 / PK1)',
        secret: true,
        required: true,
        multiline: true,
        placeholder: '粘贴 PEM 或单行 Base64 私钥（留空保留原值）',
      },
      {
        key: 'secretKey',
        label: '机构 Secret Key（可选）',
        secret: true,
        required: false,
        placeholder: '个人账户一般无需填写',
      },
    ],
  },
  // {
  //   broker: 'HSTONG',
  //   name: '华盛证券 (Valuable Capital)',
  //   subtitle: '支持官方年度 Excel 对账单归档导入（销户可用）及本地 Gateway 桥接',
  //   defaultAuthMode: 'EXCEL_IMPORT',
  //   supportedAuthModes: [
  //     { label: '官方对账单归档导入', value: 'EXCEL_IMPORT' },
  //     { label: '本地 OpenAPI Gateway', value: 'OPENAPI' },
  //   ],
  //   integrationStatus: 'ARCHIVE',
  //   docsNote:
  //     '已销户或未开 OpenAPI 时推荐使用「官方对账单归档导入」，填入存放年度 Excel 的本地目录路径即可一键幂等重算。',
  //   fields: [
  //     {
  //       key: 'excelDir',
  //       label: '官方年度对账单目录路径',
  //       secret: false,
  //       required: false,
  //       placeholder: '/Users/qiuyun/Desktop/2026-trade/apps/trade-backend/data/hstong-statements',
  //       hint: '用于离线导入华盛 2025/2026 年度交易、资金流水与资产表',
  //     },
  //     {
  //       key: 'account',
  //       label: '华盛账号（OpenAPI 模式）',
  //       secret: false,
  //       required: false,
  //       placeholder: '仅启用本地 Gateway 时填写',
  //     },
  //     {
  //       key: 'password',
  //       label: '交易密码 / Token（OpenAPI 模式）',
  //       secret: true,
  //       required: false,
  //       placeholder: '留空保留原值',
  //     },
  //     {
  //       key: 'gatewayPort',
  //       label: '本地 Gateway 端口',
  //       secret: false,
  //       required: false,
  //       placeholder: '默认 11111',
  //     },
  //   ],
  // },
  {
    broker: 'IBKR',
    name: '盈透证券 (Interactive Brokers)',
    subtitle: 'Flex Web Service · 支持多年度 Query ID 逗号分隔合并，突破单次 365 天限制',
    defaultAuthMode: 'FLEX_QUERY',
    supportedAuthModes: [{ label: 'Flex Web Service Token', value: 'FLEX_QUERY' }],
    integrationStatus: 'LIVE',
    docsNote:
      'IBKR 单个 Flex Query 最多查 365 天。要查开户至今（2年+）全量数据：在 IBKR 后台把你的 Activity Flex Query 复制为按自然年（如 2024全年、2025全年、近365天）的多个 Query，把多个 Query ID 用英文逗号分隔填在下方即可自动合并去重！建议勾选 Trades、Cash Transactions、Open Positions 三个模块。',
    fields: [
      {
        key: 'accountId',
        label: 'IBKR 账号 (Account ID)',
        secret: false,
        required: true,
        placeholder: '例如 U17626508',
      },
      {
        key: 'flexToken',
        label: 'Flex Web Service Token',
        secret: true,
        required: true,
        placeholder: '粘贴 IBKR Flex Token（留空保留原值）',
      },
      {
        key: 'queryId',
        label: 'Activity Flex Query ID（支持多个，英文逗号分隔）',
        secret: false,
        required: true,
        placeholder: '例如 1755543 或 1755543,1755888,1755999',
        hint: 'IBKR 单次查询上限 365 天；填多个年度 Query ID（英文逗号分隔）即可一次拉齐开户至今全部年份',
      },
    ],
  },
];

@Injectable()
export class BrokerConfigService implements OnModuleInit {
  private readonly logger = new Logger(BrokerConfigService.name);
  private readonly memoryCache = new Map<
    SupportedConfigBroker,
    {
      enabled: boolean;
      authMode: BrokerAuthMode;
      values: Record<string, string>;
      source: 'DB';
      updatedAt: Date;
    }
  >();
  private readonly onChangeListeners: Array<(broker: SupportedConfigBroker) => void> = [];

  constructor(
    @InjectRepository(BrokerConfigEntity)
    private readonly repo: Repository<BrokerConfigEntity>,
  ) {}

  async onModuleInit() {
    await this.reloadCache();
  }

  onConfigChanged(listener: (broker: SupportedConfigBroker) => void) {
    this.onChangeListeners.push(listener);
  }

  private notifyChanged(broker: SupportedConfigBroker) {
    for (const fn of this.onChangeListeners) {
      try {
        fn(broker);
      } catch (err) {
        this.logger.warn(
          `BrokerConfig listener error for ${broker}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  private getEncryptionKey(): Buffer {
    const rawSecret =
      process.env.BROKER_CONFIG_SECRET?.trim() ||
      process.env.JWT_SECRET?.trim() ||
      `trade-local-vault:${process.env.DB_PASSWORD || 'local'}:${
        process.env.DB_NAME || 'trade_db'
      }`;
    return createHash('sha256').update(rawSecret).digest();
  }

  private encryptPayload(values: Record<string, string>): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.getEncryptionKey(), iv);
    const plain = JSON.stringify(values);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  private decryptPayload(blob: string): Record<string, string> {
    if (!blob?.trim()) return {};
    const parts = blob.split(':');
    if (parts.length !== 3) return {};
    try {
      const iv = Buffer.from(parts[0]!, 'hex');
      const tag = Buffer.from(parts[1]!, 'hex');
      const data = Buffer.from(parts[2]!, 'hex');
      const decipher = createDecipheriv('aes-256-gcm', this.getEncryptionKey(), iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(decrypted);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      this.logger.warn(
        `Failed to decrypt broker_config payload: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return {};
    }
  }

  async reloadCache() {
    this.memoryCache.clear();
    try {
      const rows = await this.repo.find();
      for (const row of rows) {
        const values = this.decryptPayload(row.encryptedPayload);
        this.memoryCache.set(row.broker, {
          enabled: row.enabled,
          authMode: row.authMode,
          values,
          source: 'DB',
          updatedAt: row.updatedAt,
        });
      }
      this.logger.log(
        `Loaded ${this.memoryCache.size} encrypted broker config(s) into memory cache`,
      );
    } catch (err) {
      this.logger.warn(
        `BrokerConfig initial cache load skipped: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private readTigerEnvFallback(): Record<string, string> {
    let fileProps: Record<string, string> = {};
    const candidates = [
      process.env.TIGER_CONFIG_PATH?.trim(),
      join(homedir(), '.tigeropen', 'tiger_openapi_config.properties'),
      join(process.cwd(), 'tiger_openapi_config.properties'),
    ].filter(Boolean) as string[];

    for (const p of candidates) {
      if (existsSync(p)) {
        try {
          const content = readFileSync(p, 'utf8');
          for (const rawLine of content.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#') || line.startsWith(';')) continue;
            const eqIdx = line.indexOf('=');
            if (eqIdx === -1) continue;
            fileProps[line.slice(0, eqIdx).trim()] = line.slice(eqIdx + 1).trim();
          }
        } catch {
          // ignore
        }
        break;
      }
    }

    let privateKey = (
      process.env.TIGER_PRIVATE_KEY ||
      process.env.TIGEROPEN_PRIVATE_KEY ||
      fileProps.private_key_pk8 ||
      fileProps.private_key_pk1 ||
      ''
    ).trim();
    const keyPath = process.env.TIGER_PRIVATE_KEY_PATH?.trim();
    if (!privateKey && keyPath && existsSync(keyPath)) {
      try {
        privateKey = readFileSync(keyPath, 'utf8').trim();
      } catch {
        // ignore
      }
    }

    return {
      tigerId: (
        process.env.TIGER_ID ||
        process.env.TIGEROPEN_TIGER_ID ||
        fileProps.tiger_id ||
        ''
      ).trim(),
      account: (
        process.env.TIGER_ACCOUNT ||
        process.env.TIGEROPEN_ACCOUNT ||
        fileProps.account ||
        ''
      ).trim(),
      privateKey,
      secretKey: (
        process.env.TIGER_SECRET_KEY ||
        process.env.TIGEROPEN_SECRET_KEY ||
        fileProps.secret_key ||
        ''
      ).trim(),
    };
  }

  private readEnvFallback(broker: SupportedConfigBroker): Record<string, string> {
    switch (broker) {
      case 'LONGPORT':
        return {
          appKey: (process.env.LONGPORT_APP_KEY || '').trim(),
          appSecret: (process.env.LONGPORT_APP_SECRET || '').trim(),
          accessToken: (process.env.LONGPORT_ACCESS_TOKEN || '').trim(),
          subAccessToken: (process.env.LONGPORT_SUB_ACCESS_TOKEN || '').trim(),
        };
      case 'TIGER':
        return this.readTigerEnvFallback();
      case 'HSTONG':
        return {
          excelDir:
            process.env.HSTONG_EXCEL_DIR?.trim() ||
            join(process.cwd(), 'data', 'hstong-statements'),
          account: (process.env.HSTONG_ACCOUNT || '').trim(),
          password: (process.env.HSTONG_PASSWORD || process.env.HSTONG_TOKEN || '').trim(),
          gatewayPort: (process.env.HSTONG_GATEWAY_PORT || '11111').trim(),
        };
      case 'IBKR':
        return {
          accountId: (process.env.IBKR_ACCOUNT_ID || '').trim(),
          flexToken: (process.env.IBKR_FLEX_TOKEN || '').trim(),
          queryId: (process.env.IBKR_FLEX_QUERY_ID || '').trim(),
        };
      case 'USMART':
        return {
          accountId: (process.env.USMART_ACCOUNT_ID || '').trim(),
          statementDir: (process.env.USMART_STATEMENT_DIR || '').trim(),
          apiToken: (process.env.USMART_API_TOKEN || '').trim(),
        };
    }
  }

  /**
   * Synchronous read from memory cache (DB encrypted vault takes priority over .env fallback).
   */
  getResolvedCredentials(broker: SupportedConfigBroker): {
    source: 'DB' | 'ENV' | 'NONE';
    enabled: boolean;
    authMode: BrokerAuthMode;
    values: Record<string, string>;
  } {
    const spec = BROKER_CATALOG.find((b) => b.broker === broker)!;
    const cached = this.memoryCache.get(broker);
    const envVals = this.readEnvFallback(broker);

    if (cached) {
      const merged: Record<string, string> = {};
      for (const f of spec.fields) {
        merged[f.key] = (cached.values[f.key] || envVals[f.key] || '').trim();
      }
      const hasAny = Object.values(merged).some(Boolean);
      return {
        source: hasAny ? 'DB' : 'NONE',
        enabled: cached.enabled,
        authMode: cached.authMode,
        values: merged,
      };
    }

    const hasAnyEnv = Object.values(envVals).some(Boolean);
    return {
      source: hasAnyEnv ? 'ENV' : 'NONE',
      enabled: true,
      authMode: spec.defaultAuthMode,
      values: envVals,
    };
  }

  private maskValue(val: string, secret: boolean): string {
    const v = (val || '').trim();
    if (!v) return '';
    if (!secret) {
      return v;
    }
    if (v.length <= 8) return '••••••••';
    return `${v.slice(0, 4)}••••${v.slice(-4)}`;
  }

  private extractJwtExpiryIso(token?: string): string | null {
    if (!token) return null;
    try {
      const parts = token.split('.');
      if (parts.length < 2) return null;
      const payloadB64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
      const json = JSON.parse(Buffer.from(payloadB64, 'base64').toString('utf8'));
      if (typeof json.exp === 'number' && json.exp > 0) {
        return new Date(json.exp * 1000).toISOString();
      }
    } catch {
      // not a JWT
    }
    return null;
  }

  private normalizeBrokerKey(raw: string): SupportedConfigBroker {
    const upper = (raw || '').trim().toUpperCase() as SupportedConfigBroker;
    if (!SUPPORTED_BROKERS.includes(upper)) {
      throw new BadRequestException(`不支持的券商代码: ${raw}`);
    }
    return upper;
  }

  async listSafeConfigs() {
    const dbRows = await this.repo.find();
    const dbMap = new Map(dbRows.map((r) => [r.broker, r]));

    return BROKER_CATALOG.map((spec) => {
      const resolved = this.getResolvedCredentials(spec.broker);
      const dbRow = dbMap.get(spec.broker);

      const fields = spec.fields.map((f) => {
        const rawVal = resolved.values[f.key] || '';
        return {
          ...f,
          hasValue: Boolean(rawVal),
          maskedValue: this.maskValue(rawVal, f.secret),
          // Non-secret fields can be prefilled cleanly in the edit form
          plainValue: f.secret ? undefined : rawVal,
        };
      });

      const requiredMissing = fields.filter((f) => f.required && !f.hasValue).map((f) => f.label);

      const configured =
        spec.broker === 'HSTONG'
          ? Boolean(
              (resolved.values.excelDir && existsSync(resolved.values.excelDir)) ||
                (resolved.values.account && resolved.values.password),
            )
          : spec.broker === 'USMART'
          ? Boolean(
              resolved.values.accountId || resolved.values.statementDir || resolved.values.apiToken,
            )
          : requiredMissing.length === 0;

      const tokenExpiresAt =
        spec.broker === 'LONGPORT' ? this.extractJwtExpiryIso(resolved.values.accessToken) : null;
      const subTokenExpiresAt =
        spec.broker === 'LONGPORT'
          ? this.extractJwtExpiryIso(resolved.values.subAccessToken)
          : null;

      return {
        broker: spec.broker,
        name: spec.name,
        subtitle: spec.subtitle,
        integrationStatus: spec.integrationStatus,
        docsNote: spec.docsNote,
        supportedAuthModes: spec.supportedAuthModes,
        authMode: resolved.authMode,
        enabled: resolved.enabled,
        source: resolved.source,
        storedInDb: Boolean(dbRow),
        configured,
        requiredMissing,
        tokenExpiresAt,
        subTokenExpiresAt,
        lastTestedAt: dbRow?.lastTestedAt ?? null,
        lastTestOk: dbRow?.lastTestOk ?? null,
        lastTestMessage: dbRow?.lastTestMessage ?? '',
        updatedAt: dbRow?.updatedAt ?? null,
        fields,
      };
    });
  }

  async saveConfig(
    brokerParam: string,
    payload: {
      authMode?: BrokerAuthMode;
      enabled?: boolean;
      values?: Record<string, string>;
    },
  ) {
    const broker = this.normalizeBrokerKey(brokerParam);
    const spec = BROKER_CATALOG.find((b) => b.broker === broker)!;
    const existingRow = await this.repo.findOne({ where: { broker } });
    const existingValues = existingRow
      ? this.decryptPayload(existingRow.encryptedPayload)
      : this.readEnvFallback(broker);

    const incoming = payload.values ?? {};
    const merged: Record<string, string> = {};
    for (const f of spec.fields) {
      const provided = incoming[f.key];
      if (typeof provided === 'string') {
        const trimmed = provided.trim();
        if (f.secret) {
          // Blank secret input preserves existing saved secret; explicit "__CLEAR__" clears it
          if (trimmed === '__CLEAR__') {
            merged[f.key] = '';
          } else if (trimmed.length > 0) {
            merged[f.key] = trimmed;
          } else {
            merged[f.key] = existingValues[f.key] || '';
          }
        } else {
          merged[f.key] = trimmed;
        }
      } else {
        merged[f.key] = existingValues[f.key] || '';
      }
    }

    const authMode = payload.authMode || existingRow?.authMode || spec.defaultAuthMode;
    const enabled =
      typeof payload.enabled === 'boolean' ? payload.enabled : existingRow?.enabled ?? true;

    const encryptedPayload = this.encryptPayload(merged);
    const configuredKeys = Object.entries(merged)
      .filter(([, v]) => Boolean(v))
      .map(([k]) => k);
    const metaJson = JSON.stringify({ configuredKeys });

    if (existingRow) {
      existingRow.authMode = authMode;
      existingRow.enabled = enabled;
      existingRow.encryptedPayload = encryptedPayload;
      existingRow.metaJson = metaJson;
      await this.repo.save(existingRow);
    } else {
      await this.repo.save(
        this.repo.create({
          broker,
          authMode,
          enabled,
          encryptedPayload,
          metaJson,
          lastTestedAt: null,
          lastTestOk: null,
          lastTestMessage: '',
        }),
      );
    }

    await this.reloadCache();
    this.notifyChanged(broker);
    this.logger.log(
      `Saved encrypted broker config for ${broker} (${configuredKeys.length} field(s))`,
    );

    const all = await this.listSafeConfigs();
    return all.find((x) => x.broker === broker);
  }

  async importFromEnv(brokerParam: string) {
    const broker = this.normalizeBrokerKey(brokerParam);
    const envVals = this.readEnvFallback(broker);
    const hasAny = Object.values(envVals).some(Boolean);
    if (!hasAny) {
      throw new BadRequestException(`当前环境变量或本地配置文件中未检测到 ${broker} 的凭证`);
    }
    return this.saveConfig(broker, { values: envVals });
  }

  async deleteConfig(brokerParam: string) {
    const broker = this.normalizeBrokerKey(brokerParam);
    await this.repo.delete({ broker });
    await this.reloadCache();
    this.notifyChanged(broker);
    return { broker, deleted: true };
  }

  async recordTestResult(broker: SupportedConfigBroker, ok: boolean, message: string) {
    const existing = await this.repo.findOne({ where: { broker } });
    if (existing) {
      existing.lastTestedAt = new Date();
      existing.lastTestOk = ok;
      existing.lastTestMessage = message;
      await this.repo.save(existing);
    }
  }
}
