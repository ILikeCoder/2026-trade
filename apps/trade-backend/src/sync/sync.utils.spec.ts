import {
  buildTimeWindows,
  computeOrderAmount,
  extractFeeTotal,
  getContractMultiplier,
  inferInstrumentType,
  inferMarketFromSymbol,
  mapFeeName,
  parseCashFlowToFundingRecord,
  resolveTradeTime,
} from './sync.utils';

describe('sync.utils', () => {
  describe('inferInstrumentType & getContractMultiplier', () => {
    it('classifies US options and assigns multiplier 100', () => {
      expect(inferInstrumentType('CRWV251219C82000.US')).toBe('OPTION');
      expect(inferInstrumentType('CBRS260626P162500.US')).toBe('OPTION');
      expect(getContractMultiplier('OPTION')).toBe(100);
    });

    it('classifies US stocks and assigns multiplier 1', () => {
      expect(inferInstrumentType('TSLA.US', 'Tesla')).toBe('STOCK');
      expect(inferInstrumentType('CHAI.US', 'Core AI')).toBe('STOCK');
      expect(getContractMultiplier('STOCK')).toBe(1);
    });

    it('classifies HK CBBCs (50000-69999.HK) and assigns multiplier 1', () => {
      expect(inferInstrumentType('60536.HK', '小米汇丰六乙牛F')).toBe('CBBC');
      expect(inferInstrumentType('54708.HK', '小米法兴八甲熊I')).toBe('CBBC');
      expect(inferInstrumentType('57176.HK', '小米法兴八乙熊R')).toBe('CBBC');
      expect(getContractMultiplier('CBBC')).toBe(1);
    });

    it('classifies HK stocks and leveraged ETFs as STOCK', () => {
      expect(inferInstrumentType('1810.HK', 'XIAOMI-W')).toBe('STOCK');
      expect(inferInstrumentType('7709.HK', 'XL2CSOPHYNIX')).toBe('STOCK');
      expect(inferInstrumentType('9868.HK', 'XPENG-W')).toBe('STOCK');
    });
  });

  describe('computeOrderAmount', () => {
    it('preserves 4-decimal HK CBBC price accuracy', () => {
      expect(computeOrderAmount(0.037, 40000, 1)).toBe(1480);
    });

    it('applies 100x multiplier for US options and stays positive for SELL', () => {
      expect(computeOrderAmount(6.87, -1, 100)).toBe(687);
      expect(computeOrderAmount(1.56, 2, 100)).toBe(312);
    });
  });

  describe('buildTimeWindows', () => {
    it('splits multi-month span into contiguous 60-day windows', () => {
      const start = new Date('2026-01-01T00:00:00.000Z');
      const end = new Date('2026-07-01T00:00:00.000Z');
      const windows = buildTimeWindows(start, end, 60);

      expect(windows.length).toBe(4);
      expect(windows[0].startAt.toISOString()).toBe(start.toISOString());
      expect(windows[windows.length - 1].endAt.toISOString()).toBe(
        end.toISOString(),
      );
      for (let i = 1; i < windows.length; i++) {
        expect(windows[i].startAt.getTime()).toBe(
          windows[i - 1].endAt.getTime(),
        );
      }
    });
  });

  describe('mapFeeName & extractFeeTotal', () => {
    it('maps US option fees and SEC fee accurately', () => {
      expect(
        mapFeeName('US', 'SecuritiesAndExchangeCommissionSECFee'),
      ).toBe('证监会费');
      expect(mapFeeName('US', 'OptionsCommission')).toBe('期权佣金');
      expect(mapFeeName('US', 'OptionsExchangeFee')).toBe('期权交易所费');
      expect(mapFeeName('HK', 'FRCTransactionLevy')).toBe('会财局交易征费');
      expect(mapFeeName('US', 'NewFutureFee', 'Broker Custom Fee')).toBe(
        'Broker Custom Fee',
      );
    });

    it('extracts totalAmount or falls back to summing fee items', () => {
      expect(extractFeeTotal({ totalAmount: '15.19' })).toBe(15.19);
      expect(
        extractFeeTotal({
          items: [
            { fees: [{ amount: '1.00' }, { amount: '0.34' }] },
          ],
        }),
      ).toBe(1.34);
    });
  });

  describe('resolveTradeTime & inferMarketFromSymbol', () => {
    it('prefers executionTime, then Filled history time, then submittedAt', () => {
      const exec = new Date('2026-06-02T08:34:08.000Z');
      expect(
        resolveTradeTime({
          executionTime: exec,
          submittedAt: '2026-06-02T08:21:07.000Z',
        }).toISOString(),
      ).toBe(exec.toISOString());

      expect(
        resolveTradeTime({
          history: [
            { status: 'New', time: '2026-06-02T08:21:07.000Z' },
            { status: 'Filled', time: '2026-06-02T08:34:08.000Z' },
          ],
          submittedAt: '2026-06-02T08:21:07.000Z',
        }).toISOString(),
      ).toBe('2026-06-02T08:34:08.000Z');
    });

    it('infers market from symbol suffix', () => {
      expect(inferMarketFromSymbol('60536.HK')).toBe('HK');
      expect(inferMarketFromSymbol('TSLA.US')).toBe('US');
    });
  });

  describe('parseCashFlowToFundingRecord', () => {
    it('parses deposit, withdrawal, and main-sub account transfers', () => {
      const dep = parseCashFlowToFundingRecord({
        transactionFlowName: 'Deposit Cash',
        businessTime: '2025-10-13T03:31:02+00:00',
        balance: '100000.00',
        currency: 'HKD',
        description: '',
      });
      expect(dep?.recordType).toBe('DEPOSIT');
      expect(dep?.amount).toBe(100000);
      expect(dep?.absAmount).toBe(100000);

      const wd = parseCashFlowToFundingRecord({
        transactionFlowName: 'Cash Withdrawal',
        businessTime: '2026-06-16T03:20:42+00:00',
        balance: '-50000.00',
        currency: 'HKD',
        description: '',
      });
      expect(wd?.recordType).toBe('WITHDRAWAL');
      expect(wd?.amount).toBe(-50000);
      expect(wd?.absAmount).toBe(50000);

      const trIn = parseCashFlowToFundingRecord({
        transactionFlowName: 'mainsubcashtransfer',
        businessTime: '2026-04-02T11:05:03+00:00',
        balance: '3300.00',
        currency: 'USD',
        description: '',
      });
      expect(trIn?.recordType).toBe('TRANSFER_IN');

      const trOut = parseCashFlowToFundingRecord({
        transactionFlowName: 'mainsubcashtransfer',
        businessTime: '2025-10-22T12:00:04+00:00',
        balance: '-3000.00',
        currency: 'USD',
        description: '',
      });
      expect(trOut?.recordType).toBe('TRANSFER_OUT');
    });
  });
});
