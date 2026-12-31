import type { ReactNode } from 'react';

const dots = {
  neutral: 'bg-status-neutral',
  pending: 'bg-status-pending',
  complete: 'bg-status-complete',
  blocked: 'bg-status-blocked',
};

export type StatusTone = keyof typeof dots;

// Keep the dot centred on the first line when the label wraps.
export function StatusLabel({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className="text-foreground inline-flex max-w-full items-start gap-1.5 align-top">
      <span className="flex h-[1lh] shrink-0 items-center" aria-hidden>
        <span className={`size-[0.5em] rounded-full ${dots[tone]}`} />
      </span>
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  );
}
