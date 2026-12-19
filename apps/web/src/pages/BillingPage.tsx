import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Invoice, PaymentMethod } from '@gorecore/ports';
import { toast } from 'sonner';

import { PageHeader } from '../components/patterns/page-header';
import { openPaywall } from '../components/shell-layout';
import { Badge } from '../components/ui/badge';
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
import { useBillingSummary, useOrganizations } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';
import { resolvePortsMode } from '../ports/create-web-ports';

function formatRubFromMinor(amountMinor: number): string {
  return `${(amountMinor / 100).toLocaleString('ru-RU')} ₽`;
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

export function BillingPage() {
  const { billing } = usePorts();
  const { active } = useOrganizations();
  const summary = useBillingSummary(active?.id);
  const [invoices, setInvoices] = useState<readonly Invoice[]>([]);
  const [methods, setMethods] = useState<readonly PaymentMethod[]>([]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [params] = useSearchParams();
  const mockBilling = isMockBillingUi();

  useEffect(() => {
    if (!active) {
      return;
    }
    if (params.get('yookassa') === 'return') {
      toast.message(copy.billing.yookassaReturn);
      void billing.confirmCheckout(active.id).then((result) => {
        if (result.ok) {
          toast.success(copy.billing.checkoutSuccess);
        } else {
          toast.error(formatPortError(result.error));
        }
      });
    }
    void billing.listInvoices(active.id).then((result) => {
      if (result.ok) {
        setInvoices(result.data.items);
      }
    });
    if (mockBilling) {
      void billing.listPaymentMethods(active.id).then((result) => {
        if (result.ok) {
          setMethods(result.data);
        }
      });
    } else {
      setMethods([]);
    }
  }, [active, billing, params, mockBilling]);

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
          {summary ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-lg font-semibold tracking-tight">
                  {copy.billing.planDisplay.replace('{{plan}}', summary.planName)}
                </p>
                <p className="text-muted-foreground mt-1 text-sm">
                  {formatSubscriptionStatus(summary.status)}
                  {summary.currentPeriodEnd
                    ? ` · ${new Date(summary.currentPeriodEnd).toLocaleDateString('ru-RU')}`
                    : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={openPaywall}>
                  {copy.billing.changePlan}
                </Button>
                {summary.planId && summary.planId !== 'free' && mockBilling ? (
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
        <CardContent className="p-6">
          <h2 className="text-xl font-semibold tracking-tight">{copy.billing.invoicesTitle}</h2>
          <p className="text-muted-foreground my-3 text-sm">{copy.billing.invoicesLead}</p>
          {invoices.length === 0 ? (
            <p className="text-muted-foreground text-sm">{copy.billing.invoicesEmpty}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{copy.billing.colDate}</TableHead>
                  <TableHead>{copy.billing.colNumber}</TableHead>
                  <TableHead>{copy.billing.colAmount}</TableHead>
                  <TableHead>{copy.billing.colStatus}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell>
                      {new Date(inv.created).toLocaleDateString('ru-RU')}
                    </TableCell>
                    <TableCell>{inv.number}</TableCell>
                    <TableCell>{formatRubFromMinor(inv.amountPaid || inv.amountDue)}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">
                        {formatInvoiceStatus(inv.status)}
                      </Badge>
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
              onClick={async () => {
                if (!active) {
                  return;
                }
                const result = await billing.cancelSubscription(active.id, reason);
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
