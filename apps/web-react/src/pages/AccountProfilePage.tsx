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
import { useAuthSession } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';

export function AccountProfilePage() {
  const { auth } = usePorts();
  const session = useAuthSession();
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (session?.user) {
      setDisplayName(session.user.displayName ?? '');
    }
  }, [session?.user.id, session?.user.displayName]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2 || trimmed.length > 64) {
      setError('Enter between 2 and 64 characters.');
      return;
    }
    setPending(true);
    setError(null);
    setStatus(null);
    const result = await auth.updateProfile({ displayName: trimmed });
    setPending(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    setStatus('Profile saved.');
  }

  return (
    <div className="max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {session?.user.email ?? '—'}
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Display name</CardTitle>
          <CardDescription>Shown to teammates in this product.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(event) => void onSubmit(event)}
          >
            <div className="space-y-1.5">
              <Label htmlFor="profile-display-name">Name</Label>
              <Input
                id="profile-display-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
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
            <Button type="submit" disabled={pending}>
              {pending ? 'Saving…' : 'Save'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
