import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { BillingSummary, Invoice, Organization, PaymentMethod } from '@gorecore/ports';
import { toast } from 'sonner';

import { PageHeader } from '../components/patterns/page-header';
import { openPaywall } from '../components/shell-layout';
import { StatusLabel, type StatusTone } from '../components/patterns/status-label';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Label } from '../components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import { Textarea } from '../components/ui/textarea';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import {
  formatInvoiceStatus,
  formatSubscriptionStatus,
} from '../lib/format-workspace-labels';
import { useAuthSession, useBillingSummary, useOrganizations } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';
import { resolvePortsMode } from '../ports/create-web-ports';

function formatRubFromMinor(amountMinor: number): string {
  return `${(amountMinor / 100).toLocaleString('ru-RU')} ₽`;
}

function Renewal({ summary }: { summary: BillingSummary }) {
  const { renewal, trialEnd, status, currentPeriodEnd } = summary;
  const trial = status === 'trialing';
  const date = trial ? trialEnd : currentPeriodEnd;
  const t = copy.billing;
  const format = (v: string) => new Date(v).toLocaleDateString('ru-RU');
  const end = date && Number.isFinite(Date.parse(date)) ? format(date) : null;
  const stopped = summary.cancelAtPeriodEnd || renewal?.state === 'off';
  const next = renewal?.state === 'scheduled' && renewal.currency === 'RUB'
    && Number.isSafeInteger(renewal.amountMinor) && renewal.amountMinor > 0
    && Number.isSafeInteger(renewal.regularMinor) && renewal.regularMinor >= renewal.amountMinor
    && Number.isFinite(Date.parse(renewal.dueAt)) ? renewal : null;
  return (
    <div className="text-muted-foreground mt-1 space-y-1 text-sm">
      <p>{formatSubscriptionStatus(status)}
        {end && (trial || status === 'active') && <> · {trial ? t.trialUntil : t.paidUntil} {end}</>}
      </p>
      {stopped ? (
        <p>{t.renewalOff}{trial && <>. {t.afterTrial}</>}</p>
      ) : next ? (
        <>
          <p className="text-foreground">{t.nextCharge} · {format(next.dueAt)} · {formatRubFromMinor(next.amountMinor)}</p>
          {next.amountMinor < next.regularMinor && <p>{t.discounted} {formatRubFromMinor(next.regularMinor)}</p>}
        </>
      ) : renewal ? <p>{t.renewalReview}</p> : null}
    </div>
  );
}

function isMockBillingUi(): boolean {
  if (resolvePortsMode() === 'mock') {
    return true;
  }
  return (
    String(import.meta.env.VITE_BILLING_PROVIDER ?? 'custom')
      .trim()
      .toLowerCase() === 'mock'
  );
}

function InvoiceState({ status }: Pick<Invoice, 'status'>) {
  const tones: Partial<Record<Invoice['status'], StatusTone>> = {
    paid: 'complete', open: 'pending', draft: 'pending', void: 'neutral',
  };
  return <StatusLabel tone={tones[status] ?? 'blocked'}>{formatInvoiceStatus(status)}</StatusLabel>;
}

export function BillingPage() {
  const { active } = useOrganizations();
  const session = useAuthSession();
  if (!active || !session) return <p role="status">{copy.billing.loading}</p>;
  return <WorkspaceBilling key={session.user.id + ':' + active.id} active={active} />;
}

