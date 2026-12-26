import { BadRequestException } from '@nestjs/common';
import { IbkrSyncService } from './ibkr-sync.service';
import { TigerSyncService } from './tiger-sync.service';

function mockDependencies(values: Record<string, string> = {}) {
  const query = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([]),
  };
  const createQueryBuilder = jest.fn().mockReturnValue(query);
  const upsert = jest.fn();
  const args = [
    { createQueryBuilder },
    {},
    {},
    { upsert },
    {},
    { getResolvedCredentials: () => ({ values }) },
  ] as unknown as ConstructorParameters<typeof IbkrSyncService>;
  return { args, createQueryBuilder, query, upsert };
}

describe('Tiger transfer_fund', () => {
  it('maps 1/3 and normalizes withdrawals without changing historical keys', async () => {
    const { args, upsert } = mockDependencies();
    const service = new TigerSyncService(...args);
    jest.spyOn(service, 'resolveConfig').mockReturnValue({
      account: 'test',
      privateKey: 'test',
      serverUrl: '',
      source: 'mock',
      tigerId: 'test',
    });
    const transfers = [
      { type: 1, amount: 500 },
      { type: '3', amount: 250 },
      { type: 3, amount: -100 },
      { type: 'WITHDRAWAL', amount: 20 },
    ].map((row, i) => ({
      ...row,
      id: i + 1,
      timestamp: '2026-01-01T00:00:00Z',
      currency: 'USD',
    }));
    service['callTigerApi'] = jest
      .fn()
      .mockImplementation(async (_, method) => (method === 'transfer_fund' ? transfers : []));
    await service.syncHistory({
      market: 'US',
      startAt: '2026-01-01',
      endAt: '2026-01-02',
    });
    expect(upsert.mock.calls.map(([row]) => row)).toMatchObject([
      { recordType: 'DEPOSIT', flowName: '银行入金', amount: 500 },
      {
        recordType: 'WITHDRAWAL',
        flowName: '银行出金',
        amount: -250,
        absAmount: 250,
        eventKey: 'TIGER|a104ae9a18290c480c678fd5673e6f22',
      },
      { recordType: 'WITHDRAWAL', flowName: '银行出金', amount: -100 },
      { recordType: 'WITHDRAWAL', amount: -20 },
    ]);
  });
});

describe('IBKR reconciliation', () => {
  it.each([
    { flexToken: '', queryId: '1' },
    { flexToken: 'token', queryId: ' ' },
  ])('rejects incomplete credentials before accessing the broker or database', async (values) => {
    const { args, createQueryBuilder } = mockDependencies(values);
    const service = new IbkrSyncService(...args);
    const fetchXml = jest.fn();
    service['fetchFlexStatementXml'] = fetchXml;
    await expect(service.reconcilePositions()).rejects.toThrow(BadRequestException);
    expect(fetchXml).not.toHaveBeenCalled();
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });

  it('prefers SUMMARY per symbol and aggregates LOT quantities and costs for other positions', async () => {
    const { args, query } = mockDependencies({ flexToken: 'token', queryId: '1,2' });
    const service = new IbkrSyncService(...args);
    const fetchXml = jest.fn().mockResolvedValue(`
      <OpenPosition symbol="01810" currency="HKD" levelOfDetail="SUMMARY" position="200" costBasisPrice="15" />
      <OpenPosition symbol="1810" currency="HKD" levelOfDetail="LOT" position="50" costBasisPrice="12" />
      <OpenPosition symbol="TSLA" levelOfDetail="LOT" position="-3" costBasisPrice="20" />
      <OpenPosition symbol="TSLA" levelOfDetail="LOT" position="-1" costBasisPrice="40" />
      <OpenPosition symbol="NVDA" levelOfDetail="LOT" position="10" />
      <OpenPosition symbol="NVDA" levelOfDetail="SUMMARY" position="0" />
      <OpenPosition symbol="AAPL" position="8" />
    `);
    service['fetchFlexStatementXml'] = fetchXml;
    query.getRawMany.mockResolvedValue([
      { symbol: '1810.HK', netQty: '200' },
      { symbol: 'TSLA.US', netQty: '-4' },
      { symbol: 'AAPL.US', netQty: '8' },
    ]);
    const result = await service.reconcilePositions();
    expect(fetchXml).toHaveBeenCalledWith('token', '2');
    expect(result.matched).toBe(true);
    expect(result.brokerPositions).toMatchObject([
      { symbol: '1810.HK', quantity: 200, costPrice: 15 },
      { symbol: 'TSLA.US', quantity: -4, costPrice: 25 },
      { symbol: 'AAPL.US', quantity: 8 },
    ]);
  });
});
