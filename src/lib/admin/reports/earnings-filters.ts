import type { EarningsFilters } from './earnings';

function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseEarningsFilters(url: URL, now = new Date()): EarningsFilters {
  const today = now.toISOString().slice(0, 10);
  const defaultStart = new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const startValue = url.searchParams.get('start');
  const endValue = url.searchParams.get('end');
  const start = validDate(startValue) ? startValue : defaultStart;
  const end = validDate(endValue) ? endValue : today;
  return {
    start: start <= end ? start : end,
    end: start <= end ? end : start,
    currency: url.searchParams.get('currency') || 'all',
    status: url.searchParams.get('status') || 'all',
  };
}

export function earningsFiltersQuery(filters: EarningsFilters) {
  const params = new URLSearchParams(filters);
  return params.toString();
}
