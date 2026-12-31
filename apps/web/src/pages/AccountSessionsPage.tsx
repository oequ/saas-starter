import { StatusLabel } from '../components/patterns/status-label';
import { useCallback, useState } from 'react';
import { type AccountActivity, type AccountSecurityPort, type AuthSessionDevice, portOk } from '@gorecore/ports';
import { ChevronDown, History, LogIn, Monitor, RefreshCw, Smartphone, Tablet } from 'lucide-react';
import { toast } from 'sonner';

import { OPERATIONAL_LIST_PAGE_CLASS, PageHeader } from '../components/patterns/page-header';
import { OperationalToolbar } from '../components/patterns/operational-toolbar';
import { Button } from '../components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '../components/ui/dialog';
import { Skeleton } from '../components/ui/skeleton';
import { Table, TableBody, TableCell, TableRow } from '../components/ui/table';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import { ACCOUNT_DIALOG_CONTENT_CLASS } from '../lib/settings-layout';
import { useAccountData } from '../lib/use-account-data';
import { cn } from '../lib/utils';
import { usePorts } from '../PortsContext';

const t = copy.account;

function LocalTime({ value }: { value: string }) {
  const date = new Date(value);
  return (
    <time className="text-muted-foreground text-xs tabular-nums" dateTime={value}>
      {date.toLocaleString('ru-RU', {
        day: 'numeric', month: 'short',
        year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
        hour: '2-digit', minute: '2-digit',
      })}
    </time>
  );
}

function Device({ session, children }: { session: AuthSessionDevice; children?: React.ReactNode }) {
  const Icon = /iPhone|Android/i.test(session.deviceLabel) ? Smartphone
    : /iPad/i.test(session.deviceLabel) ? Tablet : Monitor;
  const title = [session.browser, session.deviceLabel].filter(Boolean).join(' · ');
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className="py-3 ps-4 pe-1">
        <div className="flex items-center gap-3">
          <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium wrap-anywhere">{title || t.sessionsUnknown}</p>
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs">
              {session.current ? (
                <StatusLabel tone="complete">{t.sessionsCurrent}</StatusLabel>
              ) : (
                <span className="sm:hidden"><LocalTime value={session.lastActiveAt} /></span>
              )}
              {session.location && (
                <span className="hidden sm:inline">
                  {session.current && <span aria-hidden>· </span>}{session.location}
                </span>
              )}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className={cn('text-end', session.current ? 'pe-2 ps-0' : 'hidden px-4 sm:table-cell')}>
        {children ?? <><span className="sr-only">{t.sessionsTime} </span><LocalTime value={session.lastActiveAt} /></>}
      </TableCell>
    </TableRow>
  );
}

