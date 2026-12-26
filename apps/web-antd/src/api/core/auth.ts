import type { AxiosResponse } from '@vben/request';

import { useAccessStore } from '@vben/stores';

import { baseRequestClient, requestClient } from '#/api/request';

export namespace AuthApi {
  /** 登录接口参数 */
  export interface LoginParams {
    password?: string;
    username?: string;
  }

  /** 登录接口返回值 */
  export interface LoginResult {
    accessToken: string;
  }

  export interface RefreshTokenResult {
    code: number;
    data: string;
  }
}

/**
 * 登录
 */
export async function loginApi(data: AuthApi.LoginParams) {
  return requestClient.post<AuthApi.LoginResult>('/auth/login', data);
}

/**
 * 刷新accessToken
 */
export async function refreshTokenApi() {
  const token = useAccessStore().accessToken;
  if (!token) throw new Error('缺少登录凭证，请重新登录');

  // baseRequestClient 不经过自动刷新拦截器，返回原始 Axios 响应。
  const { data } = await baseRequestClient.post<
    AxiosResponse<AuthApi.RefreshTokenResult>
  >('/auth/refresh', undefined, {
    headers: { Authorization: `Bearer ${token}` },
    withCredentials: true,
  });
  if (data?.code !== 0 || typeof data.data !== 'string' || !data.data.trim()) {
    throw new Error('登录凭证刷新失败，请重新登录');
  }
  return data.data;
}

/**
 * 退出登录
 */
export async function logoutApi() {
  return baseRequestClient.post('/auth/logout', undefined, {
    withCredentials: true,
  });
}

/**
 * 获取用户权限码
 */
export async function getAccessCodesApi() {
  return requestClient.get<string[]>('/auth/codes');
}
