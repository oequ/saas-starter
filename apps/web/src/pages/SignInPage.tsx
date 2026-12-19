import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { DEMO_AUTH_EMAIL } from '@gorecore/ports';

import { AuthLegalFooter, AuthLayout, AUTH_CARD_CLASS } from '../components/auth-layout';
import { AuthRegistrationConsents } from '../components/patterns/auth-registration-consents';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import { safeReturnUrl } from '../lib/safe-return-url';
import { resolvePortsMode } from '../ports/create-web-ports';
import { useLegalVersions } from '../lib/use-legal-versions';
import { usePorts } from '../PortsContext';

/** One email flow for sign-in and first-time account creation. No provider SDK in UI. */
export function SignInPage() {
  const { auth } = usePorts();
  const { legalVersions, legalVersionsFailed } = useLegalVersions();
  const navigate = useNavigate();
  const location = useLocation();
  const mock = resolvePortsMode() === 'mock';
  const [email, setEmail] = useState(mock ? DEMO_AUTH_EMAIL : '');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [lastSentTo, setLastSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const resendUntil = useRef(new Map<string, number>());
  const emailKey = (sentTo ?? email).trim().toLowerCase();

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (!mock || !sentTo) return;
    const notification = toast.info(null, { description: copy.auth.emailOtpDemo, duration: 10_000 });
    return () => { toast.dismiss(notification); };
  }, [mock, sentTo]);

  useEffect(() => {
    const update = () => setSeconds(Math.max(0, Math.ceil(((resendUntil.current.get(emailKey) ?? 0) - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [emailKey, sentTo]);

  function markSent(address: string) {
    resendUntil.current.set(address.toLowerCase(), Date.now() + 60_000);
    setSeconds(60);
  }

  async function requestCode(resend = false) {
    const address = (resend ? sentTo ?? email : email).trim();
    if (busyRef.current || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return;
    if (!legalVersions) return;
    if (!acceptTerms || !acceptPrivacy) {
      setError(copy.auth.acceptRequired);
      return;
    }
    if ((resendUntil.current.get(address.toLowerCase()) ?? 0) > Date.now()) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await auth.requestEmailOtp({
        email: address,
        createAccount: true,
        legalDocumentVersions: legalVersions,
        acceptTerms,
        acceptPrivacy,
      });
      if (!alive.current) return;
      if (!result.ok) {
        if (result.error.code === 'RATE_LIMITED') markSent(address);
        setError(formatPortError(result.error));
        return;
      }
      markSent(address);
      setSentTo(address);
      setLastSentTo(address);
      setCode('');
      if (resend) setNotice(copy.auth.confirmResendSent);
    } catch {
      if (alive.current) setError(copy.auth.emailOtpUnavailable);
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || !sentTo || !/^\d{6}$/.test(code)) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await auth.verifyEmailOtp({ email: sentTo, code });
      if (!alive.current) return;
      if (!result.ok) {
        setError(formatPortError(result.error));
        return;
      }
      navigate(safeReturnUrl(new URLSearchParams(location.search).get('returnUrl')), { replace: true });
    } catch {
      if (alive.current) setError(copy.auth.emailOtpUnavailable);
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  return (
    <AuthLayout
      title={sentTo ? copy.auth.emailCodeTitle : copy.auth.emailContinueTitle}
      lead={sentTo ? copy.auth.emailCodeLead.replace('{{email}}', sentTo) : copy.auth.emailContinueLead}
      footer={
        <>
          <AuthLegalFooter />
          <Link className="text-sm underline" to={`/auth/login/password${location.search}`}>
            {copy.auth.usePassword}
          </Link>
        </>
      }
    >
      <Card variant="outline" className={AUTH_CARD_CLASS}>
        <CardContent className="p-6">
          {sentTo ? (
            <form className="space-y-5" onSubmit={(event) => void verifyCode(event)} aria-busy={busy}>
              <div>
                <Label htmlFor="email-login-code">{copy.auth.otpLabel}</Label>
                <Input
                  key={sentTo}
                  id="email-login-code"
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  disabled={busy}
                  placeholder={copy.auth.otpPlaceholder}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'email-otp-error' : undefined}
                  onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); }}
                />
              </div>
              {error ? <p id="email-otp-error" role="alert" className="text-destructive text-sm">{error}</p> : null}
              {notice ? <p role="status" className="text-muted-foreground text-sm">{notice}</p> : null}
              <div className="flex flex-col gap-2">
                <Button className="w-full" type="submit" disabled={busy || code.length !== 6}>
                  {busy ? copy.auth.confirming : copy.auth.continueAction}
                </Button>
                <Button type="button" variant="ghost" disabled={busy || seconds > 0} onClick={() => void requestCode(true)}>
                  {seconds > 0 ? copy.auth.confirmResendCooldown.replace('{{seconds}}', String(seconds)) : copy.auth.confirmResend}
                </Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => { setSentTo(null); setCode(''); setError(null); setNotice(null); }}>
                  {copy.auth.changeEmail}
                </Button>
              </div>
            </form>
          ) : (
            <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); void requestCode(); }} aria-busy={busy}>
              <div>
                <Label htmlFor="email-login-address">{copy.auth.email}</Label>
                <Input
                  id="email-login-address"
                  type="email"
                  autoFocus
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  disabled={busy}
                  placeholder={copy.auth.emailPlaceholder}
                  value={email}
                  aria-describedby={error ? 'email-otp-error' : undefined}
                  onChange={(event) => { setEmail(event.target.value); setError(null); }}
                />
              </div>
              {!legalVersions && <p role="status">{legalVersionsFailed ? copy.auth.legalUnavailable : copy.auth.legalLoading}</p>}
              <AuthRegistrationConsents
                idPrefix="email-login"
                acceptTerms={acceptTerms}
                acceptPrivacy={acceptPrivacy}
                onTermsChange={setAcceptTerms}
                onPrivacyChange={setAcceptPrivacy}
                disabled={busy || !legalVersions}
              />
              {error ? <p id="email-otp-error" role="alert" className="text-destructive text-sm">{error}</p> : null}
              <div className="flex flex-col gap-2">
                <Button className="w-full" type="submit" disabled={busy || !legalVersions || !validEmail || !acceptTerms || !acceptPrivacy || seconds > 0}>
                  {busy ? copy.auth.sending : seconds > 0 ? copy.auth.confirmResendCooldown.replace('{{seconds}}', String(seconds)) : copy.auth.continueAction}
                </Button>
                {lastSentTo?.toLowerCase() === email.trim().toLowerCase() ? (
                  <Button className="w-full" type="button" variant="ghost" disabled={busy || !acceptTerms || !acceptPrivacy} onClick={() => { setSentTo(lastSentTo); setError(null); setNotice(null); }}>
                    {copy.auth.returnToEmailCode}
                  </Button>
                ) : null}
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