function LoginHistory({ security }: { security: AccountSecurityPort }) {
  const load = useCallback(() => security.loginHistory(), [security]);
  const { data: history = [], error, loading, retry, needsSignIn } = useAccountData(load);
  const [all, setAll] = useState(false);
  return (
    <section aria-labelledby="history-heading" className="space-y-3">
      <div>
        <h2 id="history-heading" className="text-base font-semibold tracking-tight">{t.historyTitle}</h2>
        {!error && !loading && (
          <p className="text-muted-foreground mt-1 text-sm">{history.length ? t.historyLead : t.historyEmpty}</p>
        )}
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          {error}
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void retry()}>
            {needsSignIn ? t.signIn : t.retry}
          </Button>
        </div>
      ) : loading ? (
        <div role="status">
          <span className="sr-only">{t.historyLoading}</span>
          <Skeleton className="h-32" />
        </div>
      ) : history.length > 0 && (
        <div className="border-border overflow-hidden rounded-lg border">
          <Table aria-label={t.historyTitle}>
            <TableBody>
              {history.slice(0, all ? history.length : 3).map((event, index) => (
                <TableRow key={event.at + index} className="hover:bg-transparent">
                  <TableCell className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <LogIn aria-hidden className="text-muted-foreground size-4 shrink-0" />
                      <div>
                        {t.methods[event.method]}
                        <div className="sm:hidden"><LocalTime value={event.at} /></div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden px-4 text-end sm:table-cell"><LocalTime value={event.at} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {history.length > 3 && (
            <div className="border-border border-t p-1">
              <Button variant="ghost" size="sm" className="text-muted-foreground w-full" aria-expanded={all}
                onClick={() => setAll(!all)}>
                {all ? t.historyCollapse : t.historyExpand}
                <ChevronDown aria-hidden className={cn('transition-transform motion-reduce:transition-none', all && 'rotate-180')} />
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function AccountSessionsPage() {
  const { auth } = usePorts();
  const load = useCallback(async () => {
    if (auth.accountSecurity) return auth.accountSecurity.activity();
    const result = await auth.listActiveSessions();
    return result.ok ? portOk<AccountActivity>({ sessions: result.data, enforced: false }) : result;
  }, [auth]);
  const { data, error, loading, reload, retry, needsSignIn } = useAccountData(load);
  const [refresh, setRefresh] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = data?.sessions.find(s => s.current);
  const others = data?.sessions.filter(s => !s.current) ?? [];

  async function endSessions(othersOnly: boolean) {
    setBusy(true);
    try {
      const result = othersOnly ? await auth.revokeAllOtherSessions() : await auth.signOut('local');
      if (!result.ok) toast.error(othersOnly ? formatPortError(result.error) : t.localSignOutError);
    } catch {
      toast.error(othersOnly ? t.sessionsFailed : t.localSignOutError);
    } finally {
      setConfirm(false);
      if (othersOnly) await reload();
      setBusy(false);
    }
  }

  return (
    <div className={OPERATIONAL_LIST_PAGE_CLASS}>
      <PageHeader compact title={t.sessionsTitle} description={t.sessionsLead} actions={!needsSignIn &&
        <Button size="icon-sm" variant="ghost" aria-label={t.refresh} title={t.refresh}
          onClick={() => { void reload(); setRefresh(n => n + 1); }} disabled={loading || busy}>
          <RefreshCw aria-hidden className={cn('text-muted-foreground', loading && 'motion-safe:animate-spin')} />
        </Button>
      } />
      {!data && loading && !error ? (
        <div role="status" className="space-y-3">
          <span className="sr-only">{t.sessionsLoading}</span>
          <Skeleton className="h-16" />
          <Skeleton className="h-36" />
        </div>
      ) : error || !current ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <History aria-hidden className="text-muted-foreground size-4" />
          {error || t.accountUnavailable}
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void retry()}>
            {needsSignIn ? t.signIn : t.retry}
          </Button>
        </div>
      ) : (
        <>
          <div className="border-border rounded-lg border">
            <Table aria-label={t.sessionsCurrent}>
              <TableBody>
                <Device session={current}>
                  <Button size="sm" variant="ghost" disabled={busy || loading}
                    onClick={() => void endSessions(false)}>{t.signOutHere}</Button>
                </Device>
              </TableBody>
            </Table>
          </div>
          <section aria-labelledby="others-heading" className="space-y-2">
            {others.length ? (
              <div className="border-border divide-border divide-y overflow-hidden rounded-lg border">
                <div className="py-1.5 ps-4 pe-2">
                  <OperationalToolbar compact filters={
                    <h2 id="others-heading" className="text-sm font-medium">
                      {t.otherSessions} <span className="text-muted-foreground ms-1 tabular-nums">{others.length}</span>
                    </h2>
                  } actions={
                    <Dialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open); }}>
                      <DialogTrigger asChild>
                        <Button variant="ghost" size="sm" disabled={busy || loading}>{t.signOutOthers}</Button>
                      </DialogTrigger>
                      <DialogContent className={ACCOUNT_DIALOG_CONTENT_CLASS}>
                        <DialogHeader className="text-left">
                          <DialogTitle className="pe-5 leading-snug">{t.sessionsRevokeTitle}</DialogTitle>
                          <DialogDescription>{t.sessionsRevokeDescription}</DialogDescription>
                        </DialogHeader>
                        <DialogFooter className="gap-2 sm:space-x-0">
                          <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>{t.cancel}</Button>
                          <Button disabled={busy} onClick={() => void endSessions(true)}>
                            {busy ? t.sessionsRevoking : t.sessionsRevokeSubmit}
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                  } />
                </div>
                <Table aria-label={t.otherSessions}>
                  <TableBody>{others.map(s => <Device key={s.id} session={s} />)}</TableBody>
                </Table>
              </div>
            ) : <p id="others-heading" className="text-muted-foreground text-sm" role="status">{t.sessionsNone}</p>}
          </section>
          {auth.accountSecurity && <LoginHistory key={refresh} security={auth.accountSecurity} />}
        </>
      )}
    </div>
  );
}
