import { FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DEMO_AUTH_EMAIL, DEMO_AUTH_PASSWORD } from '@oequ/ports';

import { AuthLayout, AUTH_INPUT_CLASS } from '../components/auth-layout';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { formatPortError } from '../lib/format-port-error';
import { safeReturnUrl } from '../lib/safe-return-url';
import { usePorts } from '../PortsContext';
import { resolvePortsMode } from '../ports/create-web-ports';

export function SignInPage() {
  const { auth } = usePorts();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const portsMode = resolvePortsMode();
  const [email, setEmail] = useState(
    portsMode === 'mock' ? DEMO_AUTH_EMAIL : '',
  );
  const [password, setPassword] = useState(
    portsMode === 'mock' ? DEMO_AUTH_PASSWORD : '',
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!email.trim() || !password) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await auth.signInWithPassword({ email, password });
    setPending(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    navigate(safeReturnUrl(params.get('returnUrl')), { replace: true });
  }

  return (
    <AuthLayout
      title="Sign in"
      lead={
        portsMode === 'supabase'
          ? 'Supabase AuthPort — local or hosted project via VITE_SUPABASE_*.'
          : 'Mock AuthPort — same demo credentials as the Angular shell.'
      }
      footer={
        <>
          <p className="text-muted-foreground text-sm">
            Don&apos;t have an account?
            <Link
              to="/auth/register"
              className="text-foreground ms-1 underline-offset-4 hover:underline"
            >
              Sign up
            </Link>
          </p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            By continuing, you agree to our Terms of Service and Privacy Policy.
          </p>
        </>
      }
    >
      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-6">
          <form className="space-y-5" onSubmit={(event) => void onSubmit(event)}>
            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email</Label>
              <Input
                id="login-email"
                type="email"
                autoComplete="username"
                placeholder="you@oequ.io"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
              {attempted && !email.trim() ? (
                <p className="text-destructive text-sm">
                  Enter a valid email address.
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="login-password">Password</Label>
                <Link
                  to="/auth/forgot-password"
                  className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
              {attempted && !password ? (
                <p className="text-destructive text-sm">Password is required.</p>
              ) : null}
            </div>

            {error ? (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            ) : null}

            <Button
              type="submit"
              className="h-9 w-full shadow-none"
              disabled={pending}
            >
              {pending ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
