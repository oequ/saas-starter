import { useEffect, useRef, useState, type FormEvent } from 'react';
import { type AuthFactor } from '@gorecore/ports';
import { AuthLayout, AUTH_CARD_CLASS } from './auth-layout';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import { usePorts } from '../PortsContext';
import { resolvePortsMode } from '../ports/create-web-ports';

const t = copy.account;

export function AuthenticatorCode({ value, onChange, invalid, disabled }: {
  value: string; onChange: (value: string) => void; invalid: boolean; disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (invalid && !disabled) input.current?.focus();
  }, [invalid, disabled]);

  return (
    <div>
      <Label htmlFor="authenticator-code">{t.setupCode}</Label>
      <Input ref={input} id="authenticator-code" inputMode="numeric" autoComplete="one-time-code"
        aria-describedby={invalid ? 'authenticator-error' : undefined}
        pattern="[0-9]{6}" required value={value} aria-invalid={invalid} disabled={disabled}
        className="tracking-widest tabular-nums"
        onChange={event => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))} />
    </div>
  );
}

export function AuthenticatorChallenge({ factors }: { factors: readonly AuthFactor[] }) {
  const { auth } = usePorts();
  const [id, setId] = useState(factors[0]?.id ?? '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !auth.accountSecurity || code.length !== 6) return;
    setBusy(true);
    setError('');
    try {
      const result = await auth.accountSecurity.verify(id, code);
      if (!result.ok) setError(formatPortError(result.error));
    } catch {
      setError(t.accountUnavailable);
    } finally {
      setCode('');
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={t.setupCheck} lead={resolvePortsMode() === 'mock' ? t.setupCheckDemo : t.setupCheckLead}>
      <Card className={AUTH_CARD_CLASS} variant="outline">
        <CardContent className="space-y-4 p-6">
          {factors.length > 0 && auth.accountSecurity ? (
            <form onSubmit={submit} className="space-y-4">
              {factors.length > 1 && <div>
                <Label htmlFor="authenticator-select">{t.setupOtherDevice}</Label>
                <Select value={id} onValueChange={value => { setId(value); setError(''); setCode(''); }} disabled={busy}>
                  <SelectTrigger id="authenticator-select" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {factors.map((factor, index) => (
                      <SelectItem key={factor.id} value={factor.id}>
                        {factor.name || t.setupApp + ' ' + (index + 1)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>}
              <AuthenticatorCode value={code} onChange={setCode} disabled={busy} invalid={!!error} />
              <Button className="w-full" disabled={busy || code.length !== 6}>{t.setupConfirm}</Button>
            </form>
          ) : <p className="text-sm">{t.setupNoFactor}</p>}
          {error && <p id="authenticator-error" role="alert" className="text-destructive text-sm">{error}</p>}
          <details className="text-muted-foreground text-sm">
            <summary className="text-foreground cursor-pointer">{t.setupRecovery}</summary>
            <p className="mt-2">{t.setupRecoveryHelp}</p>
          </details>
          <Button type="button" className="w-full" variant="ghost" disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await auth.signOut('local');
                if (!result.ok) setError(t.localSignOutError);
              } catch {
                setError(t.localSignOutError);
              } finally {
                setBusy(false);
              }
            }}>{t.signIn}</Button>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
