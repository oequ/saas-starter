import { type MetricsDashboard, type MetricsFilters, type MetricsPort, type OrganizationId, portOk, type PortResult } from '@gorecore/ports';

import { buildMockMetricsDashboard } from './data/mock-metrics-data';
import { MockEmailsAdapter } from './mock-emails.adapter';

const MOCK_LATENCY_MS = 200;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MockMetricsAdapter implements MetricsPort {
  constructor(private readonly emailsAdapter: MockEmailsAdapter) {}

  async getMetrics(
    organizationId: OrganizationId,
    filters: MetricsFilters,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<MetricsDashboard>> {
    await delay(MOCK_LATENCY_MS);
    if (abortSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    return portOk(
      buildMockMetricsDashboard(
        organizationId,
        filters,
        this.emailsAdapter.outboundSnapshot(organizationId),
      ),
    );
  }
}
