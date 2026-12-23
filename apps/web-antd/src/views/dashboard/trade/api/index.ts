import type {
  AccountMode,
  BrokerFilter,
  BrokersStatusMap,
  BrokerType,
  FundingResponse,
  InterestResponse,
  MarketFilter,
  ReconcileResponse,
  TradeOrderItem,
  TradeOverviewResponse,
  UnderlyingDetailResponse,
  UnderlyingsResponse,
} from '../types';

import { requestClient } from '#/api/request';

export const getBrokersStatus = () =>
  requestClient.get<BrokersStatusMap>('/sync/brokers-status');

export const getTradeOverview = (params?: {
  account?: AccountMode;
  broker?: BrokerFilter;
  endAt?: string;
  startAt?: string;
  usdToHkd?: number;
}) =>
  requestClient.get<TradeOverviewResponse>('/trade-orders/overview', {
    params,
  });

export const getTradeFunding = (params?: {
  broker?: BrokerFilter;
  endAt?: string;
  startAt?: string;
  usdToHkd?: number;
}) =>
  requestClient.get<FundingResponse>('/trade-orders/funding', {
    params,
  });

export const getTradeInterest = (params?: {
  account?: AccountMode;
  broker?: BrokerFilter;
  endAt?: string;
  startAt?: string;
  usdToHkd?: number;
}) =>
  requestClient.get<InterestResponse>('/trade-orders/interest', {
    params,
  });

export const getTradeUnderlyings = (params?: {
  account?: AccountMode;
  broker?: BrokerFilter;
  endAt?: string;
  market?: MarketFilter;
  search?: string;
  startAt?: string;
}) =>
  requestClient.get<UnderlyingsResponse>('/trade-orders/underlyings', {
    params,
  });

export const getUnderlyingDetail = (params: {
  account?: AccountMode;
  broker?: BrokerFilter;
  endAt?: string;
  startAt?: string;
  underlyingSymbol: string;
}) =>
  requestClient.get<UnderlyingDetailResponse>(
    '/trade-orders/underlying-detail',
    {
      params,
    },
  );

export const getTradeOrders = (params: {
  account?: AccountMode;
  broker?: BrokerFilter;
  endAt?: string;
  instrumentType?: string;
  market?: MarketFilter;
  page?: number;
  pageSize?: number;
  search?: string;
  side?: string;
  startAt?: string;
  symbol?: string;
  underlyingSymbol?: string;
}) =>
  requestClient.get<{
    items: TradeOrderItem[];
    page: number;
    pageSize: number;
    total: number;
  }>('/trade-orders/list', {
    params,
  });

export const syncHistory = (params: {
  account?: 'ALL' | 'MAIN' | 'SUB';
  broker?: BrokerType;
  endAt?: string;
  market: 'ALL' | 'HK' | 'US';
  mode?: 'full' | 'incremental';
  startAt?: string;
}) =>
  requestClient.get('/sync/history', {
    params,
    timeout: 10 * 60 * 1000,
  });

export const syncCashEvents = () =>
  requestClient.get('/sync/cash-events', {
    timeout: 5 * 60 * 1000,
  });

export const reconcilePositions = (params?: {
  account?: 'MAIN' | 'SUB';
  broker?: BrokerType;
}) =>
  requestClient.get<ReconcileResponse>('/sync/reconcile', {
    params,
  });
