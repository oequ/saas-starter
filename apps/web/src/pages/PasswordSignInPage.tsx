import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { DEMO_AUTH_EMAIL, DEMO_AUTH_PASSWORD } from '@gorecore/ports';

import { AuthLegalFooter, AuthLayout, AUTH_CARD_CLASS } from '../components/auth-layout';
import { PasswordInput } from '../components/patterns/password-input';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import { safeReturnUrl } from '../lib/safe-return-url';
import { resolvePortsMode } from '../ports/create-web-ports';
import { usePorts } from '../PortsContext';

export function PasswordSignInPage() {
  const { auth } = usePorts();
  const navigate = useNavigate();
  const location = useLocation();
  const mock = resolvePortsMode() === 'mock';
  const [email, setEmail] = useState(mock ? DEMO_AUTH_EMAIL : '');
  const [password, setPassword] = useState(mock ? DEMO_AUTH_PASSWORD : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    if (!email.includes('@') || !password) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await auth.signInWithPassword({ email, password });
    setBusy(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    navigate(safeReturnUrl(new URLSearchParams(location.search).get('returnUrl')));
  }

  return (
    <AuthLayout
      title={copy.auth.loginTitle}
      footer={
        <>
          <p className="text-muted-foreground text-sm">
            {copy.auth.noAccount}{' '}
            <Link className="underline" to="/auth/register">
              {copy.auth.signUp}
            </Link>
          </p>
          <AuthLegalFooter />
          <Link className="text-sm underline" to={`/auth/login${location.search}`}>
            {copy.auth.useEmailCode}
          </Link>
        </>
      }
    >
      <Card variant="outline" className={AUTH_CARD_CLASS}>
        <CardContent className="p-6">
          <form className="space-y-5" onSubmit={(e) => void submit(e)}>
            <div>
              <Label htmlFor="login-email">{copy.auth.email}</Label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder={copy.auth.emailPlaceholder}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {attempted && !email.includes('@') ? (
                <p className="text-destructive mt-1.5 text-sm">{copy.auth.emailInvalid}</p>
              ) : null}
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <Label htmlFor="login-password" className="mb-0">
                  {copy.auth.password}
                </Label>
                <Link className="text-sm underline" to="/auth/forgot-password">
                  {copy.auth.forgotPassword}
                </Link>
              </div>
              <PasswordInput
                id="login-password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error ? <p className="text-destructive text-sm">{error}</p> : null}
            <Button className="w-full" type="submit" disabled={busy}>
              {busy ? copy.auth.signingIn : copy.auth.signIn}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
