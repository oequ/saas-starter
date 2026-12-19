import { copy } from '../copy';

export function LoadingScreen({
  label = copy.common.loading,
}: {
  label?: string;
}) {
  return (
    <div className="bg-background flex h-full min-h-0 items-center justify-center">
      <p className="text-muted-foreground text-sm">{label}</p>
    </div>
  );
}
