import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthenticatorChallenge } from '../components/authenticator-code';
import { passwordRecoveryDestination } from '../lib/password-recovery';
import { LoadingScreen } from '../components/loading-screen';
import { useAuthSession } from '../lib/use-port-streams';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import {
  AuthLayout,
  AUTH_CARD_CLASS,
} from '../components/auth-layout';
import { PasswordInput } from '../components/patterns/password-input';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { copy } from '../copy';
import {
  CONFIRM_EMAIL_RESEND_COOLDOWN_SECONDS,
  markConfirmEmailResendCooldown,
  readConfirmEmailResendUntil,
} from '../lib/confirm-email-resend-cooldown';
import { formatPortError } from '../lib/format-port-error';
import {
  clearPendingEmailConfirmation,
  readPendingEmailConfirmation,
  storePendingEmailConfirmation,
} from '../lib/pending-email-confirmation';
import { usePorts } from '../PortsContext';

export function ForgotPasswordPage() {
  const { auth } = usePorts();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await auth.requestPasswordReset(email);
    setBusy(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    setSent(true);
  }

  return (
    <AuthLayout
      title={copy.auth.forgotTitle}
      lead={copy.auth.forgotLead}
      footer={
        <Link className="text-sm underline" to="/auth/login">
          {copy.auth.backToSignIn}
        </Link>
      }
    >
      <Card variant="outline" className={AUTH_CARD_CLASS}>
        <CardContent className="p-6">
          {sent ? (
            <p className="text-sm">{copy.auth.forgotSent}</p>
          ) : (
            <form className="space-y-5" onSubmit={(e) => void submit(e)}>
              <div>
                <Label htmlFor="forgot-email">{copy.auth.email}</Label>
                <Input
                  id="forgot-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              {error ? <p className="text-destructive text-sm">{error}</p> : null}
              <Button className="w-full" type="submit" disabled={busy}>
                {busy ? copy.auth.sending : copy.auth.sendLink}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}

type ConfirmEmailState =
  | 'loading'
  | 'ready'
  | 'email_editing'
  | 'email_updating'
  | 'link_expired'
  | 'confirmed';

export function ConfirmEmailPage() {
  const { auth } = usePorts();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialEmail = (searchParams.get('email') ?? '').trim().toLowerCase();
  const started = useRef(false);

  const [state, setState] = useState<ConfirmEmailState>('loading');
  const [email, setEmail] = useState(initialEmail);
  const [pending, setPending] = useState(() =>
    readPendingEmailConfirmation(initialEmail || undefined),
  );
  const [emailDraft, setEmailDraft] = useState(initialEmail);
  const [emailPassword, setEmailPassword] = useState('');
  const [emailChangeError, setEmailChangeError] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    void (async () => {
      const redirectResult = await auth.completeEmailConfirmationFromRedirect();
      if (!redirectResult.ok) {
        setState('link_expired');
        return;
      }
      if (redirectResult.data) {
        clearPendingEmailConfirmation();
        setEmail(redirectResult.data.user.email);
        setState('confirmed');
        return;
      }
      if (!initialEmail) {
        setState('link_expired');
        return;
      }
      setState('ready');
      const until = readConfirmEmailResendUntil(initialEmail);
      if (until && until > Date.now()) {
        setCooldown(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
      }
    })();
  }, [auth, initialEmail]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => {
      setCooldown((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setError(null);
    if (!/^\d{6}$/.test(otp.trim()) || !email) return;
    setBusy(true);
    const result = await auth.verifyEmailConfirmationOtp(email, otp.trim());
    setBusy(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    clearPendingEmailConfirmation();
    setState('confirmed');
  }

  async function resend(): Promise<boolean> {
    if (!email || cooldown > 0 || resending) return false;
    setResending(true);
    setResendStatus(null);
    setError(null);
    const result = await auth.resendEmailConfirmation(email);
    setResending(false);
    if (!result.ok) {
      if (result.error.code === 'RATE_LIMITED' || result.error.reason === 'rateLimited') {
        markConfirmEmailResendCooldown(email);
        setCooldown(CONFIRM_EMAIL_RESEND_COOLDOWN_SECONDS);
      }
      setError(formatPortError(result.error));
      return false;
    }
    setResendStatus(copy.auth.confirmResendSent);
    markConfirmEmailResendCooldown(email);
    setCooldown(CONFIRM_EMAIL_RESEND_COOLDOWN_SECONDS);
    return true;
  }

  function showEmailEditor() {
    setEmailDraft(email);
    setEmailPassword('');
    setEmailChangeError(null);
    setState('email_editing');
  }

  function cancelEmailChange() {
    setEmailChangeError(null);
    if (email) {
      setState('ready');
    } else {
      setState('link_expired');
    }
  }

  async function submitEmailChange(e: FormEvent) {
    e.preventDefault();
    const nextEmail = emailDraft.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nextEmail)) {
      setEmailChangeError(copy.auth.emailInvalid);
      return;
    }
    if (pending && emailPassword.length < 8) {
      setEmailChangeError(copy.auth.passwordRequired);
      return;
    }

    setState('email_updating');
    setEmailChangeError(null);
    if (pending) {
      const result = await auth.changePendingSignupEmail({
        userId: pending.userId,
        currentEmail: pending.email,
        newEmail: nextEmail,
        password: emailPassword,
      });
      if (!result.ok) {
        setEmailChangeError(formatPortError(result.error));
        setState('email_editing');
        return;
      }
      setPending(result.data);
      storePendingEmailConfirmation(result.data);
    } else {
      const result = await auth.resendEmailConfirmation(nextEmail);
      if (!result.ok) {
        setEmailChangeError(formatPortError(result.error));
        setState('email_editing');
        return;
      }
    }

    setEmail(nextEmail);
    setEmailPassword('');
    setResendStatus(copy.auth.confirmEmailChanged);
    markConfirmEmailResendCooldown(nextEmail);
    setCooldown(CONFIRM_EMAIL_RESEND_COOLDOWN_SECONDS);
    navigate(`/auth/confirm-email?email=${encodeURIComponent(nextEmail)}`, {
      replace: true,
    });
    setState('ready');
  }

  async function requestFreshLink() {
    if (await resend()) setState('ready');
  }

  function continueAfterConfirmation() {
    navigate('/workspace', { replace: true });
  }

  const title =
    state === 'confirmed'
      ? copy.auth.confirmSuccessTitle
      : state === 'link_expired'
        ? copy.auth.confirmExpiredTitle
        : state === 'email_editing' || state === 'email_updating'
          ? copy.auth.confirmEmailEditTitle
          : copy.auth.confirmTitle;
  const lead =
    state === 'loading'
      ? copy.auth.confirmVerifying
      : state === 'confirmed'
        ? copy.auth.confirmSuccessLead
        : state === 'link_expired'
          ? copy.auth.confirmExpiredLead
          : state === 'email_editing' || state === 'email_updating'
            ? copy.auth.confirmEmailEditLead
            : copy.auth.confirmLead.replace('{{email}}', email);
  const otpError = attempted && !/^\d{6}$/.test(otp.trim())
    ? copy.auth.otpInvalid
    : error;

  return (
    <AuthLayout
      title={title}
      lead={lead}
      footer={
        state === 'ready' ? (
          <p className="text-muted-foreground text-sm">
            {copy.auth.confirmAlreadyConfirmed}{' '}
            <Link className="underline" to="/auth/login">
              {copy.auth.signIn}
            </Link>
          </p>
        ) : undefined
      }
    >
      <Card variant="outline" className={AUTH_CARD_CLASS}>
        <CardContent className="p-6">
          {state === 'loading' ? (
            <p className="text-muted-foreground text-sm" role="status">
              {copy.auth.confirmVerifying}
            </p>
          ) : state === 'confirmed' ? (
            <Button className="w-full" onClick={continueAfterConfirmation}>
              {copy.auth.confirmContinue}
            </Button>
          ) : state === 'link_expired' ? (
            <div className="space-y-3">
              {email ? (
                <Button
                  className="w-full"
                  disabled={resending || cooldown > 0}
                  onClick={() => void requestFreshLink()}
                >
                  {resending
                    ? copy.auth.confirmResending
                    : copy.auth.confirmRequestFreshLink}
                </Button>
              ) : null}
              <Button className="w-full" variant="outline" onClick={showEmailEditor}>
                {copy.auth.confirmChangeEmail}
              </Button>
              {error ? (
                <p className="text-destructive text-sm" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          ) : state === 'email_editing' || state === 'email_updating' ? (
            <form className="space-y-5" onSubmit={(e) => void submitEmailChange(e)}>
              <div>
                <Label htmlFor="confirm-email-edit">{copy.auth.email}</Label>
                <Input
                  id="confirm-email-edit"
                  type="email"
                  autoComplete="email"
                  value={emailDraft}
                  disabled={state === 'email_updating'}
                  onChange={(e) => setEmailDraft(e.target.value)}
                />
              </div>
              {pending ? (
                <div>
                  <Label htmlFor="confirm-email-password">{copy.auth.password}</Label>
                  <PasswordInput
                    id="confirm-email-password"
                    autoComplete="current-password"
                    value={emailPassword}
                    disabled={state === 'email_updating'}
                    onChange={(e) => setEmailPassword(e.target.value)}
                  />
                  <p className="text-muted-foreground mt-1.5 text-sm">
                    {copy.auth.confirmEmailEditPassword}
                  </p>
                </div>
              ) : null}
              {emailChangeError ? (
                <p className="text-destructive text-sm" role="alert">
                  {emailChangeError}
                </p>
              ) : null}
              <Button
                className="w-full"
                type="submit"
                disabled={state === 'email_updating'}
              >
                {state === 'email_updating'
                  ? copy.auth.confirmEmailUpdating
                  : copy.auth.confirmEmailSave}
              </Button>
              <Button
                className="w-full"
                type="button"
                variant="link"
                disabled={state === 'email_updating'}
                onClick={cancelEmailChange}
              >
                {copy.auth.confirmEmailCancel}
              </Button>
            </form>
          ) : (
            <form className="space-y-5" onSubmit={(e) => void submit(e)}>
              <div>
                <Label htmlFor="confirm-otp">{copy.auth.otpLabel}</Label>
                <Input
                  id="confirm-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder={copy.auth.otpPlaceholder}
                  value={otp}
                  aria-invalid={Boolean(otpError)}
                  aria-describedby="confirm-otp-error"
                  onChange={(e) => setOtp(e.target.value)}
                />
                {otpError ? (
                  <p
                    id="confirm-otp-error"
                    className="text-destructive mt-1.5 text-sm"
                    role="alert"
                  >
                    {otpError}
                  </p>
                ) : null}
              </div>
              {resendStatus ? (
                <p className="text-sm leading-6" role="status">
                  {resendStatus}
                </p>
              ) : null}
              <Button className="w-full" type="submit" disabled={busy}>
                {busy ? copy.auth.confirming : copy.auth.confirmSubmit}
              </Button>
              <Button
                type="button"
                className="w-full"
                variant="link"
                disabled={resending || cooldown > 0}
                onClick={() => void resend()}
              >
                {cooldown > 0
                  ? copy.auth.confirmResendCooldown.replace(
                      '{{seconds}}',
                      String(cooldown),
                    )
                  : resending
                    ? copy.auth.confirmResending
                    : copy.auth.confirmResend}
              </Button>
              <Button
                type="button"
                className="w-full"
                variant="link"
                onClick={showEmailEditor}
              >
                {copy.auth.confirmChangeEmail}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const { auth } = usePorts();
  const session = useAuthSession();
  const [finished, setFinished] = useState(false);
  if (finished && !session) return (
    <AuthLayout title={copy.account.passwordSuccess}>
      <Button asChild><Link to="/auth/login">{copy.account.signIn}</Link></Button>
    </AuthLayout>
  );
  if (session === undefined) return <LoadingScreen />;
  return <RecoveryForm key={session?.user.id ?? 'guest'} session={session} auth={auth} done={() => setFinished(true)} />;
}

// Keep input and selected factors scoped to the current identity across tabs.
function RecoveryForm({ session, auth, done }: {
  session: Exclude<ReturnType<typeof useAuthSession>, undefined>;
  auth: ReturnType<typeof usePorts>['auth'];
  done: () => void;
}) {
  const [pendingExit, setPendingExit] = useState<string>();
  const [available, setAvailable] = useState<boolean>();
  useEffect(() => {
    let current = true;
    void auth.isPasswordRecoveryActive().then(result => {
      if (current) setAvailable(result.ok && result.data);
    }).catch(() => { if (current) setAvailable(false); });
    return () => { current = false; };
  }, [auth, session]);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await auth.updatePassword(password);
      if (result.ok) {
        setPassword('');
        done();
      } else if (result.error.reason === 'passwordChangedSignOutFailed') {
        setPassword('');
        setPendingExit(session?.user.id);
      } else {
        setError(formatPortError(result.error));
      }
    } catch {
      setError(copy.account.accountUnavailable);
    } finally {
      setBusy(false);
    }
  }

  async function finishExit() {
    if (busy || !pendingExit || session?.user.id !== pendingExit) return;
    setBusy(true);
    try {
      const result = await auth.signOut('global');
      if (result.ok) done();
      else setError(copy.account.localSignOutError);
    } catch {
      setError(copy.account.localSignOutError);
    } finally {
      setBusy(false);
    }
  }

  if (pendingExit && session?.user.id === pendingExit) return (
    <AuthLayout title={copy.account.passwordChanged} lead={copy.account.passwordExitPending}>
      <Button disabled={busy} onClick={() => void finishExit()}>{copy.account.passwordExitRetry}</Button>
      {error && <p role="alert" className="text-destructive mt-3 text-sm">{error}</p>}
    </AuthLayout>
  );
  if (available === undefined) return <LoadingScreen />;
  if (!available) return (
    <AuthLayout title={copy.auth.resetTitle} lead={copy.account.passwordExpired}>
      <Button asChild><Link to={passwordRecoveryDestination(!!session)}>{copy.account.passwordNewLink}</Link></Button>
    </AuthLayout>
  );
  if (session?.pendingFactors) return <AuthenticatorChallenge key={JSON.stringify(session.pendingFactors.map(f => f.id))} factors={session.pendingFactors} />;
  return (
    <AuthLayout title={copy.auth.resetTitle} lead={copy.auth.resetLead}>
      <Card variant="outline" className={AUTH_CARD_CLASS}>
        <CardContent className="p-6">
          <form className="space-y-5" onSubmit={(e) => void submit(e)}>
            <div>
              <Label htmlFor="new-password">{copy.auth.password}</Label>
              <PasswordInput
                id="new-password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error ? <p className="text-destructive text-sm">{error}</p> : null}
            <Button className="w-full" type="submit" disabled={busy}>
              {copy.auth.updatePassword}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
