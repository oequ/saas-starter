export type InvoiceStatusDto =
  | 'draft'
  | 'open'
  | 'paid'
  | 'uncollectible'
  | 'void';

export interface InvoiceDto {
  id: string;
  number: string;
  amountDue: number;
  amountPaid: number;
  currency: string;
  status: InvoiceStatusDto;
  created: string;
  hostedInvoiceUrl: string;
  invoicePdf: string;
}

export interface InvoiceListPageDto {
  items: InvoiceDto[];
  nextCursor: string | null;
}

export function mapDbInvoiceRow(row: {
  id: string;
  number: string;
  amountDue: number;
  amountPaid: number;
  currency: string;
  status: string;
  created: string;
  hostedInvoiceUrl: string;
  invoicePdf: string;
}): InvoiceDto {
  const status = row.status as InvoiceStatusDto;
  const normalized: InvoiceStatusDto =
    status === 'draft' ||
    status === 'open' ||
    status === 'paid' ||
    status === 'uncollectible' ||
    status === 'void'
      ? status
      : 'open';

  return {
    id: row.id,
    number: row.number,
    amountDue: row.amountDue,
    amountPaid: row.amountPaid,
    currency: row.currency,
    status: normalized,
    created: row.created,
    hostedInvoiceUrl: row.hostedInvoiceUrl,
    invoicePdf: row.invoicePdf || row.hostedInvoiceUrl,
  };
}

export function parseInvoiceListRpc(data: unknown): InvoiceListPageDto {
  const payload = data as {
    items?: unknown;
    nextCursor?: string | null;
  };

  const items = Array.isArray(payload?.items)
    ? payload.items.map((item) => mapDbInvoiceRow(item as InvoiceDto))
    : [];

  return {
    items,
    nextCursor: payload?.nextCursor ?? null,
  };
}
