import { useEffect, useMemo, useState } from 'react';
import {
  isBillingPaymentBlocked,
  isBillingSeatsExhausted,
  type InviteMemberInput,
  type OrganizationMember,
  type OrgRole,
} from '@gorecore/ports';
import { Ellipsis, Users } from 'lucide-react';
import { toast } from 'sonner';

import { OperationalToolbar } from '../components/patterns/operational-toolbar';
import {
  OPERATIONAL_LIST_PAGE_CLASS,
  PageHeader,
} from '../components/patterns/page-header';
import { openPaywall } from '../components/shell-layout';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '../components/ui/empty';
import { Input } from '../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { copy } from '../copy';
import { formatPortError } from '../lib/format-port-error';
import {
  formatMemberStatus,
  formatOrgRole,
} from '../lib/format-workspace-labels';
import { useBillingSummary, useOrganizations } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';
import {
  ChangeMemberRoleDialog,
  InviteMemberDialog,
  MemberActionDialog,
  memberLabel,
} from './members-dialogs';

type RoleFilter = 'all' | OrgRole;

function memberStatusBadge(status: OrganizationMember['status']): {
  variant: 'outline' | 'destructive';
  className: string;
} {
  switch (status) {
    case 'invited':
      return {
        variant: 'outline',
        className:
          'leading-none py-0 border-ring bg-muted text-muted-foreground',
      };
    case 'suspended':
      return { variant: 'destructive', className: 'leading-none py-0' };
    default:
      return {
        variant: 'outline',
        className:
          'leading-none py-0 border-primary/25 bg-primary/10 dark:bg-secondary',
      };
  }
}

