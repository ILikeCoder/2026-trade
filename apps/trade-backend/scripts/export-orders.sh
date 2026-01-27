#!/bin/bash
# 导出所有订单
echo "导出所有订单..."
cd "$(dirname "$0")/.."
npx ts-node scripts/export-orders.ts

# 或者导出特定股票
# npx ts-node scripts/export-orders.ts AAPL
