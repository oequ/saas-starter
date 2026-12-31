import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { copy } from '../copy';

const AUTH_PAGE_SHELL_CLASS =
  'bg-muted/30 flex h-full min-h-0 flex-col items-center overflow-y-auto px-4 py-12';
const AUTH_PAGE_CONTENT_CLASS = 'my-auto flex w-full max-w-sm shrink-0 flex-col';
const AUTH_PAGE_HEADING_CLASS =
  'mb-8 text-center text-xl font-semibold tracking-tight';

export function AuthLayout({
  title,
  lead,
  children,
  footer,
}: {
  title: string;
  lead?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className={AUTH_PAGE_SHELL_CLASS}>
      <div className={AUTH_PAGE_CONTENT_CLASS}>
        <h1 className={AUTH_PAGE_HEADING_CLASS}>{title}</h1>
        {lead ? (
          <p className="text-muted-foreground mt-[-1.5rem] mb-6 text-center text-sm leading-6 wrap-anywhere">
            {lead}
          </p>
        ) : null}
        {children}
        {footer ? <div className="mt-6 space-y-4 text-center">{footer}</div> : null}
      </div>
    </div>
  );
}

export function AuthLegalFooter() {
  return (
    <p className="text-muted-foreground text-xs leading-relaxed">
      {copy.auth.legalPrefix}{' '}
      <Link className="underline" to="/auth/terms">
        {copy.auth.terms}
      </Link>{' '}
      {copy.auth.legalAnd}{' '}
      <Link className="underline" to="/auth/privacy">
        {copy.auth.privacy}
      </Link>
      .
    </p>
  );
}

export const AUTH_CARD_CLASS = 'gap-0 overflow-hidden py-0';
