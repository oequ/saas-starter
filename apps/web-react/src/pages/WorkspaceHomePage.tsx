import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { isValidOrganizationSlug, slugifyOrganizationName } from '@oequ/ports';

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

export function WorkspaceHomePage() {
  const { org } = usePorts();
  const { active } = useOrganizations();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function createWorkspace(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    const slug = slugifyOrganizationName(trimmed);
    if (trimmed.length < 2 || trimmed.length > 64) {
      setError('Enter between 2 and 64 characters.');
      return;
    }
    if (!isValidOrganizationSlug(slug)) {
      setError('Choose a workspace name with at least one letter or number.');
      return;
    }
    setPending(true);
    setError(null);
    const created = await org.createOrganization({ name: trimmed, slug });
    if (!created.ok) {
      setPending(false);
      setError(formatPortError(created.error));
      return;
    }
    const selected = await org.selectOrganization(created.data.slug);
    setPending(false);
    if (!selected.ok) {
      setError(formatPortError(selected.error));
      return;
    }
    setName('');
  }

  const initial = (active?.name.trim().charAt(0) || 'W').toUpperCase();

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start gap-4">
        <span
          className="from-primary/25 via-primary/15 to-muted flex size-16 shrink-0 items-center justify-center rounded-md bg-gradient-to-br text-xl font-semibold tracking-tight"
          aria-hidden="true"
        >
          {initial}
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {active?.name ?? 'Workspace'}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {active
              ? `${active.slug} · invite teammates or update workspace settings.`
              : 'Select a workspace to continue.'}
          </p>
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Members</CardTitle>
            <CardDescription>Invite people to this workspace.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link to="/workspace/settings/members">Open members</Link>
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Settings</CardTitle>
            <CardDescription>Rename the workspace.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link to="/workspace/settings/general">Open settings</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Create another workspace</CardTitle>
          <CardDescription>
            You can switch between workspaces from the header.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(event) => void createWorkspace(event)}
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="new-workspace-name">Workspace name</Label>
              <Input
                id="new-workspace-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={AUTH_INPUT_CLASS}
              />
            </div>
            <Button type="submit" disabled={pending}>
              {pending ? 'Creating…' : 'Create'}
            </Button>
          </form>
          {error ? (
            <p className="text-destructive mt-3 text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
