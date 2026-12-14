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
    ],
  },
];

export default routes;
