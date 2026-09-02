import { FormEvent, useEffect, useState } from 'react';
import type { OrganizationMember } from '@oequ/ports';
import { formatMemberDisplayLabel, formatOrgRole } from '@oequ/ports';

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
import { useAuthSession, useOrganizations } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';

export function WorkspaceSettingsMembersPage() {
  const { org } = usePorts();
  const session = useAuthSession();
  const { active } = useOrganizations();
  const [members, setMembers] = useState<readonly OrganizationMember[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('member');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const canManage =
    session?.claims.org?.role === 'owner' ||
    session?.claims.org?.role === 'admin';

  async function reload(organizationId: string) {
    const result = await org.getMembers(organizationId);
    if (result.ok) {
      setMembers(result.data);
    } else {
      setError(formatPortError(result.error));
    }
  }

  useEffect(() => {
    if (!active) {
      setMembers([]);
      return;
    }
    void reload(active.id);
  }, [active?.id, org]);

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!active) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await org.inviteMember(active.id, { email, role });
    setPending(false);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    setEmail('');
    await reload(active.id);
  }

  async function remove(member: OrganizationMember) {
    if (!active) {
      return;
    }
    setBusyId(member.userId);
    setError(null);
    const result =
      member.status === 'invited'
        ? await org.revokeInvitation(active.id, member.userId)
        : await org.removeMember(active.id, member.userId);
    setBusyId(null);
    if (!result.ok) {
      setError(formatPortError(result.error));
      return;
    }
    await reload(active.id);
  }

  if (!active) {
    return (
      <p className="text-muted-foreground text-sm">
        Select a workspace to manage members.
      </p>
    );
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          People with access to {active.name}.
        </p>
      </div>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Invite</CardTitle>
            <CardDescription>
              Pending invites count toward the seat cap.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(event) => void invite(event)}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <Label htmlFor="invite-email">Email</Label>
                <Input
                  id="invite-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={AUTH_INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invite-role">Role</Label>
                <select
                  id="invite-role"
                  className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value === 'admin' ? 'admin' : 'member')
                  }
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <Button type="submit" disabled={pending}>
                {pending ? 'Inviting…' : 'Invite'}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">People</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y">
            {members.map((member) => (
              <li
                key={`${member.userId}-${member.email}`}
                className="flex items-center justify-between gap-3 px-6 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {formatMemberDisplayLabel(member)}
                  </p>
                  <p className="text-muted-foreground truncate text-xs">
                    {member.email} · {formatOrgRole(member.role)} ·{' '}
                    {member.status}
                  </p>
                </div>
                {canManage && member.role !== 'owner' ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyId === member.userId}
                    onClick={() => void remove(member)}
                  >
                    {member.status === 'invited' ? 'Revoke' : 'Remove'}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
