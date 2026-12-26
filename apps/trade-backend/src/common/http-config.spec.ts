import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthModule } from '../auth/auth.module';
import { BrokerConfigController } from '../broker-config/broker-config.controller';
import { BrokerConfigService } from '../broker-config/broker-config.service';
import { QuoteController } from '../quote/quote.controller';
import { QuoteService } from '../quote/quote.service';
import { HstongSyncService } from '../sync/hstong-sync.service';
import { IbkrSyncService } from '../sync/ibkr-sync.service';
import { SyncController } from '../sync/sync.controller';
import { SyncService } from '../sync/sync.service';
import { TigerSyncService } from '../sync/tiger-sync.service';
import { TradeOrderController } from '../trade-order/trade-order.controller';
import { TradeOrderService } from '../trade-order/trade-order.service';
import { UserModule } from '../user/user.module';
import { allowedOrigins, requestValidationPipe } from './http-config';
import { ResponseInterceptor } from './interceptors/response.interceptor';

describe('HTTP authentication and validation', () => {
  let app: INestApplication;
  let bearer: string;
  const credentials = { username: 'tester', password: 'unit-test-password' };
  const originalEnv = process.env;
  const brokers = {
    listSafeConfigs: () => [],
    saveConfig: jest.fn((_broker, values) => values),
  };
  const status = { getStatus: () => ({ configured: true }) };
  const sync = { ...status, syncHistory: jest.fn((query) => query) };

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_USERNAME: credentials.username,
      AUTH_PASSWORD: credentials.password,
      AUTH_SECRET: 'isolated-test-only',
      CORS_ALLOWED_ORIGINS: '',
    };
    const module = await Test.createTestingModule({
      imports: [AuthModule, UserModule],
      controllers: [BrokerConfigController, SyncController, TradeOrderController, QuoteController],
      providers: [
        { provide: BrokerConfigService, useValue: brokers },
        { provide: SyncService, useValue: sync },
        { provide: TigerSyncService, useValue: status },
        { provide: HstongSyncService, useValue: status },
        { provide: IbkrSyncService, useValue: sync },
        { provide: TradeOrderService, useValue: { list: (query) => query } },
        { provide: QuoteService, useValue: { getQuote: (symbol) => ({ symbol }) } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.enableCors({ origin: allowedOrigins(), credentials: true });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(requestValidationPipe());
    app.useGlobalInterceptors(new ResponseInterceptor());
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send(credentials)
      .expect(201);
    bearer = 'Bearer ' + login.body.data.accessToken;
  });

  afterAll(async () => {
    process.env = originalEnv;
    await app?.close();
  });

  it.each([
    '/trade-orders/list',
    '/broker-configs',
    '/sync/brokers-status',
    '/quotes?symbol=1810.HK',
    '/auth/codes',
    '/user/info',
  ])('protects %s and accepts the frontend Bearer token', async (path) => {
    const client = request(app.getHttpServer());
    await client.get('/api' + path).expect(401);
    await client
      .get('/api' + path)
      .set('Authorization', 'Bearer invalid')
      .expect(401);
    const { body } = await client
      .get('/api' + path)
      .set('Authorization', bearer)
      .expect(200);
    expect(body.code).toBe(0);
    if (path === '/user/info') expect(body.data.username).toBe(credentials.username);
  });

  it('rejects an expired bearer token', async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 31 * 86400 * 1000);
    try {
      await request(app.getHttpServer())
        .get('/api/trade-orders/list')
        .set('Authorization', bearer)
        .expect(401);
    } finally {
      clock.mockRestore();
    }
  });

  it('guards write and import routes before processing input', async () => {
    const client = request(app.getHttpServer());
    await client.put('/api/broker-configs/TIGER').send({}).expect(401);
    await client.delete('/api/broker-configs/TIGER').expect(401);
    await client.post('/api/sync/ibkr/import-xml').expect(401);
    await client.post('/api/sync/hstong/import-excel').expect(401);
    expect(brokers.saveConfig).not.toHaveBeenCalled();
  });

  it('allows logout without a token, but never issues a token on anonymous refresh', async () => {
    const client = request(app.getHttpServer());
    await client.post('/api/auth/logout').send({ withCredentials: true }).expect(201);
    await client.post('/api/auth/refresh').send({ withCredentials: true }).expect(401);
    const { body } = await client
      .post('/api/auth/refresh')
      .set('Authorization', bearer)
      .expect(201);
    expect(body.data).toEqual(expect.any(String));
    await client
      .get('/api/user/info')
      .set('Authorization', 'Bearer ' + body.data)
      .expect(200);
    await client.post('/api/auth/login').send({ username: 42, password: [] }).expect(400);
  });

  it('preserves supported filters, IBKR sync and nested credential keys but strips extras', async () => {
    const client = request(app.getHttpServer());
    const filters = {
      broker: 'ALL',
      account: 'COMBINED',
      market: 'HK',
      instrumentType: 'STOCK',
      side: 'BUY',
      symbol: '1810.HK',
      underlyingSymbol: '1810.HK',
      search: '小米',
      page: '2',
      pageSize: '30',
      usdToHkd: '7.78',
      startAt: '2025-01-01',
      endAt: '2026-12-26',
      includeSplitResidual: 'true',
      includeShortInterest: 'false',
    };
    const { body } = await client
      .get('/api/trade-orders/list')
      .set('Authorization', bearer)
      .query({ ...filters, unknown: 'ignored' })
      .expect(200);
    expect(body.data).toEqual(filters);
    await client.get('/api/trade-orders/list?page=abc').set('Authorization', bearer).expect(400);
    await client
      .get('/api/sync/history?broker=IBKR&market=HK&account=ALL')
      .set('Authorization', bearer)
      .expect(200);
    expect(sync.syncHistory).toHaveBeenCalledWith();
    const payload = { authMode: 'OPENAPI', enabled: true, values: { accessToken: 'mock' } };
    await client
      .put('/api/broker-configs/LONGPORT')
      .set('Authorization', bearer)
      .send({ ...payload, unknown: 1 })
      .expect(200);
    expect(brokers.saveConfig).toHaveBeenCalledWith('LONGPORT', payload);
  });

  it('limits credentialed CORS to local origins or an explicit allowlist', async () => {
    const client = request(app.getHttpServer());
    for (const origin of ['http://localhost:5666', 'http://127.0.0.1:9500']) {
      await client
        .options('/api/quotes')
        .set('Origin', origin)
        .set('Access-Control-Request-Headers', 'authorization')
        .expect('access-control-allow-origin', origin)
        .expect('access-control-allow-credentials', 'true')
        .expect(204);
    }
    const res = await client.get('/api/auth/codes').set('Origin', 'http://localhost.example:5666');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    process.env.CORS_ALLOWED_ORIGINS = 'https://one.example, https://two.example';
    expect(allowedOrigins()).toEqual(['https://one.example', 'https://two.example']);
  });
});
