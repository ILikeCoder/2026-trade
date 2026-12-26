import { BadRequestException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { BrokerConfigController } from './broker-config.controller';
import { BrokerConfigService, SUPPORTED_BROKERS } from './broker-config.service';
import { BrokerConfigEntity, utcTimestamp } from './entities/broker-config.entity';

function setup() {
  const rows = new Map<string, BrokerConfigEntity>();
  const repo = {
    find: async () => Array.from(rows.values()),
    findOne: async ({ where }) => rows.get(where.broker) ?? null,
    create: (row) => Object.assign(new BrokerConfigEntity(), row),
    save: async (row: BrokerConfigEntity) => {
      rows.set(row.broker, row);
      return row;
    },
  } as unknown as Repository<BrokerConfigEntity>;
  const service = new BrokerConfigService(repo);
  // 即使本机配置了真实私钥，也不能让测试读取它。
  service['readEnvFallback'] = jest.fn(() => ({}));
  return { rows, service, controller: new BrokerConfigController(service) };
}

describe('Broker configuration', () => {
  it('resolves every supported code; hidden brokers keep usable, masked save responses', async () => {
    const { controller, rows, service } = setup();
    for (const broker of SUPPORTED_BROKERS) {
      expect(service.getResolvedCredentials(broker).values).toEqual({});
    }
    const secret = 'not-a-real-secret';
    for (const [broker, key] of [
      ['HSTONG', 'password'],
      ['USMART', 'apiToken'],
    ] as const) {
      const saved = await controller.save(broker.toLowerCase(), {
        values: { account: 'mock', [key]: secret },
      });
      expect(saved.broker).toBe(broker);
      expect(saved.storedInDb).toBe(true);
      expect(JSON.stringify(saved)).not.toContain(secret);
      expect(rows.get(broker)?.encryptedPayload).not.toContain(secret);
      expect(service.getResolvedCredentials(broker).values[key]).toBe(secret);
      await expect(controller.testConnection(broker)).resolves.toMatchObject({ broker, ok: true });
    }
    expect((await controller.list()).map((c) => c.broker)).toEqual(['LONGPORT', 'TIGER', 'IBKR']);
  });

  it('rejects unknown broker codes consistently before reading or saving credentials', async () => {
    const { controller, service, rows } = setup();
    expect(() => service.getResolvedCredentials('BAD' as never)).toThrow(BadRequestException);
    await expect(controller.save('BAD', {})).rejects.toThrow(BadRequestException);
    await expect(controller.testConnection('BAD')).rejects.toThrow(BadRequestException);
    expect(rows.size).toBe(0);
  });

  it('decodes old UTC database columns and local test time without rewriting old rows', async () => {
    const { rows, controller } = setup();
    const old = Object.assign(new BrokerConfigEntity(), {
      broker: 'IBKR',
      metaJson: '{}',
      updatedAt: utcTimestamp.from(new Date(2026, 11, 23, 3, 54, 23, 671)),
      lastTestedAt: utcTimestamp.from(new Date(2026, 11, 23, 11, 54, 23, 663)),
    });
    rows.set('IBKR', old);
    const item = (await controller.list()).find((c) => c.broker === 'IBKR');
    expect(item?.updatedAt?.toISOString()).toBe('2026-12-23T03:54:23.671Z');
    expect(item?.lastTestedAt).toEqual(new Date(2026, 11, 23, 11, 54, 23, 663));
    expect(old.metaJson).toBe('{}');
  });

  it('persists the same instant for updatedAt and lastTestedAt across subsequent credential saves', async () => {
    const { service, rows, controller } = setup();
    await controller.save('IBKR', { values: { accountId: 'fake' } });
    await service.recordTestResult('IBKR', true, 'ok');
    const row = rows.get('IBKR');
    expect(row?.lastTestedAt).toEqual(row?.updatedAt);
    const time = row?.lastTestedAt ?? null;
    expect(time).toBeInstanceOf(Date);
    expect(utcTimestamp.from(utcTimestamp.to(time))).toEqual(time);
    const saved = await controller.save('IBKR', { values: { accountId: 'test2' } });
    expect(saved.lastTestedAt).toEqual(time);
  });
});
