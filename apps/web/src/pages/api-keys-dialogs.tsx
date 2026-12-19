import { useState, type FormEvent } from 'react';
import type { ApiKeyPermission, CreateApiKeyInput } from '@gorecore/ports';

import { toast } from 'sonner';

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

export function permissionLabel(permission: ApiKeyPermission): string {
  return permission === 'full_access'
    ? copy.apiKeys.permissionFull
    : copy.apiKeys.permissionSending;
}

export function CreateApiKeyDialog({
  open,
  creating,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  creating: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: CreateApiKeyInput) => void;
}) {
  const [name, setName] = useState('');
  const [permission, setPermission] =
    useState<ApiKeyPermission>('full_access');
  const [attempted, setAttempted] = useState(false);

  function reset() {
    setName('');
    setPermission('full_access');
    setAttempted(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) {
      return;
    }
    onSubmit({
      name: trimmed,
      permission,
      domainScope: 'all_domains',
    });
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
          <DialogTitle>{copy.apiKeys.createDialogTitle}</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <div>
            <Label htmlFor="api-key-name">{copy.apiKeys.nameLabel}</Label>
            <Input
              id="api-key-name"
              value={name}
              autoComplete="off"
              placeholder={copy.apiKeys.namePlaceholder}
              onChange={(e) => setName(e.target.value)}
            />
            {attempted && !name.trim() ? (
              <p className="text-destructive mt-1.5 text-sm">
                {copy.apiKeys.nameRequired}
              </p>
            ) : null}
          </div>
          <div>
            <Label htmlFor="api-key-permission-trigger">
              {copy.apiKeys.permissionLabel}
            </Label>
            <Select
              value={permission}
              onValueChange={(value) =>
                setPermission(value as ApiKeyPermission)
              }
            >
              <SelectTrigger id="api-key-permission-trigger" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="full_access">
                  {copy.apiKeys.permissionFull}
                </SelectItem>
                <SelectItem value="sending_access">
                  {copy.apiKeys.permissionSending}
                </SelectItem>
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
            <Button type="submit" disabled={creating}>
              {creating ? copy.apiKeys.adding : copy.apiKeys.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RevokeApiKeyDialog({
  open,
  keyName,
  revoking,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  keyName: string;
  revoking: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SETTINGS_DIALOG_CONTENT_CLASS, 'gap-4')}>
        <DialogHeader>
          <DialogTitle className="text-destructive">
            {copy.apiKeys.revokeTitle}
          </DialogTitle>
          <DialogDescription>
            {copy.apiKeys.revokeDescription.replace('{{name}}', keyName)}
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
            disabled={revoking}
            onClick={onConfirm}
          >
            {revoking ? copy.apiKeys.revoking : copy.apiKeys.revokeSubmit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ApiKeySecretDialog({
  open,
  secret,
  onOpenChange,
}: {
  open: boolean;
  secret: string;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.apiKeys.secretTitle}</DialogTitle>
          <DialogDescription>{copy.apiKeys.secretDescription}</DialogDescription>
        </DialogHeader>
        <div className="bg-muted/50 border-input max-h-28 overflow-x-auto rounded-md border px-3 py-2 font-mono text-xs break-all">
          {secret}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!secret || typeof navigator === 'undefined' || !navigator.clipboard) {
                toast.error(copy.apiKeys.secretCopyFailed);
                return;
              }
              void navigator.clipboard.writeText(secret).then(
                () => toast.success(copy.apiKeys.secretCopySuccess),
                () => toast.error(copy.apiKeys.secretCopyFailed),
              );
            }}
          >
            {copy.apiKeys.secretCopy}
          </Button>
          <Button type="button" onClick={() => onOpenChange(false)}>
            {copy.apiKeys.secretDone}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const ACCOUNT_API_CURL = `curl https://YOUR_PROJECT/functions/v1/public-v1/v1/account \\
  -H "Authorization: Bearer gc_your_api_key"`;
