import { ExternalLink, TriangleAlert } from 'lucide-react';

import { copy } from '../copy';
import { resolvePortsMode } from '../ports/ports-mode';

export function DemoModeBanner() {
  if (resolvePortsMode() !== 'mock') {
    return null;
  }

  return (
    <div
      role="alert"
      className="border-destructive/30 bg-destructive/10 shrink-0 border-b"
    >
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:px-6">
        <div className="flex min-w-0 items-start gap-2 text-sm">
          <TriangleAlert
            aria-hidden="true"
            className="text-destructive mt-0.5 size-4 shrink-0"
          />
          <p>
            <span className="font-semibold">{copy.demoMode.title}</span>{' '}
            {copy.demoMode.description}
          </p>
        </div>
        <a
          className="text-foreground ms-6 inline-flex shrink-0 items-center gap-1 text-sm font-medium underline underline-offset-4 sm:ms-auto"
          href={copy.demoMode.documentationUrl}
          target="_blank"
          rel="noreferrer"
        >
          {copy.demoMode.documentationLink}
          <ExternalLink aria-hidden="true" className="size-3.5" />
        </a>
      </div>
    </div>
  );
}
