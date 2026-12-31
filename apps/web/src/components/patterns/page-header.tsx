import type { ReactNode } from 'react';

import { cn } from '../../lib/utils';

/** Page stack for Resource (Members, API Keys, Sessions). */
export const OPERATIONAL_LIST_PAGE_CLASS = 'flex flex-col gap-6';

/** Page stack for Settings (General, Profile, Usage, Security). */
export const SETTINGS_PAGE_CLASS = 'space-y-8';

/**
 * Page title region. Role: title, optional description, optional trailing actions.
 * Do not place a Button next to a raw `h1`.
 */
export function PageHeader({
  title,
  description,
  actions,
  compact = false,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  compact?: boolean;
}) {
  const heading = (
    <div className={cn(description && 'flex min-w-0 flex-col gap-2')}>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {description ? (
        <p className="text-muted-foreground text-sm">{description}</p>
      ) : null}
    </div>
  );

  if (!actions) {
    return heading;
  }

  return (
    <div className={cn('flex gap-2', compact ? 'items-start justify-between' : 'flex-col sm:flex-row sm:items-start sm:justify-between')}>
      {heading}
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  );
}
