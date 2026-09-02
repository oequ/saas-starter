import { FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { AuthLayout, AUTH_INPUT_CLASS } from '../components/auth-layout';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { formatPortError } from '../lib/format-port-error';
import { usePorts } from '../PortsContext';

export function ConfirmEmailPage() {
  const { auth } = usePorts();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const email = params.get('email')?.trim() ?? '';
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [resendStatus, setResendStatus] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!email || !/^\d{6}$/.test(token.trim())) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    setPending(true);
    setError(null);
    const result = await auth.verifyEmailConfirmationOtp(email, token.trim());
    setPending(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    navigate('/onboarding', { replace: true });
  }

  async function resend() {
    if (!email) {
      return;
    }
    setResendStatus(null);
    const result = await auth.resendEmailConfirmation(email);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    setResendStatus(
      'If an account is pending confirmation, a new email was sent.',
    );
  }

  return (
    <AuthLayout
      title="Confirm your email"
      lead={
        email
          ? `We sent a confirmation email to ${email}.`
          : 'Open the confirmation link from your email, or enter the code below.'
      }
      footer={
        <p className="text-muted-foreground text-sm">
          Already confirmed?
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
              <Label htmlFor="confirm-otp">Confirmation code</Label>
              <Input
                id="confirm-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6-digit code"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
            </div>
            {error ? (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            ) : null}
            {resendStatus ? (
              <p className="text-muted-foreground text-sm" role="status">
                {resendStatus}
              </p>
            ) : null}
            <Button
              type="submit"
              className="h-9 w-full shadow-none"
              disabled={pending || !email}
            >
              {pending ? 'Confirming…' : 'Confirm email'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-9 w-full"
              onClick={() => void resend()}
              disabled={!email}
            >
              Send code again
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
