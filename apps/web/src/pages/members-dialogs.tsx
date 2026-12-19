import { useEffect, useState, type FormEvent } from 'react';
import type { InviteMemberInput, OrganizationMember } from '@gorecore/ports';

import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { copy } from '../copy';
import { SETTINGS_DIALOG_CONTENT_CLASS } from '../lib/settings-layout';
import { cn } from '../lib/utils';

export function memberLabel(member: OrganizationMember): string {
  const name = member.displayName?.trim();
  if (name) {
    return name;
  }
  return member.email.trim() || '—';
}

export function InviteMemberDialog({
  open,
  inviting,
  seatsExhausted,
  onOpenChange,
  onSubmit,
  onUpgrade,
}: {
  open: boolean;
  inviting: boolean;
  seatsExhausted: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: InviteMemberInput) => void;
  onUpgrade: () => void;
}) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('member');
  const [attempted, setAttempted] = useState(false);

  function reset() {
    setEmail('');
    setRole('member');
    setAttempted(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    const trimmed = email.trim();
    if (!trimmed.includes('@') || seatsExhausted) {
      return;
    }
    onSubmit({ email: trimmed, role });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className={cn(SETTINGS_DIALOG_CONTENT_CLASS, 'gap-4')}>
        <DialogHeader>
          <DialogTitle>{copy.members.inviteTitle}</DialogTitle>
          <DialogDescription>{copy.members.inviteDescription}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <div>
            <Label htmlFor="invite-email">{copy.members.email}</Label>
            <Input
              id="invite-email"
              type="email"
              autoComplete="email"
              placeholder={copy.members.emailPlaceholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {attempted && !email.trim().includes('@') ? (
              <p className="text-destructive mt-1.5 text-sm">
                {copy.members.emailInvalid}
              </p>
            ) : null}
          </div>
          <div>
            <Label htmlFor="invite-role-trigger">{copy.members.columnRole}</Label>
            <Select
              value={role}
              onValueChange={(value) => setRole(value as 'admin' | 'member')}
            >
              <SelectTrigger id="invite-role-trigger" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">
                  <span className="flex flex-col items-start gap-0.5 text-start">
                    <span>{copy.members.roleMember}</span>
                    <span className="text-muted-foreground text-xs font-normal">
                      {copy.members.roleMemberDescription}
                    </span>
                  </span>
                </SelectItem>
                <SelectItem value="admin">
                  <span className="flex flex-col items-start gap-0.5 text-start">
                    <span>{copy.members.roleAdmin}</span>
                    <span className="text-muted-foreground text-xs font-normal">
                      {copy.members.roleAdminDescription}
                    </span>
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          {seatsExhausted ? (
            <p className="text-destructive text-sm" role="alert">
              {copy.members.seatsExhausted}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              {copy.common.cancel}
            </Button>
            {seatsExhausted ? (
              <Button type="button" onClick={onUpgrade}>
                {copy.members.changePlan}
              </Button>
            ) : (
              <Button type="submit" disabled={inviting}>
                {inviting ? copy.members.inviting : copy.members.inviteSubmit}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ChangeMemberRoleDialog({
  open,
  memberName,
  currentRole,
  saving,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  memberName: string;
  currentRole: 'admin' | 'member';
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (role: 'admin' | 'member') => void;
}) {
  const [role, setRole] = useState<'admin' | 'member'>(currentRole);

  useEffect(() => {
    if (open) {
      setRole(currentRole);
    }
  }, [open, currentRole]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SETTINGS_DIALOG_CONTENT_CLASS, 'gap-4')}>
        <DialogHeader>
          <DialogTitle>{copy.members.changeRoleTitle}</DialogTitle>
          <DialogDescription>
            {copy.members.changeRoleDescription.replace('{{name}}', memberName)}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(role);
          }}
        >
          <div>
            <Label htmlFor="change-role-trigger">{copy.members.columnRole}</Label>
            <Select
              value={role}
              onValueChange={(value) => setRole(value as 'admin' | 'member')}
            >
              <SelectTrigger id="change-role-trigger" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">{copy.members.roleMember}</SelectItem>
                <SelectItem value="admin">{copy.members.roleAdmin}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              {copy.common.cancel}
            </Button>
            <Button type="submit" disabled={saving || role === currentRole}>
              {saving
                ? copy.members.changeRoleSaving
                : copy.members.changeRoleSave}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MemberActionDialog({
  open,
  mode,
  memberName,
  busy,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  mode: 'remove' | 'revoke';
  memberName: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const revoke = mode === 'revoke';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SETTINGS_DIALOG_CONTENT_CLASS, 'gap-4')}>
        <DialogHeader>
          <DialogTitle className="text-destructive">
            {revoke ? copy.members.revokeTitle : copy.members.removeTitle}
          </DialogTitle>
          <DialogDescription>
            {(revoke
              ? copy.members.revokeDescription
              : copy.members.removeDescription
            ).replace('{{name}}', memberName)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
          >
            {copy.common.cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy
              ? revoke
                ? copy.members.revoking
                : copy.members.removing
              : revoke
                ? copy.members.revokeSubmit
                : copy.members.removeSubmit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
