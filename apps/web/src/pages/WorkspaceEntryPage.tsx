import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { OnboardingDestination } from '@gorecore/ports';

import { useLegalVersions } from '../lib/use-legal-versions';
import { AuthRegistrationConsents } from '../components/patterns/auth-registration-consents';
import { PageHeader } from '../components/patterns/page-header';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import { usePorts } from '../PortsContext';

function slugify(name: string): string {
  const map: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
    и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
    с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  return name
    .toLowerCase()
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function WorkspaceEntryPage() {
  const { onboarding, org } = usePorts();
  const [needsConsent, setNeedsConsent] = useState(false);
  const navigate = useNavigate();
  const [destination, setDestination] =
    useState<OnboardingDestination | null>(null);
  const [resolving, setResolving] = useState(true);
  const [destinationError, setDestinationError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const resolveDestination = useCallback(async () => {
    setResolving(true);
    setDestinationError(null);
    const evidence = await onboarding.getLegalAcceptance();
    if (!evidence.ok || !evidence.data) {
      setResolving(false);
      if (!evidence.ok) setDestinationError(copy.workspace.destinationFailed);
      else setNeedsConsent(true);
      return;
    }
    setNeedsConsent(false);
    const result = await onboarding.resolveDestination();
    if (!result.ok) {
      setResolving(false);
      setDestinationError(copy.workspace.destinationFailed);
      return;
    }

    const next = result.data;
    setDestination(next);
    if (next.kind === 'workspace_required') {
      setResolving(false);
      return;
    }

    if (next.kind === 'membership') {
      const listed = await org.listOrganizations();
      if (!listed.ok) {
        setResolving(false);
        setDestinationError(copy.workspace.destinationFailed);
        return;
      }
      const selected = await org.selectOrganization(next.organizationSlug);
      if (!selected.ok) {
        setResolving(false);
        setDestinationError(copy.workspace.destinationFailed);
        return;
      }
      navigate('/workspace/settings/general', { replace: true });
      return;
    }

    const claimed = await onboarding.claimInvitation(next.invitationId);
    if (!claimed.ok) {
      setResolving(false);
      setDestinationError(copy.workspace.invitationClaimFailed);
      return;
    }
    await org.listOrganizations();
    const selected = await org.selectOrganization(claimed.data.slug);
    if (!selected.ok) {
      setResolving(false);
      setDestinationError(copy.workspace.destinationFailed);
      return;
    }
    navigate('/workspace/settings/general', { replace: true });
  }, [navigate, onboarding, org]);

  useEffect(() => {
    void resolveDestination();
  }, [resolveDestination]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError(copy.workspace.nameInvalid);
      return;
    }
    setBusy(true);
    const result = await org.createOrganization({
      name: trimmed,
      slug: slugify(trimmed) || 'workspace',
    });
    setBusy(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    await org.selectOrganization(result.data.slug);
    navigate('/workspace/settings/general');
  }

  if (needsConsent) return <RenewConsent onAccepted={resolveDestination} />;

  if (resolving || destination?.kind !== 'workspace_required') {
    const status =
      destination?.kind === 'invitation'
        ? copy.workspace.invitationJoining.replace(
            '{{name}}',
            destination.organizationName,
          )
        : copy.workspace.destinationResolving;

    return (
      <div className="mx-auto max-w-md space-y-8">
        <PageHeader title={copy.workspace.destinationTitle} />
        <Card variant="outline">
          <CardContent className="space-y-4 p-6">
            <p
              className={
                destinationError
                  ? 'text-destructive text-sm'
                  : 'text-muted-foreground text-sm'
              }
              role={destinationError ? 'alert' : 'status'}
            >
              {destinationError ?? status}
            </p>
            {destinationError ? (
              <Button type="button" onClick={() => void resolveDestination()}>
                {copy.workspace.destinationRetry}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-8">
      <PageHeader
        title={copy.workspace.createTitle}
        description={copy.workspace.createDescription}
      />
      <Card variant="outline">
        <CardContent className="space-y-4 p-6">
          <form className="space-y-4" onSubmit={(e) => void submit(e)}>
            <div>
              <Label htmlFor="ws-first-name">{copy.workspace.nameLabel}</Label>
              <Input
                id="ws-first-name"
                className="max-w-[300px]"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {error ? <p className="text-destructive text-sm">{error}</p> : null}
            <Button type="submit" disabled={busy}>
              {busy ? copy.workspace.creating : copy.workspace.createSubmit}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function RenewConsent({ onAccepted }: { onAccepted: () => Promise<void> }) {
  const { onboarding } = usePorts();
  const { legalVersions, legalVersionsFailed } = useLegalVersions();
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function accept() {
    if (!terms || !privacy || !legalVersions || busy) return;
    setBusy(true);
    const result = await onboarding.acceptCurrentLegalDocuments(legalVersions);
    if (result.ok) await onAccepted();
    else setError(formatPortError(result.error));
    setBusy(false);
  }
  return (
    <div className="mx-auto max-w-md space-y-8">
      <PageHeader title={copy.workspace.destinationTitle} />
      <Card variant="outline">
        <CardContent className="space-y-4 p-6">
          {!legalVersions && <p role="status">{legalVersionsFailed ? copy.auth.legalUnavailable : copy.auth.legalLoading}</p>}
          <AuthRegistrationConsents idPrefix="onboarding" acceptTerms={terms} acceptPrivacy={privacy}
            onTermsChange={setTerms} onPrivacyChange={setPrivacy} disabled={busy || !legalVersions} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button disabled={busy || !terms || !privacy || !legalVersions} onClick={accept}>
            {copy.auth.continueAction}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
