import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ApiKey, ApiKeyPermission, CreateApiKeyInput } from '@gorecore/ports';
import { CodeXml, Ellipsis, KeyRound } from 'lucide-react';
import { toast } from 'sonner';

import { OperationalToolbar } from '../components/patterns/operational-toolbar';
import {
  OPERATIONAL_LIST_PAGE_CLASS,
  PageHeader,
} from '../components/patterns/page-header';
import { Button } from '../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '../components/ui/empty';
import { Input } from '../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '../components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import {
  formatCreatedAtRu,
  formatLastUsedRu,
} from '../lib/format-relative-time-ru';
import { useOrganizations } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';
import {
  ACCOUNT_API_CURL,
  ApiKeySecretDialog,
  CreateApiKeyDialog,
  permissionLabel,
  RevokeApiKeyDialog,
} from './api-keys-dialogs';

const API_KEYS_PAGE_SIZE = 10;

type PermissionFilter = 'all' | ApiKeyPermission;

export function ApiKeysPage() {
  const { apiKeys } = usePorts();
  const { active } = useOrganizations();
  const [searchParams, setSearchParams] = useSearchParams();
  const [keys, setKeys] = useState<readonly ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [permissionFilter, setPermissionFilter] =
    useState<PermissionFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [secret, setSecret] = useState('');
  const [secretOpen, setSecretOpen] = useState(false);

  async function reload(options?: { silent?: boolean }) {
    if (!active) {
      return;
    }
    if (!options?.silent) {
      setLoading(true);
    }
    const result = await apiKeys.listKeys(active.id);
    setLoading(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    setKeys(result.data);
  }

  useEffect(() => {
    void reload();
  }, [active?.id]);

  useEffect(() => {
    if (searchParams.get('create') !== '1') {
      return;
    }
    setCreateOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('create');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const filteredKeys = useMemo(() => {
    const q = query.trim().toLowerCase();
    return keys.filter((key) => {
      if (permissionFilter !== 'all' && key.permission !== permissionFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        key.name.toLowerCase().includes(q) ||
        key.tokenPrefix.toLowerCase().includes(q)
      );
    });
  }, [keys, permissionFilter, query]);

  async function onCreate(input: CreateApiKeyInput) {
    if (!active || creating) {
      return;
    }
    setCreating(true);
    const result = await apiKeys.createKey(active.id, input);
    setCreating(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    setCreateOpen(false);
    setSecret(result.data.secret);
    setSecretOpen(true);
    toast.success(copy.apiKeys.toastCreated);
    await reload({ silent: true });
  }

  async function confirmRevoke() {
    if (!active || !revokeTarget || revoking) {
      return;
    }
    setRevoking(true);
    const result = await apiKeys.revokeKey(active.id, revokeTarget.id);
    setRevoking(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    setRevokeTarget(null);
    toast.success(copy.apiKeys.toastRevoked);
    await reload({ silent: true });
  }

  return (
    <div className={OPERATIONAL_LIST_PAGE_CLASS}>
      <PageHeader title={copy.apiKeys.title} />

      <OperationalToolbar
        search={
          <Input
            type="search"
            value={query}
            placeholder={copy.common.searchPlaceholder}
            className="ps-9"
            onChange={(e) => setQuery(e.target.value)}
          />
        }
        filters={
          <Select
            value={permissionFilter}
            onValueChange={(value) =>
              setPermissionFilter(value as PermissionFilter)
            }
          >
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{copy.apiKeys.permissionAll}</SelectItem>
              <SelectItem value="full_access">
                {copy.apiKeys.permissionFull}
              </SelectItem>
              <SelectItem value="sending_access">
                {copy.apiKeys.permissionSending}
              </SelectItem>
            </SelectContent>
          </Select>
        }
        actions={
          <>
            <ApiKeysDocsSheet />
            <Button type="button" onClick={() => setCreateOpen(true)}>
              {copy.apiKeys.create}
            </Button>
          </>
        }
      />

      {loading ? (
        <div
          className="border-border text-muted-foreground flex min-h-[280px] items-center justify-center rounded-md border text-sm"
          role="status"
        >
          {copy.apiKeys.loading}
        </div>
      ) : keys.length === 0 ? (
        <Empty className="border-border min-h-[280px]">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <KeyRound aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{copy.apiKeys.emptyTitle}</EmptyTitle>
            <EmptyDescription>{copy.apiKeys.emptyDescription}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" onClick={() => setCreateOpen(true)}>
              {copy.apiKeys.create}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="border-border rounded-md border">
          <Table>
            <TableHeader>
              <TableRow className="text-muted-foreground text-xs">
                <TableHead className="px-4">{copy.apiKeys.columnName}</TableHead>
                <TableHead className="px-4">
                  {copy.apiKeys.columnToken}
                </TableHead>
                <TableHead className="hidden px-4 md:table-cell">
                  {copy.apiKeys.columnPermission}
                </TableHead>
                <TableHead className="hidden px-4 lg:table-cell">
                  {copy.apiKeys.columnLastUsed}
                </TableHead>
                <TableHead className="hidden px-4 sm:table-cell">
                  {copy.apiKeys.columnCreated}
                </TableHead>
                <TableHead className="w-12 px-2 text-end">
                  <span className="sr-only">{copy.apiKeys.actions}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredKeys.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="text-muted-foreground px-4 py-10 text-center whitespace-normal"
                  >
                    {copy.apiKeys.noFilterMatch}
                  </TableCell>
                </TableRow>
              ) : (
                filteredKeys.map((key) => (
                  <TableRow key={key.id}>
                    <TableCell className="px-4 py-3 whitespace-normal">
                      <div className="flex items-center gap-2">
                        <span className="bg-primary/10 text-primary grid size-7 shrink-0 place-content-center rounded-md">
                          <KeyRound className="size-3.5" aria-hidden />
                        </span>
                        <span className="font-medium">{key.name}</span>
                      </div>
                    </TableCell>
                    <TableCell className="px-4 py-3">
                      <code className="bg-muted text-muted-foreground rounded px-2 py-0.5 font-mono text-xs">
                        {key.tokenPrefix}
                      </code>
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden px-4 py-3 md:table-cell">
                      {permissionLabel(key.permission)}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden px-4 py-3 lg:table-cell">
                      {formatLastUsedRu(key.lastUsedAt, copy.apiKeys.lastUsedNone)}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden px-4 py-3 sm:table-cell">
                      {formatCreatedAtRu(key.createdAt, copy.apiKeys.justNow)}
                    </TableCell>
                    <TableCell className="px-2 py-3 text-end">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            aria-label={copy.apiKeys.actionsFor.replace(
                              '{{name}}',
                              key.name,
                            )}
                          >
                            <Ellipsis className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-40">
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => setRevokeTarget(key)}
                          >
                            {copy.apiKeys.revoke}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {keys.length > API_KEYS_PAGE_SIZE ? (
        <div className="text-muted-foreground space-y-1 text-sm">
          <p>
            {copy.apiKeys.paginationPage.replace(
              '{{pages}}',
              String(Math.max(1, Math.ceil(keys.length / API_KEYS_PAGE_SIZE))),
            )}
          </p>
          <p>
            {copy.apiKeys.paginationShown
              .replace('{{shown}}', String(filteredKeys.length))
              .replace('{{total}}', String(keys.length))}
          </p>
        </div>
      ) : null}

      <CreateApiKeyDialog
        open={createOpen}
        creating={creating}
        onOpenChange={setCreateOpen}
        onSubmit={(input) => void onCreate(input)}
      />
      <RevokeApiKeyDialog
        open={revokeTarget != null}
        keyName={revokeTarget?.name ?? ''}
        revoking={revoking}
        onOpenChange={(open) => {
          if (!open) {
            setRevokeTarget(null);
          }
        }}
        onConfirm={() => void confirmRevoke()}
      />
      <ApiKeySecretDialog
        open={secretOpen}
        secret={secret}
        onOpenChange={(open) => {
          setSecretOpen(open);
          if (!open) {
            setSecret('');
          }
        }}
      />
    </div>
  );
}

function ApiKeysDocsSheet() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-9 shrink-0"
          aria-label={copy.apiKeys.docsTriggerAria}
        >
          <CodeXml className="size-4" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-xl"
      >
        <SheetHeader className="p-6 text-start">
          <SheetTitle>{copy.apiKeys.docsTitle}</SheetTitle>
          <SheetDescription>{copy.apiKeys.docsDescription}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-6 px-6 pb-6">
          <section className="space-y-2">
            <h3 className="text-sm font-medium">{copy.apiKeys.docsAuthTitle}</h3>
            <p className="text-muted-foreground text-sm leading-6">
              {copy.apiKeys.docsAuthLead}
            </p>
            <p className="text-muted-foreground text-sm leading-6">
              {copy.apiKeys.docsAuthWarn}
            </p>
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">
              {copy.apiKeys.docsExampleTitle}
            </h3>
            <p className="text-muted-foreground text-sm leading-6">
              {copy.apiKeys.docsExampleLead}
            </p>
            <pre className="bg-muted overflow-x-auto rounded-md p-3 font-mono text-xs leading-5">
              {ACCOUNT_API_CURL}
            </pre>
          </section>
        </div>
        <div className="border-border flex justify-end border-t p-4">
          <SheetClose asChild>
            <Button type="button" variant="secondary">
              {copy.apiKeys.docsClose}
            </Button>
          </SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}
