import { useEffect, useState, type FormEvent } from 'react';

import {
  PageHeader,
  SETTINGS_PAGE_CLASS,
} from '../components/patterns/page-header';
import { SettingsCard, SettingsCardStatus } from '../components/patterns/settings-card';
import { useSaveState } from '../components/patterns/use-save-state';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { copy } from '../copy';
import { SETTINGS_FORM_FIELD_CLASS } from '../lib/settings-layout';
import { useOrganizations } from '../lib/use-port-streams';
import { cn } from '../lib/utils';
import { usePorts } from '../PortsContext';

export function GeneralSettingsPage() {
  const { org } = usePorts();
  const { active } = useOrganizations();
  const [name, setName] = useState(active?.name ?? '');
  const [savedName, setSavedName] = useState(active?.name ?? '');

  useEffect(() => {
    const next = active?.name ?? '';
    setName(next);
    setSavedName(next);
  }, [active?.name]);

  const trimmed = name.trim();
  const lengthError =
    trimmed.length > 64 ? 'max' : trimmed.length < 2 ? 'min' : null;
  const isDirty = trimmed !== savedName.trim();
  const { saving, saved, error, canSave, run } = useSaveState(
    isDirty,
    lengthError === null && Boolean(active),
  );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!active || !canSave) {
      return;
    }
    const result = await run(() => org.update(active.id, { name: trimmed }));
    if (result.ok) {
      setSavedName(trimmed);
    }
  }

  return (
    <div className={SETTINGS_PAGE_CLASS}>
      <PageHeader title={copy.general.title} />
      <SettingsCard
        title={copy.general.nameTitle}
        titleId="org-name-title"
        lead={copy.general.nameLead}
        onSubmit={(e) => void onSubmit(e)}
        footer={
          <SettingsCardStatus
            error={error}
            saved={saved}
            savedText={copy.general.nameSaved}
            hint={copy.general.nameHint}
          />
        }
        action={
          <Button type="submit" disabled={!canSave}>
            {saving ? copy.general.saving : copy.general.save}
          </Button>
        }
      >
        <div className={SETTINGS_FORM_FIELD_CLASS}>
          <Input
            id="ws-name"
            aria-labelledby="org-name-title"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="organization"
          />
          {isDirty && lengthError === 'max' ? (
            <p className="text-destructive mt-2 text-sm">{copy.general.nameMaxLength}</p>
          ) : null}
          {isDirty && lengthError === 'min' ? (
            <p className="text-destructive mt-2 text-sm">{copy.general.nameMinLength}</p>
          ) : null}
        </div>
      </SettingsCard>
      <SettingsCard
        title={copy.general.slugTitle}
        lead={copy.general.slugLead}
        footer={
          <p className="text-muted-foreground">{copy.general.slugHint}</p>
        }
      >
        <p className={cn(SETTINGS_FORM_FIELD_CLASS, 'font-mono text-sm')}>
          {active?.slug ?? '—'}
        </p>
      </SettingsCard>
    </div>
  );
}
