import { FormEvent, useEffect, useState } from 'react';

import { AUTH_INPUT_CLASS } from '../components/auth-layout';
import { Button } from '../components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { formatPortError } from '../lib/format-port-error';
import { useOrganizations } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';

export function WorkspaceSettingsGeneralPage() {
  const { org } = usePorts();
  const { active } = useOrganizations();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (active) {
      setName(active.name);
    }
  }, [active?.id, active?.name]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!active) {
      return;
    }
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 64) {
      setError('Enter between 2 and 64 characters.');
      return;
    }
    setPending(true);
    setError(null);
    setStatus(null);
    const result = await org.update(active.id, { name: trimmed });
    setPending(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    setStatus('Workspace name saved.');
  }

  if (!active) {
    return (
      <p className="text-muted-foreground text-sm">
        Select a workspace to edit settings.
      </p>
    );
  }

  return (
    <div className="max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">General</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Workspace URL: {active.slug}
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Workspace name</CardTitle>
          <CardDescription>
            Shown in the switcher and on the home page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(event) => void onSubmit(event)}
          >
            <div className="space-y-1.5">
              <Label htmlFor="settings-workspace-name">Name</Label>
              <Input
                id="settings-workspace-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
            </div>
            {error ? (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            ) : null}
            {status ? (
              <p className="text-muted-foreground text-sm" role="status">
                {status}
              </p>
            ) : null}
            <Button type="submit" disabled={pending || name.trim() === active.name}>
              {pending ? 'Saving…' : 'Save'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
