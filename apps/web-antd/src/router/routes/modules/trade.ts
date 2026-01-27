import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    meta: {
      icon: 'mdi:swap-horizontal',
      keepAlive: true,
      order: 1000,
      title: '交易记录',
    },
    name: 'Demos',
    path: '/demos',
    children: [
      {
        meta: {
          title: '订单列表',
        },
        path: 'orders',
        name: 'TradeOrders',
        component: () => import('#/views/dashboard/trade/index.vue'),
      },
    ],
  },
];

export default routes;
