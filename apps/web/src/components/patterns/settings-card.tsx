import type { FormEventHandler, ReactNode } from 'react';

import { Card, CardContent, CardFooter } from '../ui/card';
import { cn } from '../../lib/utils';
import { SETTINGS_CARD_FOOTER_CLASS } from '../../lib/settings-layout';

export function SettingsCard({
  title,
  titleId,
  lead,
  children,
  footer,
  action,
  stackActions = false,
  onSubmit,
}: {
  title: string;
  titleId?: string;
  lead: string;
  children: ReactNode;
  footer: ReactNode;
  action?: ReactNode;
  stackActions?: boolean;
  onSubmit?: FormEventHandler<HTMLFormElement>;
}) {
  const body = (
    <>
      <CardContent className="p-6">
        <h2
          id={titleId}
          className="text-xl leading-8 font-semibold tracking-tight"
        >
          {title}
        </h2>
        <p className="text-muted-foreground my-3 text-sm leading-6">{lead}</p>
        {children}
      </CardContent>
      <CardFooter
        className={cn(SETTINGS_CARD_FOOTER_CLASS, action && 'justify-between',
          stackActions && 'flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-4')}
      >
        <div className="min-w-0 flex-1">{footer}</div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </CardFooter>
    </>
  );

  return (
    <Card variant="outline" className="gap-0 overflow-hidden py-0">
      {onSubmit ? <form onSubmit={onSubmit}>{body}</form> : body}
    </Card>
  );
}

export function SettingsCardStatus({
  error,
  saved,
  savedText,
  hint,
}: {
  error: string | null;
  saved: boolean;
  savedText: string;
  hint: string;
}) {
  if (error) {
    return <p className="text-destructive">{error}</p>;
  }
  if (saved) {
    return <p role="status">{savedText}</p>;
  }
  return <p className="text-muted-foreground">{hint}</p>;
}