export function MembersPage() {
  const { org } = usePorts();
  const { active } = useOrganizations();
  const summary = useBillingSummary(active?.id);
  const [members, setMembers] = useState<readonly OrganizationMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [roleTarget, setRoleTarget] = useState<OrganizationMember | null>(null);
  const [changingRole, setChangingRole] = useState(false);
  const [actionTarget, setActionTarget] = useState<OrganizationMember | null>(
    null,
  );
  const [actionBusy, setActionBusy] = useState(false);

  const paymentBlocked = isBillingPaymentBlocked(summary);
  const seatsExhausted = summary ? isBillingSeatsExhausted(summary) : false;

  async function reload(options?: { silent?: boolean }) {
    if (!active) {
      return;
    }
    if (!options?.silent) {
      setLoading(true);
    }
    const result = await org.getMembers(active.id);
    setLoading(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    setMembers(result.data);
  }

  useEffect(() => {
    void reload();
  }, [active?.id]);

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((member) => {
      if (roleFilter !== 'all' && member.role !== roleFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      const name = member.displayName?.toLowerCase() ?? '';
      return name.includes(q) || member.email.toLowerCase().includes(q);
    });
  }, [members, query, roleFilter]);

  function openInvite() {
    if (paymentBlocked) {
      return;
    }
    setInviteOpen(true);
  }

  async function onInvite(input: InviteMemberInput) {
    if (!active || inviting) {
      return;
    }
    setInviting(true);
    const result = await org.inviteMember(active.id, input);
    setInviting(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    setInviteOpen(false);
    toast.success(
      copy.members.toastInvited.replace('{{email}}', input.email.trim()),
    );
    await reload({ silent: true });
  }

  async function onChangeRole(role: 'admin' | 'member') {
    if (!active || !roleTarget || changingRole) {
      return;
    }
    setChangingRole(true);
    const result = await org.updateMemberRole(active.id, roleTarget.userId, {
      role,
    });
    setChangingRole(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    const name = memberLabel(roleTarget);
    setRoleTarget(null);
    toast.success(
      copy.members.toastRoleChanged
        .replace('{{name}}', name)
        .replace('{{role}}', formatOrgRole(role)),
    );
    await reload({ silent: true });
  }

  async function confirmAction() {
    if (!active || !actionTarget || actionBusy) {
      return;
    }
    setActionBusy(true);
    const name = memberLabel(actionTarget);
    const result =
      actionTarget.status === 'invited'
        ? await org.revokeInvitation(active.id, actionTarget.userId)
        : await org.removeMember(active.id, actionTarget.userId);
    setActionBusy(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    const invited = actionTarget.status === 'invited';
    setActionTarget(null);
    toast.success(
      invited
        ? copy.members.toastRevoked.replace('{{name}}', name)
        : copy.members.toastRemoved.replace('{{name}}', name),
    );
    await reload({ silent: true });
  }

  return (
    <div className={OPERATIONAL_LIST_PAGE_CLASS}>
      <PageHeader title={copy.members.title} />

      <OperationalToolbar
        search={
          <Input
            type="search"
            value={query}
            placeholder={copy.common.searchPlaceholder}
            className="ps-9"
            onChange={(e) => setQuery(e.target.value)}
          />
        }
        filters={
          <Select
            value={roleFilter}
            onValueChange={(value) => setRoleFilter(value as RoleFilter)}
          >
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{copy.members.filterAll}</SelectItem>
              <SelectItem value="owner">{copy.members.roleOwner}</SelectItem>
              <SelectItem value="admin">{copy.members.roleAdmin}</SelectItem>
              <SelectItem value="member">{copy.members.roleMember}</SelectItem>
            </SelectContent>
          </Select>
        }
        actions={
          <Button type="button" disabled={paymentBlocked} onClick={openInvite}>
            {copy.members.invite}
          </Button>
        }
      />

      {paymentBlocked ? (
        <p className="text-destructive text-sm" role="alert">
          {copy.members.paymentBlockedHint}
        </p>
      ) : null}

      {loading ? (
        <div
          className="border-border text-muted-foreground flex min-h-[280px] items-center justify-center rounded-md border text-sm"
          role="status"
        >
          {copy.members.loading}
        </div>
      ) : members.length === 0 ? (
        <Empty className="border-border min-h-[280px]">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Users aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{copy.members.emptyTitle}</EmptyTitle>
            <EmptyDescription>{copy.members.emptyDescription}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              disabled={paymentBlocked}
              onClick={openInvite}
            >
              {copy.members.invite}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="border-border rounded-md border">
          <Table>
            <TableHeader>
              <TableRow className="text-muted-foreground text-xs">
                <TableHead className="px-4">
                  {copy.members.columnMember}
                </TableHead>
                <TableHead className="hidden px-4 sm:table-cell">
                  {copy.members.columnRole}
                </TableHead>
                <TableHead className="px-4">
                  {copy.members.columnStatus}
                </TableHead>
                <TableHead className="w-12 px-2 text-end">
                  <span className="sr-only">{copy.members.actions}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredMembers.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={4}
                    className="text-muted-foreground px-4 py-10 text-center whitespace-normal"
                  >
                    {copy.members.noFilterMatch}
                  </TableCell>
                </TableRow>
              ) : (
                filteredMembers.map((member) => {
                  const name = memberLabel(member);
                  const statusBadge = memberStatusBadge(member.status);
                  return (
                    <TableRow key={member.userId}>
                      <TableCell className="px-4 py-3 whitespace-normal">
                        <div className="flex items-center gap-2">
                          <span className="bg-primary/10 text-primary grid size-7 shrink-0 place-content-center rounded-md">
                            <Users className="size-3.5" aria-hidden />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{name}</p>
                            {member.displayName && member.email ? (
                              <p className="text-muted-foreground truncate text-xs">
                                {member.email}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden px-4 py-3 sm:table-cell">
                        {formatOrgRole(member.role)}
                      </TableCell>
                      <TableCell className="px-4 py-3">
                        <Badge
                          variant={statusBadge.variant}
                          className={statusBadge.className}
                        >
                          {formatMemberStatus(member.status)}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-2 py-3 text-end">
                        {member.role === 'owner' ? null : (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-8"
                                aria-label={copy.members.actionsFor.replace(
                                  '{{name}}',
                                  name,
                                )}
                              >
                                <Ellipsis className="size-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-44">
                              {member.status === 'invited' ? (
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onClick={() => setActionTarget(member)}
                                >
                                  {copy.members.revoke}
                                </DropdownMenuItem>
                              ) : (
                                <>
                                  <DropdownMenuItem
                                    onClick={() => setRoleTarget(member)}
                                  >
                                    {copy.members.changeRole}
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    className="text-destructive focus:text-destructive"
                                    onClick={() => setActionTarget(member)}
                                  >
                                    {copy.members.remove}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <InviteMemberDialog
        open={inviteOpen}
        inviting={inviting}
        seatsExhausted={seatsExhausted}
        onOpenChange={setInviteOpen}
        onSubmit={(input) => void onInvite(input)}
        onUpgrade={() => {
          setInviteOpen(false);
          openPaywall();
        }}
      />
      <ChangeMemberRoleDialog
        open={roleTarget != null && roleTarget.role !== 'owner'}
        memberName={roleTarget ? memberLabel(roleTarget) : ''}
        currentRole={
          roleTarget?.role === 'admin' ? 'admin' : 'member'
        }
        saving={changingRole}
        onOpenChange={(open) => {
          if (!open) {
            setRoleTarget(null);
          }
        }}
        onSubmit={(role) => void onChangeRole(role)}
      />
      <MemberActionDialog
        open={actionTarget != null}
        mode={actionTarget?.status === 'invited' ? 'revoke' : 'remove'}
        memberName={actionTarget ? memberLabel(actionTarget) : ''}
        busy={actionBusy}
        onOpenChange={(open) => {
          if (!open) {
            setActionTarget(null);
          }
        }}
        onConfirm={() => void confirmAction()}
      />
    </div>
  );
}