function WorkspaceBilling({ active }: { active: Organization }) {
  const { billing } = usePorts();
  const summary = useBillingSummary(active.id);
  const [invoices, setInvoices] = useState<readonly Invoice[] | null>();
  const [cancelling, setCancelling] = useState(false);
  const [methods, setMethods] = useState<readonly PaymentMethod[]>([]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [params, setParams] = useSearchParams();
  const confirmation = useRef<ReturnType<typeof billing.confirmCheckout> | null>(null);
  const mockBilling = isMockBillingUi();

  useEffect(() => {
    let current = true;
    if (!mockBilling && params.get('yookassa') === 'return') {
      // The payment handler writes the invoice. Do not fetch a pre-payment list.
      if (!confirmation.current) {
        toast.message(copy.billing.yookassaReturn);
        confirmation.current = billing.confirmCheckout(active.id);
      }
      void confirmation.current.then((result) => {
        if (!current) return;
        if (result.ok) toast.success(copy.billing.checkoutSuccess);
        else toast.error(formatPortError(result.error));
        if (!result.ok && ['billingPending', 'billingUnconfirmed', 'billingRefreshFailed'].includes(result.error.reason ?? '')) {
          loadInvoices();
          return;
        }
        const next = new URLSearchParams(params);
        next.delete('yookassa');
        setParams(next, { replace: true });
      }).catch(() => {
        if (!current) return;
        toast.error(copy.billing.unconfirmed);
        loadInvoices();
      });
      return () => { current = false; };
    }
    confirmation.current = null;
    loadInvoices();
    function loadInvoices() {
      void billing.listInvoices(active.id).then((result) => {
        if (current) setInvoices(result.ok ? result.data.items : null);
      }).catch(() => { if (current) setInvoices(null); });
    }
    if (mockBilling) {
      void billing.listPaymentMethods(active.id).then((result) => {
        if (current && result.ok) {
          setMethods(result.data);
        }
      });
    } else {
      setMethods([]);
    }
    return () => { current = false; };
  }, [active.id, billing, params, setParams, mockBilling]);

  return (
    <div className="space-y-8">
      <PageHeader title={copy.billing.title} />

      <Card variant="outline" className="gap-0 overflow-hidden py-0">
        <CardContent className="p-6">
          <h2 className="text-xl font-semibold tracking-tight">
            {copy.billing.subscriptionTitle}
          </h2>
          <p className="text-muted-foreground my-3 text-sm leading-6">
            {copy.billing.subscriptionLead}
          </p>
          {summary && summary.organizationId === active.id ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-lg font-semibold tracking-tight">
                  {active.name} · {copy.billing.planDisplay.replace('{{plan}}', summary.planName)}
                </p>
                <Renewal summary={summary} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={openPaywall}>
                  {copy.billing.changePlan}
                </Button>
                {summary.planId && summary.planId !== 'free' && !summary.cancelAtPeriodEnd && mockBilling ? (
                  <Button type="button" variant="outline" onClick={() => setCancelOpen(true)}>
                    {copy.billing.cancelButton}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">{copy.billing.loading}</p>
          )}
        </CardContent>
      </Card>

      <Card variant="outline" className="gap-0 overflow-hidden py-0">
        <CardContent className="@container p-6">
          <h2 className="text-xl font-semibold tracking-tight">{copy.billing.invoicesTitle}</h2>
          <p className="text-muted-foreground my-3 text-sm">{copy.billing.invoicesLead}</p>
          {invoices === undefined ? (
            <p role="status" className="text-muted-foreground text-sm">{copy.billing.invoicesLoading}</p>
          ) : invoices === null ? (
            <p role="alert" className="text-sm">{copy.billing.invoicesError}</p>
          ) : invoices.length === 0 ? (
            <p className="text-muted-foreground text-sm">{copy.billing.invoicesEmpty}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="@max-md:hidden">{copy.billing.colDate}</TableHead>
                  <TableHead>{copy.billing.colNumber}</TableHead>
                  <TableHead className="@max-md:text-end">{copy.billing.colAmount}</TableHead>
                  <TableHead className="@max-md:hidden">{copy.billing.colStatus}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell className="@max-md:hidden">
                      {new Date(inv.created).toLocaleDateString('ru-RU')}
                    </TableCell>
                    <TableCell className="wrap-anywhere @max-md:py-3">
                      {inv.number}
                      <span className="text-muted-foreground mt-1 block text-xs tabular-nums @md:hidden">
                        <span className="sr-only">{copy.billing.colDate} </span>
                        {new Date(inv.created).toLocaleDateString('ru-RU')}
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums @max-md:w-px @max-md:text-end @max-md:whitespace-nowrap">
                      {formatRubFromMinor(inv.amountPaid || inv.amountDue)}
                      <span className="mt-1 block text-xs @md:hidden">
                        <span className="sr-only">{copy.billing.colStatus} </span>
                        <InvoiceState status={inv.status} />
                      </span>
                    </TableCell>
                    <TableCell className="@max-md:hidden">
                      <InvoiceState status={inv.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card variant="outline" className="gap-0 overflow-hidden py-0">
        <CardContent className="p-6">
          <h2 className="text-xl font-semibold tracking-tight">{copy.billing.paymentTitle}</h2>
          <p className="text-muted-foreground my-3 text-sm">
            {mockBilling ? copy.billing.paymentLead : copy.billing.paymentLeadYookassa}
          </p>
          {mockBilling ? (
            methods.length === 0 ? (
              <p className="text-muted-foreground text-sm">{copy.billing.paymentEmpty}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {methods.map((m) => (
                  <li key={m.id} className="flex items-center justify-between">
                    <span>
                      {m.brand} •••• {m.last4}
                      {m.isDefault ? ` · ${copy.common.default}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </CardContent>
      </Card>

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{copy.billing.cancelTitle}</DialogTitle>
            <DialogDescription>{copy.billing.cancelDescription}</DialogDescription>
          </DialogHeader>
          <div>
            <Label htmlFor="cancel-reason">{copy.billing.cancelComment}</Label>
            <Textarea
              id="cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="destructive"
              disabled={cancelling}
              onClick={async () => {
                if (cancelling || !mockBilling) return;
                setCancelling(true);
                const result = await billing.cancelSubscription(active.id, reason).catch(() => null);
                setCancelling(false);
                if (!result) {
                  toast.error(copy.billing.cancelError);
                  return;
                }
                if (!result.ok) {
                  toast.error(formatPortError(result.error));
                  return;
                }
                setCancelOpen(false);
                toast.success(copy.billing.cancelSuccess);
              }}
            >
              {copy.billing.cancelSubmit}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
