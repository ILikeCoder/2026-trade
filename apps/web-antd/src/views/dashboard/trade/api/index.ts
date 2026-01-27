import { requestClient } from '#/api/request';

export const getTradeOrders = (params: any) =>
  requestClient.get('/trade-orders/list', {
    params,
  });

export const getTradeOrderSummary = (params: any) =>
  requestClient.get('/trade-orders/summary', { params });

export const syncHistory = (params: any) =>
  requestClient.get('/sync/history', {
    params,
    timeout: 2 * 60 * 1000,
  });

export function getQuotes(symbols: string[]) {
  return requestClient.get('/quotes', {
    params: {
      symbols: symbols.join(','),
    },
  });
}

export function getTradeSymbolOptions(params: {
  instrumentType: 'OPTION' | 'STOCK';
  market: 'HK' | 'US';
}) {
  return requestClient.get('/trade-orders/symbol-options', {
    params,
  });
}
