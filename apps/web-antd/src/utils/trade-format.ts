import dayjs from 'dayjs';

/** 时间格式化 */
export function formatTime(val?: Date | string) {
  if (!val) return '';
  return dayjs(val).format('YYYY-MM-DD HH:mm:ss');
}

/** 买卖方向 */
export function formatSide(side?: string) {
  if (side === 'BUY') return '买入';
  if (side === 'SELL') return '卖出';
  return side ?? '';
}
