import type { InboxFilter, InboxPage as Page, InboxPort, OrganizationId, PortResult } from '@gorecore/ports';
import { CheckCheck, CircleCheck, CircleAlert, Mail, MailOpen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { usePorts } from '../PortsContext';
import { PageHeader, OPERATIONAL_LIST_PAGE_CLASS } from '../components/patterns/page-header';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { copy } from '../copy';
import { useAuthSession, useOrganizations } from '../lib/use-port-streams';

const t = copy.inbox;
const format = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function InboxPage() {
  const { active } = useOrganizations();
  const user = useAuthSession()?.user;
  const { inbox } = usePorts().emails;
  if (!active || !user || !inbox) return <p role="alert">{t.error}</p>;
  return <Feed key={active.id + ':' + user.id} org={active.id} api={inbox} />;
}

function Feed({ org, api }: { org: OrganizationId; api: InboxPort }) {
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [history, setHistory] = useState<string[]>([]);
  const [page, setPage] = useState<Page>();
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  const writing = useRef(false);

  useEffect(() => {
    let current = true;
    setError(false);
    setBusy(true);
    api.list(org, filter, history.at(-1)).then(result => {
      if (!current) return;
      if (result.ok) {
        if (!result.data.items.length && history.length) setHistory(history.slice(0, -1));
        else setPage(result.data);
      } else setError(true);
    }).catch(() => { if (current) setError(true); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [api, org, filter, history, revision]);

  async function write(save: () => Promise<PortResult<void>>, keepOpen?: string) {
    if (busy || writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      if (!(await save()).ok) throw new Error();
      setOpen(keepOpen);
      // Keep the opened message visible while reading in the unread view.
      if (keepOpen && filter === 'unread') {
        setPage(prev => prev && ({
          ...prev,
          items: prev.items
            .filter(n => !n.read || n.id === keepOpen)
            .map(n => n.id === keepOpen ? { ...n, read: true } : n),
        }));
        setBusy(false);
      } else refresh(n => n + 1);
    } catch {
      setError(true);
      setBusy(false);
    } finally { writing.current = false; }
  }

  function go(next: string[], view = filter) {
    setOpen(undefined);
    setPage(undefined);
    setHistory(next);
    setFilter(view);
  }

  const last = page?.items.at(-1);
  return (
    <div className={OPERATIONAL_LIST_PAGE_CLASS}>
      <PageHeader title={copy.nav.inbox} />
      <section aria-label={copy.nav.inbox} aria-busy={busy} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label={t.group}>
            {(['all', 'action', 'unread'] as const).map(f => (
              <Button key={f} variant={filter === f ? 'secondary' : 'ghost'} size="sm"
                className="max-sm:gap-1 max-sm:px-1.5 max-sm:text-xs"
                disabled={busy} aria-pressed={filter === f} onClick={() => go([], f)}>
                {t[f]}{f === 'action' && !!page?.actions && <span className="text-muted-foreground">{page.actions}</span>}
              </Button>
            ))}
          </div>
          <Button size="sm" variant="outline" disabled={busy || !page}
            onClick={() => write(() => api.mark(org, null, true))}>
            <CheckCheck />{t.markAll}
          </Button>
        </div>
        {error ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            {t.error}<Button variant="outline" disabled={busy} onClick={() => refresh(n => n + 1)}>{t.retry}</Button>
          </div>
        ) : !page ? <p role="status">{t.loading}</p> : (
          <>
            <ul className="divide-y rounded-lg border">
              {!last && <li className="text-muted-foreground py-12 text-center text-sm">
                {filter === 'all' ? t.empty : filter === 'action' ? t.clear : t.done}
              </li>}
              {page.items.map(row => {
                const Icon = row.actionRequired ? CircleAlert : CircleCheck;
                const expanded = row.id === open;
                const label = row.read ? t.markUnread : t.markRead;
                return (
                  <li key={row.id} className="px-3 py-1 text-sm">
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="ghost" className="h-auto min-w-0 flex-1 justify-start gap-3 px-2 py-3 text-left font-normal whitespace-normal"
                        aria-expanded={expanded} disabled={busy} onClick={() => {
                          if (expanded) {
                            setOpen(undefined);
                            if (filter === 'unread') refresh(n => n + 1);
                          } else if (row.read) setOpen(row.id);
                          else void write(() => api.mark(org, row.id, true), row.id);
                        }}>
                        <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
                        <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                          <span className={row.read && !expanded ? 'text-muted-foreground' : 'font-medium'}>
                            {!row.read && <span className="bg-status-complete mr-2 inline-block size-[0.5em] rounded-full align-middle"><span className="sr-only">{t.new} </span></span>}
                            {t[row.kind].title}
                          </span>
                          <time className="text-muted-foreground text-xs" dateTime={row.createdAt}>{format.format(new Date(row.createdAt))}</time>
                        </span>
                      </Button>
                      <Button variant="ghost" size="icon-sm" title={label} aria-label={label} disabled={busy}
                        onClick={() => write(() => api.mark(org, row.id, !row.read))}>
                        {row.read ? <Mail /> : <MailOpen />}
                      </Button>
                    </div>
                    {expanded && <div className="space-y-2 pr-3 pb-3 pl-9">
                      <p className="text-muted-foreground">{t[row.kind].detail}</p>
                      <Link className="underline underline-offset-4" to="/workspace/settings/billing">{t.billing}</Link>
                    </div>}
                  </li>
                );
              })}
            </ul>
            {(history.length > 0 || page.more) && <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy || !history.length} onClick={() => go(history.slice(0, -1))}>{t.previous}</Button>
              <Button variant="outline" disabled={busy || !last || !page.more} onClick={() => last && go([...history, last.id])}>{t.next}</Button>
            </div>}
            <label className="flex w-fit items-center gap-2 py-2 text-sm">
              <Checkbox checked={page.emailEnabled} disabled={busy}
                onCheckedChange={v => write(() => api.email(org, v === true))} />{t.email}
            </label>
          </>
        )}
      </section>
    </div>
  );
}
