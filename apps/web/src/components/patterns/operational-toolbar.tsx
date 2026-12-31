import type { ReactNode } from 'react';
import { Search } from 'lucide-react';

/**
 * List toolbar. Slots only: search (left), filters (beside search), actions (right).
 * Does not own data, loading, empty, pagination, counts, tabs, or bulk actions.
 */
export function OperationalToolbar({
  search,
  filters,
  actions,
  compact = false,
}: {
  search?: ReactNode;
  filters?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={compact ? 'flex flex-wrap items-center justify-between gap-1' : 'flex flex-col gap-3 sm:flex-row sm:items-center'}>
      {search ? (
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          {search}
        </div>
      ) : null}
      {filters}
      {actions ? (
        <div className="flex shrink-0 items-center gap-2 sm:ms-auto">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
