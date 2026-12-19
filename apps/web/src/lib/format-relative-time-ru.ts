const relativeTime = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });

function formatDiff(iso: string): string | null {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) {
    return null;
  }
  const diffMs = then - Date.now();
  const absSec = Math.abs(diffMs) / 1000;
  if (absSec < 60) {
    return relativeTime.format(Math.round(diffMs / 1000), 'second');
  }
  if (absSec < 3600) {
    return relativeTime.format(Math.round(diffMs / 60_000), 'minute');
  }
  if (absSec < 86_400) {
    return relativeTime.format(Math.round(diffMs / 3_600_000), 'hour');
  }
  if (absSec < 2_592_000) {
    return relativeTime.format(Math.round(diffMs / 86_400_000), 'day');
  }
  return relativeTime.format(Math.round(diffMs / 2_592_000_000), 'month');
}

export function formatLastUsedRu(
  iso: string | null,
  noneLabel: string,
): string {
  if (!iso) {
    return noneLabel;
  }
  return formatDiff(iso) ?? noneLabel;
}

export function formatCreatedAtRu(iso: string, justNowLabel: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) {
    return justNowLabel;
  }
  if (Math.abs(then - Date.now()) / 1000 < 60) {
    return justNowLabel;
  }
  return formatDiff(iso) ?? justNowLabel;
}
