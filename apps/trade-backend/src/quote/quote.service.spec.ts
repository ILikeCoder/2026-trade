import {
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Config, QuoteContext } from 'longport';
import type { BrokerConfigService } from '../broker-config/broker-config.service';
import { QuoteController } from './quote.controller';
import { QuoteService } from './quote.service';

jest.mock('longport', () => ({
  Config: Object.assign(jest.fn(), { fromEnv: jest.fn() }),
  QuoteContext: { new: jest.fn() },
}));

function setup() {
  const values = { appKey: 'key', appSecret: 'secret', accessToken: 'old' };
  const getResolvedCredentials = jest.fn().mockReturnValue({ source: 'DB', values });
  const onConfigChanged = jest.fn();
  const service = new QuoteService({
    getResolvedCredentials,
    onConfigChanged,
  } as unknown as BrokerConfigService);
  const quote = jest.fn();
  const staticInfo = jest.fn();
  const connect = jest.mocked(QuoteContext.new);
  connect.mockResolvedValue({ quote, staticInfo } as unknown as QuoteContext);
  return {
    service,
    controller: new QuoteController(service),
    getResolvedCredentials,
    changed: onConfigChanged.mock.calls[0][0],
    values,
    connect,
    quote,
    staticInfo,
  };
}

const timestamp = new Date('2026-01-01T00:00:00Z');
const stock = { symbol: '1810.HK', lastDone: '25.5', timestamp };

describe('QuoteService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
  });

  it('rejects missing or malformed symbols without calling the SDK', async () => {
    const { controller, connect } = setup();
    await expect(controller.getQuotes(' ')).rejects.toThrow(BadRequestException);
    await expect(controller.getQuotes(undefined, ' , ')).rejects.toThrow(BadRequestException);
    await expect(controller.getQuotes('INVALID_NO_SUCH_STOCK.US')).rejects.toThrow(
      BadRequestException,
    );
    expect(connect).not.toHaveBeenCalled();
  });

  it('returns 404 for missing quotes and 400 for an SDK-rejected symbol', async () => {
    const { service, quote } = setup();
    quote.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('Invalid symbol'));
    await expect(service.getQuote('UNKNOWN.US')).rejects.toThrow(NotFoundException);
    await expect(service.getQuote('UNKNOWN.US')).rejects.toThrow(BadRequestException);
  });

  it('falls back through post/pre market and previous close, skipping only unpriced rows', async () => {
    const { controller, quote, service } = setup();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const noPrice = { symbol: 'OLD.US', lastDone: '0', prevClose: '0.00', timestamp };
    quote.mockResolvedValueOnce([
      {
        symbol: 'ABC.US',
        lastDone: '0',
        postMarketQuote: { lastDone: '1.25' },
        prevClose: '2',
        timestamp,
      },
      noPrice,
      {
        symbol: 'BRK.B.US',
        lastDone: '0.000',
        postMarketQuote: { lastDone: '-1' },
        preMarketQuote: { lastDone: '3' },
        timestamp,
      },
      { ...stock, lastDone: '0.000', postMarketQuote: { lastDone: 'NaN' }, prevClose: '24.75' },
    ]);
    const result = await controller.getQuotes(
      undefined,
      'abc.US,OLD.US,BRK.B.US,1810.HK,ABC.US,INVALID_NO_SUCH_STOCK.US',
    );
    expect(result).toMatchObject([
      { symbol: 'ABC.US', price: 1.25 },
      { symbol: 'BRK.B.US', price: 3 },
      { symbol: '1810.HK', price: 24.75 },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('OLD.US'));
    expect(quote).toHaveBeenCalledTimes(1);
    expect(quote).toHaveBeenCalledWith(['ABC.US', 'OLD.US', 'BRK.B.US', '1810.HK']);
    quote.mockResolvedValueOnce([]).mockResolvedValueOnce([noPrice]);
    await expect(service.getQuotes(['1810.HK', 'OLD.US'])).resolves.toMatchObject([
      { price: 24.75 },
    ]);
    expect(quote).toHaveBeenLastCalledWith(['OLD.US']);
    await expect(service.getQuote('OLD.US')).rejects.toThrow(NotFoundException);
  });

  it('shares a connection for name and price lookups, refreshing both only for LONGPORT', async () => {
    const { service, getResolvedCredentials, changed, values, connect, quote, staticInfo } =
      setup();
    quote.mockResolvedValueOnce([stock]).mockResolvedValueOnce([{ ...stock, lastDone: '26' }]);
    staticInfo
      .mockResolvedValueOnce([{ symbol: stock.symbol, nameCn: '小米' }])
      .mockResolvedValueOnce([{ symbol: stock.symbol, nameCn: '小米集团' }]);
    const read = () =>
      Promise.all([service.getQuote(stock.symbol), service.getChineseNames([stock.symbol])]);
    await read();
    expect(getResolvedCredentials).toHaveBeenCalledWith('LONGPORT');
    expect(Config).toHaveBeenCalledWith(expect.objectContaining(values));
    changed('TIGER');
    await read();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(quote).toHaveBeenCalledTimes(1);
    expect(staticInfo).toHaveBeenCalledTimes(1);
    values.accessToken = 'new';
    changed('LONGPORT');
    const [price, names] = await read();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(Config).toHaveBeenLastCalledWith(expect.objectContaining({ accessToken: 'new' }));
    expect(price.price).toBe(26);
    expect(names.get(stock.symbol)).toBe('小米集团');
  });

  it('uses the SDK environment fallback and retries after connection failure', async () => {
    const { service, getResolvedCredentials, connect, quote } = setup();
    getResolvedCredentials.mockReturnValue({ source: 'ENV', values: {} });
    connect.mockRejectedValueOnce(new Error('offline'));
    quote.mockResolvedValueOnce([stock]);
    await expect(service.getQuote(stock.symbol)).rejects.toThrow(ServiceUnavailableException);
    await expect(service.getQuote(stock.symbol)).resolves.toMatchObject({ price: 25.5 });
    expect(Config.fromEnv).toHaveBeenCalledTimes(2);
  });

  it('does not cache a late response from an obsolete connection', async () => {
    const { service, changed, connect, quote } = setup();
    let complete!: (rows: unknown[]) => void;
    const stale = new Promise<unknown[]>((resolve) => {
      complete = resolve;
    });
    connect.mockResolvedValueOnce({ quote: () => stale } as unknown as QuoteContext);
    const oldRequest = service.getQuote(stock.symbol);
    changed('LONGPORT');
    quote.mockResolvedValueOnce([{ ...stock, lastDone: '26' }]);
    await service.getQuote(stock.symbol);
    complete([stock]);
    await oldRequest;
    await expect(service.getQuote(stock.symbol)).resolves.toMatchObject({ price: 26 });
    expect(quote).toHaveBeenCalledTimes(1);
  });
});
