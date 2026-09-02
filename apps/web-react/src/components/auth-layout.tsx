import type { ReactNode } from 'react';

type Props = {
  title: string;
  lead?: string;
  children: ReactNode;
  footer?: ReactNode;
};

export function AuthLayout({ title, lead, children, footer }: Props) {
  return (
    <main className="bg-muted/30 flex min-h-svh flex-col items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-sm flex-col">
        <h1 className="mb-2 text-center text-xl font-semibold tracking-tight">
          {title}
        </h1>
        {lead ? (
          <p className="text-muted-foreground mb-8 text-center text-sm leading-6">
            {lead}
          </p>
        ) : (
          <div className="mb-8" />
        )}
        {children}
        {footer ? <div className="mt-6 space-y-4 text-center">{footer}</div> : null}
      </div>
    </main>
  );
}

export const AUTH_INPUT_CLASS =
  'border-input bg-background h-9 shadow-none';
