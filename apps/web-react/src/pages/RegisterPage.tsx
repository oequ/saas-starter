import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isEmailConfirmationRequiredError } from '@oequ/ports';

import { AuthLayout, AUTH_INPUT_CLASS } from '../components/auth-layout';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { formatPortError } from '../lib/format-port-error';
import { usePorts } from '../PortsContext';

export function RegisterPage() {
  const { auth } = usePorts();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const passwordOk = password.length >= 8;
  const confirmOk = password === confirmPassword && confirmPassword.length > 0;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!emailOk || !passwordOk || !confirmOk || !acceptTerms || !acceptPrivacy) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await auth.signUpWithPassword({
      email,
      password,
      acceptTerms,
      acceptPrivacy,
    });
    setPending(false);
    if (!result.ok) {
      if (isEmailConfirmationRequiredError(result.error)) {
        navigate(`/auth/confirm-email?email=${encodeURIComponent(email)}`);
        return;
      }
      setError(formatPortError(result.error));
      return;
    }
    navigate('/onboarding', { replace: true });
  }

  return (
    <AuthLayout
      title="Sign up"
      footer={
        <p className="text-muted-foreground text-sm">
          Already have an account?
          <Link
            to="/auth/login"
            className="text-foreground ms-1 underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </p>
      }
    >
      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-6">
          <form className="space-y-5" onSubmit={(event) => void onSubmit(event)}>
            <div className="space-y-1.5">
              <Label htmlFor="register-email">Email</Label>
              <Input
                id="register-email"
                type="email"
                autoComplete="email"
                placeholder="you@oequ.io"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
              {attempted && !emailOk ? (
                <p className="text-destructive text-sm">
                  Enter a valid email address.
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="register-password">Password</Label>
              <Input
                id="register-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
              {attempted && !passwordOk ? (
                <p className="text-destructive text-sm">
                  Password must be at least 8 characters.
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="register-confirm-password">Confirm password</Label>
              <Input
                id="register-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
              {attempted && !confirmOk ? (
                <p className="text-destructive text-sm">
                  Passwords do not match.
                </p>
              ) : null}
            </div>

            <div className="space-y-3">
              <label className="flex items-start gap-3 text-sm leading-5">
                <input
                  id="register-accept-terms"
                  type="checkbox"
                  className="border-input mt-0.5 size-4 rounded"
                  checked={acceptTerms}
                  onChange={(e) => setAcceptTerms(e.target.checked)}
                />
                <span className="text-muted-foreground">
                  I agree to the Terms of Service.
                </span>
              </label>
              {attempted && !acceptTerms ? (
                <p className="text-destructive text-sm">
                  You must accept the Terms of Service.
                </p>
              ) : null}
              <label className="flex items-start gap-3 text-sm leading-5">
                <input
                  id="register-accept-privacy"
                  type="checkbox"
                  className="border-input mt-0.5 size-4 rounded"
                  checked={acceptPrivacy}
                  onChange={(e) => setAcceptPrivacy(e.target.checked)}
                />
                <span className="text-muted-foreground">
                  I agree to the Privacy Policy.
                </span>
              </label>
              {attempted && !acceptPrivacy ? (
                <p className="text-destructive text-sm">
                  You must accept the Privacy Policy.
                </p>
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
              {pending ? 'Creating account…' : 'Create account'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
