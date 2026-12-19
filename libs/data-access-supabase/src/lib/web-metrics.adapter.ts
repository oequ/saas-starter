import { buildMetricsDashboardFromEmails, type MetricsDashboard, type MetricsFilters, type MetricsPort, type OrganizationId, portOk, type PortResult } from '@gorecore/ports';

import { SupabaseEmailsAdapter } from './supabase-emails.adapter';

export class WebMetricsAdapter implements MetricsPort {
  constructor(private readonly emails: SupabaseEmailsAdapter) {}

  async getMetrics(
    organizationId: OrganizationId,
    filters: MetricsFilters,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<MetricsDashboard>> {
    const emailsResult = await this.emails.listOutbound(
      organizationId,
      { period: filters.period },
      abortSignal,
    );

    if (emailsResult.ok === false) {
      return emailsResult;
    }

    return portOk(
      buildMetricsDashboardFromEmails(
        organizationId,
        filters,
        emailsResult.data,
      ),
    );
  }
}
