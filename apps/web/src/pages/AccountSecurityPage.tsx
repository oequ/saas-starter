import { useCallback, useState, type FormEvent } from 'react';
import { type AccountSecurityPort, type AuthenticatorSetup, type AuthFactor, portOk } from '@gorecore/ports';
import { Smartphone } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { AuthenticatorCode } from '../components/authenticator-code';
import { PageHeader, SETTINGS_PAGE_CLASS } from '../components/patterns/page-header';
import { SettingsCard } from '../components/patterns/settings-card';
import { Button } from '../components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Skeleton } from '../components/ui/skeleton';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import { ACCOUNT_DIALOG_CONTENT_CLASS } from '../lib/settings-layout';
import { useAccountData } from '../lib/use-account-data';
import { useAuthSession } from '../lib/use-port-streams';
import { StatusLabel } from '../components/patterns/status-label';
import { resolvePortsMode } from '../ports/create-web-ports';
import { usePorts } from '../PortsContext';

const t = copy.account;

function PasswordSettings() {
  const { auth } = usePorts();
  const email = useAuthSession()?.user.email;
  const demo = resolvePortsMode() === 'mock';
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  async function send() {
    if (!email || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await auth.requestPasswordReset(email);
      if (!result.ok) {
        setError(formatPortError(result.error));
        return;
      }
      setOpen(false);
      if (demo) navigate('/auth/reset-password');
      else setSent(true);
    } catch {
      setError(t.accountUnavailable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard stackActions title={t.passwordTitle} lead={demo ? t.passwordDemo : t.passwordLead}
      footer={<span className="text-muted-foreground" role="status">{sent ? t.passwordSent : t.passwordInfo}</span>}
      action={
        <Dialog open={open} onOpenChange={value => { if (!busy) { setOpen(value); setError(''); } }}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline" disabled={!email}>{demo ? t.passwordDemoAction : t.passwordRequest}</Button>
          </DialogTrigger>
          <DialogContent className={ACCOUNT_DIALOG_CONTENT_CLASS}>
            <DialogHeader className="text-left">
              <DialogTitle className="pe-5 leading-snug">{demo ? t.passwordTitle : t.passwordConfirm}</DialogTitle>
              <DialogDescription className="wrap-anywhere">{demo ? t.passwordDemo : email}</DialogDescription>
            </DialogHeader>
            {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
            <DialogFooter className="gap-2 sm:space-x-0">
              <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>{t.cancel}</Button>
              <Button disabled={busy} onClick={() => void send()}>{demo ? t.setupContinue : t.passwordAction}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      }>
      <p className="text-sm font-medium wrap-anywhere">{email}</p>
    </SettingsCard>
  );
}

function Enrollment({ auth, backup, reload }: {
  auth: AccountSecurityPort; backup: boolean; reload: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [setup, setSetup] = useState<AuthenticatorSetup>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function close() {
    setOpen(false);
    setSetup(undefined);
    setCode('');
    setName('');
    setError('');
  }

  async function cancel() {
    if (busy) return;
    if (setup) {
      setBusy(true);
      try {
        const result = await auth.discardEnrollment(setup.id);
        if (!result.ok) toast.error(formatPortError(result.error));
        await reload();
      } catch {
        toast.error(t.accountUnavailable);
      } finally {
        setBusy(false);
      }
    }
    close();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (!setup) {
        const result = await auth.beginEnrollment(name);
        if (result.ok) setSetup(result.data);
        else setError(formatPortError(result.error));
        return;
      }
      const result = await auth.verify(setup.id, code);
      setCode('');
      if (!result.ok) {
        setError(formatPortError(result.error));
        return;
      }
      close();
      await reload();
    } catch {
      setError(t.accountUnavailable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={value => value ? setOpen(true) : void cancel()}>
      <DialogTrigger asChild>
        <Button size="sm" variant={backup ? 'outline' : 'default'}>{backup ? t.setupAnother : t.setupButton}</Button>
      </DialogTrigger>
      <DialogContent className={ACCOUNT_DIALOG_CONTENT_CLASS}>
        <DialogHeader className="text-left">
          <DialogTitle className="pe-5 leading-snug">{backup ? t.setupBackup : t.setupNew}</DialogTitle>
          <DialogDescription>{!setup ? t.setupHint : 'demoCode' in setup ? t.setupDemo : t.setupScan}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          {setup ? <>
            {'demoCode' in setup ? (
              <p className="text-center font-mono text-lg tracking-widest">{setup.demoCode}</p>
            ) : <>
              <img src={setup.qrCode} alt={t.setupQr} className="mx-auto size-44" />
              <details className="text-sm">
                <summary className="cursor-pointer">{t.setupKey}</summary>
                <code className="mt-2 block select-all break-all">{setup.secret}</code>
              </details>
            </>}
            <AuthenticatorCode value={code} onChange={setCode} invalid={!!error} disabled={busy} />
          </> : (
            <div>
              <Label htmlFor="authenticator-name">{t.setupName}</Label>
              <Input id="authenticator-name" required maxLength={48} autoComplete="off" disabled={busy}
                placeholder={t.setupExample} value={name} onChange={e => setName(e.target.value)} />
            </div>
          )}
          {error && <p id="authenticator-error" role="alert" className="text-destructive text-sm">{error}</p>}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="outline" disabled={busy} onClick={() => void cancel()}>{t.cancel}</Button>
            <Button disabled={busy || (setup ? code.length !== 6 : !name.trim())}>
              {setup ? t.setupConfirm : t.setupContinue}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FactorRow({ factor, last, auth, reload }: {
  factor: AuthFactor; last: boolean; auth: AccountSecurityPort; reload: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = factor.name || t.setupApp;
  async function remove() {
    setBusy(true);
    try {
      const result = await auth.remove(factor.id);
      if (!result.ok) toast.error(formatPortError(result.error));
    } catch {
      toast.error(t.accountUnavailable);
    } finally {
      setOpen(false);
      setBusy(false);
      await reload();
    }
  }
  return (
    <div className="flex items-center gap-3 py-1 text-sm">
      <Smartphone className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 wrap-anywhere">{name}</span>
      <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
        <DialogTrigger asChild>
          <Button size="sm" variant="ghost" aria-label={t.setupRemove + ' ' + name}>{t.setupRemove}</Button>
        </DialogTrigger>
        <DialogContent className={ACCOUNT_DIALOG_CONTENT_CLASS}>
          <DialogHeader className="text-left">
            <DialogTitle className="pe-5 leading-snug">{last ? t.setupRemoveLast : t.setupRemoveTitle}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {name}. {last ? t.setupRemoveLastHint : t.setupRemoveHint}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>{t.cancel}</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>{t.setupRemove}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AuthenticatorSettings({ auth }: { auth: AccountSecurityPort }) {
  const demo = resolvePortsMode() === 'mock';
  const load = useCallback(async () => {
    const activity = await auth.activity();
    if (!activity.ok) return activity;
    const enrolled = await auth.factors();
    if (!enrolled.ok) return enrolled;
    return portOk({ factors: enrolled.data, canEnroll: demo || activity.data.enforced });
  }, [auth, demo]);
  const { data, error, reload, loading, retry, needsSignIn } = useAccountData(load);
  const factors = data?.factors ?? [];
  const active = factors.length > 0;
  return (
    <SettingsCard stackActions={active || !!error} title={t.setupTitle}
      lead={!active ? t.setupLead : factors.length > 1 ? t.setupBackupReady : t.setupReady}
      footer={error ? <p role="alert" className="text-destructive">{error}</p>
        : !data ? <Skeleton className="h-4 w-20" /> : (
          <span role="status">
            <StatusLabel tone={active ? 'complete' : 'neutral'}>
              {active ? t.setupEnabled : t.setupDisabled}
            </StatusLabel>
          </span>
        )}
      action={error ? <Button size="sm" variant="outline" disabled={loading} onClick={() => void retry()}>
        {needsSignIn ? t.signIn : t.retry}
      </Button>
        : data?.canEnroll && <Enrollment auth={auth} backup={active} reload={reload} />}>
      {data && !data.canEnroll && <p className="text-muted-foreground text-sm">{t.setupNoAccess}</p>}
      <div aria-live="polite" aria-relevant="additions removals" className="divide-border divide-y">
        {factors.map(f => <FactorRow key={f.id} factor={f} last={factors.length === 1} auth={auth} reload={reload} />)}
      </div>
    </SettingsCard>
  );
}

export default function AccountSecurityPage() {
  const { auth } = usePorts();
  return (
    <div className={SETTINGS_PAGE_CLASS}>
      <PageHeader title={t.securityTitle} />
      {auth.accountSecurity && <AuthenticatorSettings auth={auth.accountSecurity} />}
      <PasswordSettings />
    </div>
  );
}
