import { requestClient } from '#/api/request';

export type SupportedConfigBroker =
  | 'HSTONG'
  | 'IBKR'
  | 'LONGPORT'
  | 'TIGER'
  | 'USMART';

export type BrokerAuthMode = 'EXCEL_IMPORT' | 'FLEX_QUERY' | 'OPENAPI';

export interface BrokerFieldItem {
  hasValue: boolean;
  hint?: string;
  key: string;
  label: string;
  maskedValue: string;
  multiline?: boolean;
  placeholder?: string;
  plainValue?: string;
  required?: boolean;
  secret: boolean;
}

export interface BrokerConfigItem {
  authMode: BrokerAuthMode;
  broker: SupportedConfigBroker;
  configured: boolean;
  docsNote: string;
  enabled: boolean;
  fields: BrokerFieldItem[];
  integrationStatus: 'ARCHIVE' | 'LIVE' | 'READY';
  lastTestedAt: null | string;
  lastTestMessage: string;
  lastTestOk: boolean | null;
  name: string;
  requiredMissing: string[];
  source: 'DB' | 'ENV' | 'NONE';
  storedInDb: boolean;
  subtitle: string;
  subTokenExpiresAt: null | string;
  supportedAuthModes: Array<{ label: string; value: BrokerAuthMode }>;
  tokenExpiresAt: null | string;
  updatedAt: null | string;
}

export interface BrokerTestResult {
  broker: SupportedConfigBroker;
  message: string;
  ok: boolean;
  testedAt: string;
}

export const listBrokerConfigs = () =>
  requestClient.get<BrokerConfigItem[]>('/broker-configs');

export const saveBrokerConfig = (
  broker: SupportedConfigBroker,
  payload: {
    authMode?: BrokerAuthMode;
    enabled?: boolean;
    values?: Record<string, string>;
  },
) => requestClient.put<BrokerConfigItem>(`/broker-configs/${broker}`, payload);

export const importBrokerConfigFromEnv = (broker: SupportedConfigBroker) =>
  requestClient.post<BrokerConfigItem>(`/broker-configs/${broker}/import-env`);

export const deleteBrokerConfig = (broker: SupportedConfigBroker) =>
  requestClient.delete<{ broker: string; deleted: boolean }>(
    `/broker-configs/${broker}`,
  );

export const testBrokerConfig = (broker: SupportedConfigBroker) =>
  requestClient.post<BrokerTestResult>(`/broker-configs/${broker}/test`, {});
