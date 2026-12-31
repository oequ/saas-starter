import { useEffect, useState, type FormEvent } from 'react';
import { PageHeader, SETTINGS_PAGE_CLASS } from '../components/patterns/page-header';
import { SettingsCard, SettingsCardStatus } from '../components/patterns/settings-card';
import { useSaveState } from '../components/patterns/use-save-state';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { copy } from '../copy';
import { SETTINGS_FORM_FIELD_CLASS } from '../lib/settings-layout';
import { useAuthSession } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';

export function AccountProfilePage() {
  const { auth } = usePorts();
  const session = useAuthSession();
  const [name, setName] = useState(session?.user.displayName ?? '');
  const [savedName, setSavedName] = useState(session?.user.displayName ?? '');

  useEffect(() => {
    const next = session?.user.displayName ?? '';
    setName(next);
    setSavedName(next);
  }, [session?.user.displayName]);

  const trimmed = name.trim();
  const isValid = trimmed.length >= 2 && trimmed.length <= 64;
  const isDirty = trimmed !== savedName.trim();
  const { saving, saved, error, canSave, run } = useSaveState(isDirty, isValid);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) {
      return;
    }
    const result = await run(() => auth.updateProfile({ displayName: trimmed }));
    if (result.ok) {
      setSavedName(trimmed);
    }
  }

  return (
    <div className={SETTINGS_PAGE_CLASS}>
      <PageHeader title={copy.account.profileTitle} />
      <SettingsCard
        title={copy.account.publicTitle}
        titleId="display-name-title"
        lead={copy.account.publicLead}
        onSubmit={(e) => void onSubmit(e)}
        footer={
          <SettingsCardStatus
            error={error}
            saved={saved}
            savedText={copy.account.displayNameSaved}
            hint={copy.account.displayNameHint}
          />
        }
        action={
          <Button type="submit" disabled={!canSave}>
            {saving ? copy.common.saving : copy.account.save}
          </Button>
        }
      >
        <div className={SETTINGS_FORM_FIELD_CLASS}>
          <Label htmlFor="display-name" className="sr-only mb-0">
            {copy.account.displayName}
          </Label>
          <Input
            id="display-name"
            aria-labelledby="display-name-title"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
          />
          {isDirty && !isValid ? (
            <p className="text-destructive mt-2 text-sm">
              {copy.account.displayNameInvalid}
            </p>
          ) : null}
        </div>
      </SettingsCard>
      <SettingsCard
        title={copy.account.emailTitle}
        lead={copy.account.emailLead}
        footer={
          <p className="text-muted-foreground">{copy.account.emailHint}</p>
        }
      >
        <div className={SETTINGS_FORM_FIELD_CLASS}>
          <Input
            id="account-email"
            type="email"
            value={session?.user.email ?? ''}
            disabled
            aria-readonly="true"
          />
        </div>
      </SettingsCard>
    </div>
  );
}
