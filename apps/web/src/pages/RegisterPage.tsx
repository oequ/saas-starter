import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLegalVersions } from '../lib/use-legal-versions';

import {
  AuthLayout,
  AUTH_CARD_CLASS,
} from '../components/auth-layout';
import { PasswordInput } from '../components/patterns/password-input';
import { AuthRegistrationConsents } from '../components/patterns/auth-registration-consents';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { copy } from '../copy';
import { markConfirmEmailResendCooldown } from '../lib/confirm-email-resend-cooldown';
import { formatRegisterPortError } from '../lib/format-port-error';
import { storePendingEmailConfirmation } from '../lib/pending-email-confirmation';
import { usePorts } from '../PortsContext';

export function RegisterPage() {
  const { auth } = usePorts();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const { legalVersions, legalVersionsFailed } = useLegalVersions();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    if (
      !email.includes('@') ||
      password.length < 8 ||
      password !== confirm ||
      !acceptTerms ||
      !acceptPrivacy ||
      !legalVersions
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await auth.signUpWithPassword({
      email,
      password,
      acceptTerms,
      acceptPrivacy,
      legalDocumentVersions: legalVersions,
    });
    setBusy(false);
    if (!result.ok) {
      setError(formatRegisterPortError(result.error));
      return;
    }
    if (result.data.kind === 'email_confirmation_required') {
      storePendingEmailConfirmation(result.data.pending);
      markConfirmEmailResendCooldown(result.data.pending.email);
      navigate(
        `/auth/confirm-email?email=${encodeURIComponent(result.data.pending.email)}`,
      );
      return;
    }
    navigate('/workspace');
  }

  return (
    <AuthLayout
      title={copy.auth.registerTitle}
      footer={
        <p className="text-muted-foreground text-sm">
          {copy.auth.hasAccount}{' '}
          <Link className="underline" to="/auth/login">
            {copy.auth.signIn}
          </Link>
        </p>
      }
    >
      <Card variant="outline" className={AUTH_CARD_CLASS}>
        <CardContent className="p-6">
          <form className="space-y-5" onSubmit={(e) => void submit(e)}>
            <div>
              <Label htmlFor="reg-email">{copy.auth.email}</Label>
              <Input
                id="reg-email"
                type="email"
                autoComplete="email"
                aria-invalid={attempted && !email.includes('@')}
                aria-describedby="reg-email-error"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {attempted && !email.includes('@') ? (
                <p id="reg-email-error" className="text-destructive mt-1.5 text-sm">
                  {copy.auth.emailInvalid}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="reg-password">{copy.auth.password}</Label>
              <PasswordInput
                id="reg-password"
                autoComplete="new-password"
                aria-invalid={attempted && password.length < 8}
                aria-describedby="reg-password-error"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {attempted && password.length < 8 ? (
                <p id="reg-password-error" className="text-destructive mt-1.5 text-sm">
                  {copy.auth.passwordMinLength}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="reg-confirm">{copy.auth.confirmPassword}</Label>
              <PasswordInput
                id="reg-confirm"
                autoComplete="new-password"
                aria-invalid={attempted && password !== confirm}
                aria-describedby="reg-confirm-error"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
              {attempted && password !== confirm ? (
                <p id="reg-confirm-error" className="text-destructive mt-1.5 text-sm">
                  {copy.auth.passwordMismatch}
                </p>
              ) : null}
            </div>
            <AuthRegistrationConsents
              idPrefix="register"
              acceptTerms={acceptTerms}
              acceptPrivacy={acceptPrivacy}
              onTermsChange={setAcceptTerms}
              onPrivacyChange={setAcceptPrivacy}
              disabled={busy || !legalVersions}
            />
            {attempted && (!acceptTerms || !acceptPrivacy) ? (
              <p className="text-destructive text-sm" role="alert">
                {copy.auth.acceptRequired}
              </p>
            ) : null}
            {!legalVersions && !legalVersionsFailed ? (
              <p className="text-muted-foreground text-sm" role="status">
                {copy.auth.legalLoading}
              </p>
            ) : null}
            {legalVersionsFailed ? (
              <p className="text-destructive text-sm" role="alert">
                {copy.auth.legalUnavailable}
              </p>
            ) : null}
            {error ? (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            ) : null}
            <Button
              className="w-full"
              type="submit"
              disabled={busy || !legalVersions}
            >
              {busy ? copy.auth.creatingAccount : copy.auth.createAccount}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
