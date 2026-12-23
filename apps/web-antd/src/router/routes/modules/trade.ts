import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    meta: {
      icon: 'mdi:swap-horizontal',
      keepAlive: true,
      order: -2,
      title: '交易复盘',
    },
    name: 'Demos',
    path: '/demos',
    children: [
      {
        meta: {
          affixTab: true,
          title: '盈亏总览与复盘',
        },
        path: 'orders',
        name: 'TradeOrders',
        component: () => import('#/views/dashboard/trade/index.vue'),
      },
      {
        meta: {
          icon: 'mdi:shield-key-outline',
          title: '券商授权配置',
        },
        path: 'broker-auth',
        name: 'BrokerAuth',
        component: () => import('#/views/dashboard/broker-auth/index.vue'),
      },
    ],
  },
];

export default routes;
