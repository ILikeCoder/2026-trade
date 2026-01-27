import { formatSide, formatTime } from '#/utils/trade-format';

function formatOptionSymbol(symbol: string): string {
  /**
   * 示例：
   * CRWV251121C90000.US
   */
  const main = symbol.replace('.US', '');

  // 标的（前面字母）
  const underlying = main.match(/^[A-Z]+/)?.[0] ?? symbol;

  // 到期日
  const dateMatch = main.match(/(\d{6})/);
  const dateRaw = dateMatch?.[1];
  const expiry = dateRaw
    ? `20${dateRaw.slice(0, 2)}-${dateRaw.slice(2, 4)}-${dateRaw.slice(4, 6)}`
    : '';

  // Call / Put
  const type = main.includes('C') ? 'Call' : 'Put';

  // 行权价
  const strikeMatch = main.match(/([CP])(\d+)$/);
  const strikeRaw = strikeMatch?.[2];
  const strike = strikeRaw ? (Number(strikeRaw) / 1000).toFixed(0) : '';

  return `${underlying} ${expiry.replaceAll('-', '')} ${strike} ${type}`;
}
export const optionColumns = [
  { title: '序号', type: 'seq' as any, width: 50 },

  {
    field: 'symbol',
    title: '期权合约',
    minWidth: 200,
    formatter: ({ cellValue }: any) => formatOptionSymbol(cellValue),
  },

  {
    field: 'side',
    title: '方向',
    minWidth: 80,
    formatter: ({ cellValue }: any) => formatSide(cellValue),
  },

  {
    field: 'price',
    title: '成交价',
    minWidth: 100,
  },

  {
    field: 'quantity',
    title: '张数',
    minWidth: 80,
  },

  {
    field: 'amount',
    title: '成交金额',
    minWidth: 120,
  },

  {
    field: 'feeTotal',
    title: '手续费',
    minWidth: 120,
  },
  {
    field: 'tradeTime',
    title: '成交时间',
    minWidth: 180,
    formatter: ({ cellValue }: any) => formatTime(cellValue),
  },
];

export const stockColumns = [
  { title: '序号', type: 'seq' as any, width: 50 },
  {
    field: 'symbol',
    title: '股票代码',
    width: 120,
  },
  {
    field: 'stockName',
    title: '股票名称',
    minWidth: 160,
  },
  {
    field: 'side',
    title: '方向',
    width: 80,
    formatter: ({ cellValue }: any) => formatSide(cellValue),
  },
  {
    field: 'price',
    title: '成交价',
    width: 120,
  },
  {
    field: 'quantity',
    title: '数量',
    width: 100,
  },

  {
    field: 'amount',
    title: '成交金额',
    width: 140,
  },
  {
    field: 'feeTotal',
    title: '手续费',
    width: 120,
  },
  {
    field: 'tradeTime',
    title: '成交时间',
    sortable: true,
    width: 180,
    formatter: ({ cellValue }: any) => formatTime(cellValue),
  },
];
