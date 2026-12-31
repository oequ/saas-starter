import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, Expand, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  operationReasons,
  type OperationTrace,
  type OperationsAction,
  type OperationsCommand,
  type OperationsPort,
  type OperationsQuery,
  type OperationsReason,
  type OperationsResult,
  type OperationsRow,
} from '@gorecore/ports';
import { usePorts } from '../PortsContext';
import { useAuthSession } from '../lib/use-port-streams';
import { copy } from '../copy';
import { OperationalToolbar } from '../components/patterns/operational-toolbar';
import { OPERATIONAL_LIST_PAGE_CLASS, PageHeader } from '../components/patterns/page-header';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { StatusLabel, type StatusTone } from '../components/patterns/status-label';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Empty, EmptyHeader, EmptyTitle } from '../components/ui/empty';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';

const t = copy.operations;
const sections = ['review', 'all', 'user', 'organization', 'subscription', 'payment'] as const;
type Section = (typeof sections)[number];
const date = (value: string) =>
  new Date(value).toLocaleString('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: 'UTC',
  }) + ' UTC';
const key = (item: OperationsRow) => [item.kind, item.org, item.id].join('/');
const lookup = (labels: Record<string, string>, value: string) =>
  Object.hasOwn(labels, value) ? labels[value] : value;
const label = (item: OperationsRow) =>
  item.kind === 'review' ? lookup(t.labels, item.label) : item.label;

function useRead(port: OperationsPort, query: OperationsQuery, tick: number, enabled = true) {
  const request = JSON.stringify(query);
  const scope = tick + '|' + request;
  const [response, set] = useState<{ scope: string; data?: OperationsResult; error?: string }>();
  useEffect(() => {
    if (!enabled) {
      set(undefined);
      return;
    }
    let current = true;
    // Do not start a read for an already superseded selection.
    queueMicrotask(async () => {
      if (!current) return;
      const q: OperationsQuery = JSON.parse(request);
      try {
        const data = import.meta.env.VITE_OPERATION_TRACES_ENABLED === 'true' && port.inspect
          && q.org && q.id && (q.kind === 'payment' || q.kind === 'review')
          ? await port.inspect(q.org, q.kind, q.id)
          : await port.read(q);
        if (current) set({ scope, data });
      } catch (error) {
        const denied = error instanceof Error && error.message === 'forbidden';
        if (current) set({ scope, error: denied ? t.denied : t.failed });
      }
    });
    return () => {
      current = false;
    };
  }, [port, request, scope, enabled]);
  return response?.scope === scope ? response : undefined;
}

function tone(status: string): StatusTone {
  if (['applied', 'active', 'accepted', 'done', 'reconciled'].includes(status)) return 'complete';
  if (['restricted', 'past_due', 'unpaid', 'failed', 'dead'].includes(status)) return 'blocked';
  if (['pending_approval', 'pending_execution', 'open', 'unconfirmed', 'membership', 'unknown',
    'leased', 'ready', 'sending', 'retry'].includes(status)) return 'pending';
  return 'neutral';
}

function Trace({ data }: { data: OperationTrace }) {
  const view = t.trace;
  return (
    <section className="space-y-4 border-t pt-4" aria-label={view.title}>
      <h3 className="font-medium">{view.title}</h3>
      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-start gap-x-3 gap-y-2.5">
        {(['payment', 'coverage', 'invoice', 'mail'] as const).map(field => (
          <div className="contents" key={field}>
            <dt className="text-muted-foreground">{view.sources[field]}</dt>
            <dd><StatusLabel tone={tone(data[field])}>{view.state[data[field]]}</StatusLabel></dd>
          </div>
        ))}
      </dl>
      <div className="bg-muted/60 space-y-1 rounded-md px-3 py-2.5 leading-relaxed">
        <h4 className="text-muted-foreground text-xs font-medium">{t.nextStep}</h4>
        <p>{view.next[data.next]}</p>
      </div>
      {data.invoiceDue && Date.parse(data.invoiceDue) > Date.parse(data.asOf) &&
        <p className="text-muted-foreground text-xs">{view.invoiceDue} {date(data.invoiceDue)}</p>}
      {data.mailDue && Date.parse(data.mailDue) > Date.parse(data.asOf) &&
        <p className="text-muted-foreground text-xs">{view.mailDue} {date(data.mailDue)}</p>}
      <details className="group border-t pt-2">
        <summary className="focus-visible:ring-ring flex cursor-pointer list-none items-center gap-2 rounded-sm py-2 font-medium focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
          <ChevronDown className="text-muted-foreground size-4 -rotate-90 group-open:rotate-0 motion-safe:transition-transform" aria-hidden />
          {view.timeline} · {data.events.length}
        </summary>
        <ol className="pt-2">
          {data.events.map((event, index) => (
            <li key={index} className="border-border relative ms-2 space-y-0.5 border-s ps-5 pb-4 last:border-transparent">
              <span aria-hidden className="bg-muted-foreground/60 ring-background absolute top-1.5 -start-px size-2 -translate-x-1/2 rounded-full ring-4" />
              <p>{view.sources[event.source]} · {lookup(event.source === 'review' ? t.actions : view.state, event.action)}</p>
              <p className="text-muted-foreground text-xs tabular-nums">
                <time dateTime={event.at}>{date(event.at)}</time>
                {!!event.attempt && <> · {view.attempt} {event.attempt}</>}
              </p>
              {event.actor && <p className="text-muted-foreground text-xs break-all">{view.actor} · {event.actor}</p>}
            </li>
          ))}
        </ol>
        <p className="text-muted-foreground text-xs break-all">{view.request} · {data.request}</p>
      </details>
    </section>
  );
}

