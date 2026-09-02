import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthLayout, AUTH_INPUT_CLASS } from '../components/auth-layout';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { formatPortError } from '../lib/format-port-error';
import { usePorts } from '../PortsContext';

export function ForgotPasswordPage() {
  const { auth } = usePorts();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [sent, setSent] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!emailOk) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await auth.requestPasswordReset(email.trim());
    setPending(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    setSubmittedEmail(email.trim());
    setSent(true);
  }

  return (
    <AuthLayout
      title="Reset your password"
      lead="Enter your email and we will send a reset link if an account exists."
      footer={
        sent ? null : (
          <p className="text-muted-foreground text-sm">
            <Link
              to="/auth/login"
              className="text-foreground underline-offset-4 hover:underline"
            >
              Back to sign in
            </Link>
          </p>
        )
      }
    >
      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-6">
          {sent ? (
            <>
              <p className="text-sm leading-6" role="status">
                If an account exists for {submittedEmail}, you will receive
                instructions shortly.
              </p>
              <Button asChild className="mt-6 h-9 w-full shadow-none">
                <Link to="/auth/login">Back to sign in</Link>
              </Button>
            </>
          ) : (
            <form
              className="space-y-5"
              onSubmit={(event) => void onSubmit(event)}
            >
              <div className="space-y-1.5">
                <Label htmlFor="reset-email">Email</Label>
                <Input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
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
                {pending ? 'Sending…' : 'Send reset link'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
