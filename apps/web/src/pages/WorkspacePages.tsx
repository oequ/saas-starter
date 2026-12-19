import { PageHeader, SETTINGS_PAGE_CLASS } from '../components/patterns/page-header';
import { SettingsCard } from '../components/patterns/settings-card';
import { copy } from '../copy';
import { formatUsageMeterName } from '../lib/format-workspace-labels';
import { useBillingSummary, useOrganizations } from '../lib/use-port-streams';

export function UsagePage() {
  const { active } = useOrganizations();
  const summary = useBillingSummary(active?.id);
  const meters = summary?.meters ?? [];

  return (
    <div className={SETTINGS_PAGE_CLASS}>
      <PageHeader title={copy.usage.title} />
      <SettingsCard
        title={copy.usage.metersTitle}
        lead={copy.usage.lead}
        footer={
          <p className="text-muted-foreground">{copy.usage.metersHint}</p>
        }
      >
        {meters.length === 0 ? (
          <p className="text-muted-foreground text-sm">{copy.usage.metersEmpty}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {meters.map((meter) => (
              <li
                key={meter.metricId}
                className="flex items-baseline justify-between gap-4"
              >
                <span>{formatUsageMeterName(meter.metricId, meter.name)}</span>
                <span className="tabular-nums">
                  {meter.limit != null
                    ? `${meter.consumed} / ${meter.limit}`
                    : meter.consumed}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>
    </div>
  );
}