function Action({
  item,
  port,
  done,
}: {
  item: OperationsRow;
  port: OperationsPort;
  done: (notice: string) => void;
}) {
  const [draft, setDraft] = useState<OperationsCommand>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const start = (action: OperationsAction) => {
    if (item.kind !== 'user' && item.kind !== 'review') return;
    setDraft({
      kind: item.kind,
      id: item.id,
      org: item.org,
      revision: item.revision,
      action,
      reason: operationReasons[action][0],
      request: crypto.randomUUID(),
    });
  };
  const submit = async () => {
    if (!draft || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const summary = [draft.id, t.actions[draft.action], t.reasons[draft.reason]].join(' · ');
    try {
      const result = await port.command(draft);
      done(
        result.result === 'conflict'
          ? t.conflict + ' ' + summary
          : t.updated + ' · ' + result.event,
      );
    } catch {
      done(t.uncertain + ' ' + summary + ' · ' + draft.request);
    } finally {
      inFlight.current = false;
      setBusy(false);
      setDraft(undefined);
    }
  };
  const explanation =
    draft?.kind === 'review'
      ? t.review + (draft.action === 'follow_up' ? ' ' + t.follow : '')
      : draft?.action === 'approve'
        ? item.facts.last_action === 'request_restore'
          ? t.restore
          : t.suspend
        : draft?.action === 'reject'
          ? t.reject
          : t.request;
  if (!item.actions.length) return <p className="text-muted-foreground text-sm">{t.noActions}</p>;
  return (
    <div className="flex flex-col gap-2">
      <strong className="text-sm font-medium">{t.nextStep}</strong>
      <div className="flex flex-wrap gap-2">
        {item.actions.map((action) => (
          <Button
            key={action}
            data-action={action}
            size="sm"
            variant={
              action === 'approve' || action === 'request_suspend' ? 'destructive' : 'outline'
            }
            onClick={() => start(action)}
          >
            {t.actions[action]}
          </Button>
        ))}
      </div>
      {draft && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setDraft(undefined);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t.actions[draft.action]}</DialogTitle>
              <DialogDescription className="break-all">
                {item.organization} · {label(item)} · {item.id}
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm">{explanation}</p>
            <Select
              value={draft.reason}
              disabled={busy}
              onValueChange={(value) => setDraft({ ...draft, reason: value as OperationsReason })}
            >
              <SelectTrigger aria-label={t.why} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {operationReasons[draft.action].map((k) => (
                  <SelectItem key={k} value={k}>
                    {t.reasons[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <DialogFooter>
              <Button disabled={busy} variant="outline" onClick={() => setDraft(undefined)}>
                {t.cancel}
              </Button>
              <Button disabled={busy} onClick={submit}>
                {busy ? copy.common.saving : t.confirm}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function fact(item: OperationsRow, field: string) {
  const value = item.facts[field];
  if (typeof value === 'boolean') return value ? t.yes : t.no;
  if (field.endsWith('_at')) return date(String(value));
  if (field === 'amount_minor')
    return (
      (Number(value) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2 }) +
      ' ' +
      item.facts.currency
    );
  if (field === 'last_action') return lookup(t.actions, String(value));
  if (field === 'last_reason') return lookup(t.reasons, String(value));
  if (field === 'member_role') return lookup(t.status, String(value));
  if (field === 'reason' || field === 'allocation') return lookup(t.labels, String(value));
  return String(value);
}

function Details({
  port,
  target,
  tick,
  done,
}: {
  port: OperationsPort;
  target: OperationsQuery;
  tick: number;
  done: (message: string) => void;
}) {
  const [feature, setFeature] = useState('');
  const [code, setCode] = useState('');
  const result = useRead(port, { ...target, feature: code || undefined }, tick);
  const item = result?.data?.items[0];
  const access = result?.data?.personal_access;
  if (!item)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {result?.error ?? (result ? t.empty : t.loading)}
      </p>
    );
  const payment = item.kind === 'payment';
  const hasAmount = payment && item.facts.amount_minor != null && item.facts.currency;
  return (
    <div
      className="flex min-w-0 flex-col gap-4 text-sm"
      data-object={key(item)}
      data-revision={item.revision}
    >
      <div className="space-y-1">
        <p className="text-muted-foreground text-xs wrap-anywhere">
          {item.organization} · {t.sections[item.kind]}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 className="text-lg font-semibold wrap-anywhere tabular-nums">
            {payment ? t.trace.payment : label(item)}
            {hasAmount && <> · {fact(item, 'amount_minor')}</>}
          </h2>
          <StatusLabel tone={tone(item.status)}>{lookup(t.status, item.status)}</StatusLabel>
        </div>
        {payment && <time className="text-muted-foreground text-xs tabular-nums" dateTime={item.happened_at}>
          {date(item.happened_at)}
        </time>}
      </div>
      {payment && result?.data?.trace && <Trace data={result.data.trace} />}
      {payment && <h3 className="border-t pt-4 font-medium">{t.trace.facts}</h3>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2">
        {payment && <>
          <dt className="text-muted-foreground">{t.trace.reference}</dt>
          <dd className="text-end text-xs break-all">{label(item)}</dd>
        </>}
        <dt className="text-muted-foreground">{t.facts.id}</dt>
        <dd className="text-end text-xs break-all">{item.id}</dd>
        {!payment && <>
          <dt className="text-muted-foreground">{t.time}</dt>
          <dd className="text-end tabular-nums">{date(item.happened_at)}</dd>
        </>}
        {Object.entries(t.facts)
          .filter(([k]) => Object.hasOwn(item.facts, k) && !(hasAmount && k === 'amount_minor'))
          .map(([k, title]) => (
            <div className="contents" key={k}>
              <dt className="text-muted-foreground">{title}</dt>
              <dd className="text-end break-words tabular-nums">{fact(item, k)}</dd>
            </div>
          ))}
      </dl>
      {!payment && result?.data?.trace && <Trace data={result.data.trace} />}
      {item.kind === 'user' && (
        <>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setCode(feature);
            }}
          >
            <Input
              aria-label={t.feature}
              placeholder={t.feature}
              pattern="[a-z][a-z0-9_\-]{0,63}"
              value={feature}
              onChange={(e) => setFeature(e.target.value)}
              className="min-w-0 flex-1"
            />
            <Button size="sm" variant="outline" type="submit">
              {t.inspect}
            </Button>
          </form>
          {access && (
            <p role="status">
              {t.source} · {access.feature} · {access.source ?? t.noSource}
              {access.expires_at && ' · ' + t.until + ' ' + date(access.expires_at)}
            </p>
          )}
        </>
      )}
      {item.status === 'pending_execution' && <p>{t.pending}</p>}
      <Action item={item} port={port} done={done} />
      {!!result?.data?.history?.length && (
        <section className="space-y-2 border-t pt-4">
          <h3 className="font-medium">{t.history}</h3>
          {result.data.history.map((h) => (
            <div key={h.event}>
              <div>
                {lookup(t.actions, h.action)} · {lookup(t.reasons, h.reason)}
              </div>
              <div className="text-muted-foreground text-xs break-words">
                {date(h.at)} · {h.actor}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
function Desk({ port }: { port: OperationsPort }) {
  const { auth } = usePorts();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Section>('review');
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState('all');
  const [oldest, setOldest] = useState(false);
  const [offset, setOffset] = useState(0);
  const [selection, select] = useState('');
  const [notice, setNotice] = useState('');
  const [tick, refresh] = useState(0);
  const kind = params.get('kind') as Section;
  const org = params.get('org');
  const id = params.get('id');
  const direct =
    kind && kind !== 'all' && sections.includes(kind) && org && id ? { kind, org, id } : null;
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const expandedFrom = useRef<number | null>(null);
  const expanded = !!direct;
  useLayoutEffect(() => {
    if (!expanded && expandedFrom.current !== null && scroller.current) {
      const selected = table.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
      (selected ?? input.current)?.focus({ preventScroll: true });
      scroller.current.scrollTop = expandedFrom.current;
      expandedFrom.current = null;
    }
  }, [expanded]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !direct &&
        !document.querySelector('[role=dialog]')
      ) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [direct]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(query.trim());
      setOffset(0);
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);
  const changeTab = (section: Section) => {
    setTab(section);
    setStatus('all');
    setOffset(0);
    select('');
    setNotice('');
  };
  const page = useRead(
    port,
    { kind: tab, query: term, status: status === 'all' ? undefined : status, offset, oldest },
    tick,
    !direct,
  );
  const current = term === query.trim() ? page : undefined;
  const rows = [...(current?.data?.items ?? [])].sort(
    (a, b) => sections.indexOf(a.kind) - sections.indexOf(b.kind),
  );
  // Do not open an unrelated case when a decision removes a row from the queue.
  const idx = selection ? rows.findIndex((r) => key(r) === selection) : 0;
  const active = rows[idx];
  const target = direct ?? (active && { org: active.org, kind: active.kind, id: active.id });
  const done = (message: string) => {
    if (active && !direct) select(key(active));
    refresh((x) => x + 1);
    setNotice(message);
  };
  const move = (pos: number) => {
    select(key(rows[pos]));
    setNotice('');
  };
  const filters =
    tab === 'review'
      ? (['all', 'open', 'pending_execution', 'closed'] as const)
      : tab === 'user'
        ? (['all', 'pending_approval', 'restricted'] as const)
        : [];
  const controls = (
    <div className="flex items-center gap-2">
      {direct && (
        <Button variant="outline" size="sm" onClick={() => setParams({}, { replace: true })}>
          {t.back}
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={async () => {
        try {
          const result = await auth.signOut('local');
          if (!result.ok) setNotice(copy.account.localSignOutError);
        } catch {
          setNotice(copy.account.localSignOutError);
        }
      }}>
        {t.signOut}
      </Button>
    </div>
  );
  return (
    <main ref={scroller} className="bg-background text-foreground h-full overflow-auto">
      <div className="bg-muted text-secondary-foreground flex flex-wrap items-center gap-2 border-b px-5 py-2 text-xs">
        <ShieldCheck className="size-4" aria-hidden />
        {t.restricted} · {import.meta.env.VITE_OPERATIONS_LABEL || location.host}
        <span className="ms-auto">{t.note}</span>
      </div>
      <div className="mx-auto max-w-screen-2xl p-4 md:p-7">
        <div className={OPERATIONAL_LIST_PAGE_CLASS}>
          <PageHeader title={t.title} actions={controls} />
          {notice && (
            <p role="status" className="text-sm break-words">
              {notice}
            </p>
          )}
          <div
            className={
              direct
                ? ''
                : 'grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(22rem,1fr)]'
            }
          >
            <div className={direct ? 'hidden' : 'flex min-w-0 flex-col gap-4'} ref={table}>
              <nav aria-label={t.sections.all} className="flex flex-wrap gap-1 border-b pb-3">
                {sections.map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={tab === s ? 'secondary' : 'ghost'}
                    aria-pressed={tab === s}
                    onClick={() => changeTab(s)}
                  >
                    {t.sections[s]}
                  </Button>
                ))}
              </nav>
              <OperationalToolbar
                search={
                  <Input
                    ref={input}
                    type="search"
                    className="ps-9"
                    placeholder={t.shortSearch}
                    title={t.search}
                    aria-label={t.search}
                    maxLength={200}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      changeTab('all');
                    }}
                  />
                }
                filters={
                  filters.length > 0 ? (
                    <Select
                      value={status}
                      onValueChange={(v) => {
                        setStatus(v);
                        setOffset(0);
                        select('');
                        setNotice('');
                      }}
                    >
                      <SelectTrigger aria-label={t.state} className="sm:w-44">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {filters.map((k) => (
                          <SelectItem key={k} value={k}>
                            {t.status[k]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : undefined
                }
                actions={
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setOldest(!oldest);
                        setOffset(0);
                        select('');
                      }}
                    >
                      {oldest ? t.oldest : t.newest}
                    </Button>
                    <Button
                      size="icon"
                      aria-label={t.reload}
                      variant="ghost"
                      onClick={() => done('')}
                    >
                      <RefreshCw />
                    </Button>
                  </>
                }
              />
              {!current ? (
                <p role="status">{t.loading}</p>
              ) : current.error ? (
                <p role="alert">{current.error}</p>
              ) : (
                <>
                  <div role="status" className="text-muted-foreground text-xs">
                    {t.count} · {current.data?.total} · {t.at} {date(current.data!.as_of)}
                  </div>
                  {idx === -1 && (
                    <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
                      {t.outsidePage}
                      {rows.length > 0 && (
                        <Button variant="outline" size="sm" onClick={() => move(0)}>
                          {t.openFirst}
                        </Button>
                      )}
                    </div>
                  )}
                  {!rows.length ? (
                    <Empty>
                      <EmptyHeader>
                        <EmptyTitle>{t.empty}</EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  ) : (
                    <div className="rounded-md border">
                      <Table aria-label={t.list}>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t.record}</TableHead>
                            <TableHead>{t.state}</TableHead>
                            <TableHead className="hidden text-end md:table-cell">
                              {t.time}
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        {sections
                          .filter((s) => s !== 'all')
                          .filter((s) => rows.some((r) => r.kind === s))
                          .map((s) => (
                            <TableBody key={s}>
                              {tab === 'all' && (
                                <TableRow>
                                  <TableHead colSpan={3} className="bg-muted text-xs">
                                    {t.sections[s]} · {current.data?.counts[s]}
                                  </TableHead>
                                </TableRow>
                              )}
                              {rows.map((r, i) =>
                                r.kind !== s ? null : (
                                  <TableRow
                                    key={key(r)}
                                    data-state={idx === i ? 'selected' : undefined}
                                    data-object={key(r)}
                                  >
                                    <TableCell className="max-w-40 whitespace-normal">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        aria-current={idx === i}
                                        aria-label={[label(r), r.organization, r.id].join(' · ')}
                                        className="h-auto max-w-full justify-start px-0 text-start break-all whitespace-normal"
                                        onClick={() => {
                                          move(i);
                                          if (!matchMedia('(min-width:1024px)').matches)
                                            panel.current?.scrollIntoView();
                                        }}
                                      >
                                        {label(r)}
                                      </Button>
                                      <div className="text-muted-foreground text-xs break-words">
                                        {r.organization} · {r.id.slice(0, 8)}
                                      </div>
                                    </TableCell>
                                    <TableCell className="text-sm whitespace-normal">
                                      <StatusLabel tone={tone(r.status)}>{lookup(t.status, r.status)}</StatusLabel>
                                    </TableCell>
                                    <TableCell className="text-muted-foreground hidden text-end text-xs tabular-nums md:table-cell">
                                      {date(r.happened_at)}
                                    </TableCell>
                                  </TableRow>
                                ),
                              )}
                            </TableBody>
                          ))}
                      </Table>
                    </div>
                  )}
                  <div className="flex gap-2">
                    {offset > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          select('');
                          setNotice('');
                          setOffset(offset - 25);
                        }}
                      >
                        {t.earlier}
                      </Button>
                    )}
                    {current.data?.next_offset != null && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          select('');
                          setNotice('');
                          setOffset(current.data!.next_offset!);
                        }}
                      >
                        {t.later}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </div>
            {target && (
              <aside
                ref={panel}
                aria-label={t.record}
                className={
                  direct
                    ? 'mx-auto max-w-2xl'
                    : 'min-w-0 space-y-4 border-t pt-4 lg:border-s lg:border-t-0 lg:ps-5 lg:pt-0'
                }
              >
                {!direct && (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="lg:hidden"
                      onClick={() => table.current?.scrollIntoView()}
                    >
                      {t.earlier}
                    </Button>
                    <span className="text-muted-foreground me-auto text-xs">
                      {idx + 1} / {rows.length}
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t.previous}
                      disabled={!idx}
                      onClick={() => move(idx - 1)}
                    >
                      <ChevronUp />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t.next}
                      disabled={idx === rows.length - 1}
                      onClick={() => move(idx + 1)}
                    >
                      <ChevronDown />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t.details}
                      onClick={() => {
                        expandedFrom.current = scroller.current?.scrollTop ?? 0;
                        select(key(active));
                        setParams(target);
                        scroller.current?.scrollTo(0, 0);
                      }}
                    >
                      <Expand />
                    </Button>
                  </div>
                )}
                <Details
                  key={[target.org, target.kind, target.id].join('/')}
                  port={port}
                  target={target}
                  tick={tick}
                  done={done}
                />
              </aside>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

export default function OperationsPage() {
  const session = useAuthSession();
  const { operations } = usePorts();
  return session && operations ? <Desk key={session.user.id} port={operations} /> : null;
}
