import { useEffect, useState, type FormEvent } from 'react';
import type { AuthSessionDevice } from '@gorecore/ports';
import { MonitorSmartphone } from 'lucide-react';
import { toast } from 'sonner';

import { OperationalToolbar } from '../components/patterns/operational-toolbar';
import {
  OPERATIONAL_LIST_PAGE_CLASS,
  PageHeader,
  SETTINGS_PAGE_CLASS,
} from '../components/patterns/page-header';
import { SettingsCard, SettingsCardStatus } from '../components/patterns/settings-card';
import { useSaveState } from '../components/patterns/use-save-state';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '../components/ui/empty';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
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
import { SETTINGS_DIALOG_CONTENT_CLASS, SETTINGS_FORM_FIELD_CLASS } from '../lib/settings-layout';
import { useAuthSession } from '../lib/use-port-streams';
import { cn } from '../lib/utils';
import { usePorts } from '../PortsContext';

export function AccountProfilePage() {
  const { auth } = usePorts();
  const session = useAuthSession();
  const [name, setName] = useState(session?.user.displayName ?? '');
  const [savedName, setSavedName] = useState(session?.user.displayName ?? '');

  useEffect(() => {
    const next = session?.user.displayName ?? '';
    setName(next);
    setSavedName(next);
  }, [session?.user.displayName]);

  const trimmed = name.trim();
  const isValid = trimmed.length >= 2 && trimmed.length <= 64;
  const isDirty = trimmed !== savedName.trim();
  const { saving, saved, error, canSave, run } = useSaveState(isDirty, isValid);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) {
      return;
    }
    const result = await run(() => auth.updateProfile({ displayName: trimmed }));
    if (result.ok) {
      setSavedName(trimmed);
    }
  }

  return (
    <div className={SETTINGS_PAGE_CLASS}>
      <PageHeader title={copy.account.profileTitle} />
      <SettingsCard
        title={copy.account.publicTitle}
        titleId="display-name-title"
        lead={copy.account.publicLead}
        onSubmit={(e) => void onSubmit(e)}
        footer={
          <SettingsCardStatus
            error={error}
            saved={saved}
            savedText={copy.account.displayNameSaved}
            hint={copy.account.displayNameHint}
          />
        }
        action={
          <Button type="submit" disabled={!canSave}>
            {saving ? copy.common.saving : copy.account.save}
          </Button>
        }
      >
        <div className={SETTINGS_FORM_FIELD_CLASS}>
          <Label htmlFor="display-name" className="sr-only mb-0">
            {copy.account.displayName}
          </Label>
          <Input
            id="display-name"
            aria-labelledby="display-name-title"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
          />
          {isDirty && !isValid ? (
            <p className="text-destructive mt-2 text-sm">
              {copy.account.displayNameInvalid}
            </p>
          ) : null}
        </div>
      </SettingsCard>
      <SettingsCard
        title={copy.account.emailTitle}
        lead={copy.account.emailLead}
        footer={
          <p className="text-muted-foreground">{copy.account.emailHint}</p>
        }
      >
        <div className={SETTINGS_FORM_FIELD_CLASS}>
          <Input
            id="account-email"
            type="email"
            value={session?.user.email ?? ''}
            disabled
            aria-readonly="true"
          />
        </div>
      </SettingsCard>
    </div>
  );
}

export function AccountSecurityPage() {
  return (
    <div className={SETTINGS_PAGE_CLASS}>
      <PageHeader title={copy.account.securityTitle} />
      <SettingsCard
        title={copy.account.passwordTitle}
        lead={copy.account.securityLead}
        footer={
          <p className="text-muted-foreground">{copy.account.passwordHint}</p>
        }
      >
        <div className={SETTINGS_FORM_FIELD_CLASS} />
      </SettingsCard>
    </div>
  );
}

export function AccountSessionsPage() {
  const { auth } = usePorts();
  const [sessions, setSessions] = useState<readonly AuthSessionDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);

  async function reload(options?: { silent?: boolean }) {
    if (!options?.silent) {
      setLoading(true);
    }
    const result = await auth.listActiveSessions();
    setLoading(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    setSessions(result.data);
  }

  useEffect(() => {
    void reload();
  }, [auth]);

  const hasOthers = sessions.some((session) => !session.current);

  async function confirmRevokeOthers() {
    setRevoking(true);
    const result = await auth.revokeAllOtherSessions();
    setRevoking(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    setRevokeOpen(false);
    toast.success(copy.account.sessionsRevoked);
    await reload({ silent: true });
  }

  return (
    <div className={OPERATIONAL_LIST_PAGE_CLASS}>
      <PageHeader
        title={copy.account.sessionsTitle}
        description={copy.account.sessionsLead}
      />
      <OperationalToolbar
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={!hasOthers}
            onClick={() => setRevokeOpen(true)}
          >
            {copy.account.signOutOthers}
          </Button>
        }
      />

      {loading ? (
        <div
          className="border-border text-muted-foreground flex min-h-[280px] items-center justify-center rounded-md border text-sm"
          role="status"
        >
          {copy.account.sessionsLoading}
        </div>
      ) : sessions.length === 0 ? (
        <Empty className="border-border min-h-[280px]">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MonitorSmartphone aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{copy.account.sessionsEmptyTitle}</EmptyTitle>
            <EmptyDescription>
              {copy.account.sessionsEmptyDescription}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="border-border rounded-md border">
          <Table>
            <TableHeader>
              <TableRow className="text-muted-foreground text-xs">
                <TableHead className="px-4">
                  {copy.account.sessionsColumnDevice}
                </TableHead>
                <TableHead className="hidden px-4 sm:table-cell">
                  {copy.account.sessionsColumnClient}
                </TableHead>
                <TableHead className="px-4">
                  {copy.account.sessionsColumnLastActive}
                </TableHead>
                <TableHead className="w-28 px-4 text-end">
                  <span className="sr-only">{copy.account.sessionsCurrent}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((session) => (
                <TableRow key={session.id}>
                  <TableCell className="px-4 py-3 whitespace-normal">
                    <p className="font-medium">{session.deviceLabel}</p>
                    <p className="text-muted-foreground text-xs sm:hidden">
                      {session.browser}
                    </p>
                  </TableCell>
                  <TableCell className="hidden px-4 sm:table-cell">
                    {session.browser}
                  </TableCell>
                  <TableCell className="text-muted-foreground px-4">
                    {new Date(session.lastActiveAt).toLocaleString('ru-RU')}
                  </TableCell>
                  <TableCell className="px-4 text-end">
                    {session.current ? (
                      <Badge variant="outline" className="leading-none py-0">
                        {copy.account.sessionsCurrent}
                      </Badge>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={revokeOpen} onOpenChange={setRevokeOpen}>
        <DialogContent className={cn(SETTINGS_DIALOG_CONTENT_CLASS, 'gap-4')}>
          <DialogHeader>
            <DialogTitle>{copy.account.sessionsRevokeTitle}</DialogTitle>
            <DialogDescription>
              {copy.account.sessionsRevokeDescription}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRevokeOpen(false)}
            >
              {copy.common.cancel}
            </Button>
            <Button
              type="button"
              disabled={revoking}
              onClick={() => void confirmRevokeOthers()}
            >
              {revoking
                ? copy.account.sessionsRevoking
                : copy.account.sessionsRevokeSubmit}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
