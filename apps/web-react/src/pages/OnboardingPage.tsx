import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { isValidOrganizationSlug, slugifyOrganizationName } from '@oequ/ports';

import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { AUTH_INPUT_CLASS } from '../components/auth-layout';
import { formatPortError } from '../lib/format-port-error';
import { usePorts } from '../PortsContext';

export function OnboardingPage() {
  const { org } = usePorts();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);

  const nameOk = name.trim().length >= 2 && name.trim().length <= 64;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 64) {
      return;
    }
    const slug = slugifyOrganizationName(trimmed);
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
    navigate('/workspace', { replace: true });
  }

  return (
    <div className="bg-muted/30 flex min-h-svh flex-col items-center justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-lg">
        <p className="text-primary text-sm font-medium tracking-wide uppercase">
          Welcome
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          Create your workspace
        </h1>
        <p className="text-muted-foreground mt-2 mb-8 text-sm leading-6">
          Choose a name for your team. You can invite members after this step.
        </p>
        <Card className="gap-0 overflow-hidden py-0">
          <CardContent className="p-6">
            <form
              className="space-y-4"
              onSubmit={(event) => void onSubmit(event)}
            >
              <div className="space-y-1.5">
                <Label htmlFor="workspace-name">Workspace name</Label>
                <Input
                  id="workspace-name"
                  type="text"
                  autoComplete="organization"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={AUTH_INPUT_CLASS}
                />
                {attempted && !nameOk ? (
                  <p className="text-destructive text-sm">
                    Enter between 2 and 64 characters.
                  </p>
                ) : null}
              </div>
              {error ? (
                <p className="text-destructive text-sm" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={pending}>
                  {pending ? 'Creating…' : 'Create workspace'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
