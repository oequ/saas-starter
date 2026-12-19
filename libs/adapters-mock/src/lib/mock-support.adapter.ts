import {
  type SupportPort,
  type SupportTicketInput,
  type SupportTicketResult,
  portOk,
  type PortResult,
} from '@gorecore/ports';

import { mockErr } from './mock-port-error';

const MOCK_LATENCY_MS = 400;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomTicketId(): string {
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `GC-${suffix}`;
}

/** Plain SupportPort mock. */
export class MockSupportAdapter implements SupportPort {
  async submitTicket(
    input: SupportTicketInput,
  ): Promise<PortResult<SupportTicketResult>> {
    await delay(MOCK_LATENCY_MS);

    const subject = input.subject.trim();
    const message = input.message.trim();

    if (subject.length < 1) {
      return mockErr('VALIDATION', 'supportSubjectRequired');
    }

    if (message.length < 20) {
      return mockErr('VALIDATION', 'supportMessageMinLength');
    }

    return portOk({ ticketId: randomTicketId() });
  }
}

/** Single shared MockSupportAdapter instance for SUPPORT_PORT + concrete class token. */
