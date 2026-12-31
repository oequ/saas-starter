import { useEffect, useState } from 'react';
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import {
  CreditCard,
  Gauge,
  Inbox,
  HelpCircle,
  KeyRound,
  Menu,
  Monitor,
  PanelLeft,
  Settings,
  Shield,
  User,
  Users,
  type LucideIcon,
} from 'lucide-react';

import type { BillingPlan } from '@gorecore/ports';
import { copy } from '../copy';
import { usePorts } from '../PortsContext';
import {
  useAuthSession,
  useBillingSummary,
  useOrganizations,
} from '../lib/use-port-streams';
import { formatPortError } from '../lib/format-port-error';
import { formatSubscriptionStatus } from '../lib/format-workspace-labels';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from './ui/breadcrumb';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Sheet, SheetContent } from './ui/sheet';
import { Badge } from './ui/badge';
import { Card, CardContent } from './ui/card';
import { toast } from 'sonner';

const NAV_BTN =
  '!h-9 !gap-0 !p-0 flex w-full items-center rounded-md text-sidebar-foreground hover:bg-sidebar-accent';

type NavItem = {
  label: string;
  path: string;
  icon: LucideIcon;
  exact?: boolean;
};

const WORKSPACE_NAV: NavItem[] = [
  ...(import.meta.env.MODE === 'demo' || import.meta.env.VITE_INBOX_ENABLED === 'true'
    ? [{ label: copy.nav.inbox, path: '/workspace/inbox', icon: Inbox }] : []),
  { label: copy.nav.apiKeys, path: '/workspace/api-keys', icon: KeyRound },
  {
    label: copy.nav.general,
    path: '/workspace/settings/general',
    icon: Settings,
  },
  { label: copy.nav.members, path: '/workspace/settings/members', icon: Users },
  {
    label: copy.nav.billing,
    path: '/workspace/settings/billing',
    icon: CreditCard,
  },
  { label: copy.nav.usage, path: '/workspace/settings/usage', icon: Gauge },
];

const ACCOUNT_NAV: NavItem[] = [
  { label: copy.nav.profile, path: '/account/profile', icon: User },
  { label: copy.nav.security, path: '/account/security', icon: Shield },
  { label: copy.nav.sessions, path: '/account/sessions', icon: Monitor },
];

function pageTitle(pathname: string): string {
  const all = [...WORKSPACE_NAV, ...ACCOUNT_NAV];
  return all.find((item) => pathname.startsWith(item.path))?.label ?? copy.productName;
}

export function ShellLayout() {
  const location = useLocation();
  const { organizations, active } = useOrganizations();
  const context = location.pathname.startsWith('/account')
    ? 'account'
    : 'workspace';
  const hasWorkspace = organizations.length > 0;
  const nav =
    context === 'account'
      ? ACCOUNT_NAV
      : hasWorkspace
        ? WORKSPACE_NAV
        : [];
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const sidebar = (
    <SidebarBody
      nav={nav}
      collapsed={collapsed}
      onNavigate={() => setMobileOpen(false)}
    />
  );

  return (
    <div className="flex h-full min-h-0 w-full">
      <aside
        className={cn(
          'bg-sidebar text-sidebar-foreground hidden h-full flex-col border-r md:flex',
          collapsed ? 'w-14' : 'w-64',
        )}
      >
        {sidebar}
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="bg-sidebar w-64 p-0">
          {sidebar}
        </SheetContent>
      </Sheet>

      <main className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <header className="border-border bg-background sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b px-4">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label={copy.shell.menu}
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="hidden md:inline-flex"
            aria-label={copy.shell.collapseSidebar}
            onClick={() => setCollapsed((v) => !v)}
          >
            <PanelLeft className="size-4" />
          </Button>

          <Breadcrumb className="flex-1">
            <BreadcrumbList>
              <BreadcrumbItem className={context === 'account' ? 'hidden sm:inline-flex' : undefined}>
                <BreadcrumbLink asChild>
                  <Link
                    to={
                      context === 'account' ? '/account/profile' : '/workspace'
                    }
                  >
                    {context === 'account'
                      ? copy.userMenu.accountSettings
                      : copy.workspace.switcherLabel}
                  </Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              {context === 'workspace' && active?.name ? (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    {pageTitle(location.pathname) !== copy.productName ? (
                      <BreadcrumbLink asChild>
                        <Link to="/workspace">{active.name}</Link>
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage>{active.name}</BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </>
              ) : null}
              {pageTitle(location.pathname) !== copy.productName ? (
                <>
                  <BreadcrumbSeparator className={context === 'account' ? 'hidden sm:inline-flex' : undefined} />
                  <BreadcrumbItem>
                    <BreadcrumbPage>
                      {pageTitle(location.pathname)}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </>
              ) : null}
            </BreadcrumbList>
          </Breadcrumb>

          <HelpButton />
        </header>

        <section className="min-h-0 flex-1 overflow-y-auto p-6">
          <div className={cn('mx-auto w-full', context === 'account' ? 'max-w-2xl pb-12' : 'max-w-[1200px]')}>
            {context === 'workspace' && hasWorkspace ? (
              <BillingStatusBanner organizationId={active?.id} />
            ) : null}
            <Outlet />
          </div>
        </section>
      </main>

      <CreateWorkspaceDialog />
      <PaywallDialog />
      <CookieBanner />
    </div>
  );
}

function SidebarBody({
  nav,
  collapsed,
  onNavigate,
}: {
  nav: NavItem[];
  collapsed: boolean;
  onNavigate: () => void;
}) {
  return (
    <>
      <div className="px-2 pt-1">
        <WorkspaceSwitcher collapsed={collapsed} />
      </div>
      <div className="flex-1 overflow-y-auto pt-2">
        <ul className="flex flex-col gap-px px-2">
          {nav.map((item) => (
            <li key={item.path}>
              <SidebarLink item={item} collapsed={collapsed} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-auto border-t p-2">
        <UserMenu collapsed={collapsed} />
      </div>
    </>
  );
}

function SidebarLink({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate: () => void;
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.path}
      end={item.exact}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          NAV_BTN,
          isActive && 'bg-sidebar-accent font-medium',
        )
      }
    >
      <div className="grid size-9 shrink-0 place-content-center">
        <Icon className="size-4" />
      </div>
      {collapsed ? null : (
        <span className="min-w-0 flex-1 truncate text-sm font-normal">
          {item.label}
        </span>
      )}
    </NavLink>
  );
}

function WorkspaceSwitcher({ collapsed }: { collapsed: boolean }) {
  const { org } = usePorts();
  const { organizations, active } = useOrganizations();
  const navigate = useNavigate();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-11 w-full justify-start gap-2 px-2"
        >
          <span className="bg-sidebar-accent grid size-8 place-content-center rounded-md text-xs font-medium">
            {(active?.name ?? '?').slice(0, 1).toUpperCase()}
          </span>
          {collapsed ? null : (
            <span className="min-w-0 flex-1 truncate text-left text-sm">
              {active?.name ?? copy.workspace.switcherLabel}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {organizations.map((item) => (
          <DropdownMenuItem
            key={item.id}
            onClick={() => {
              void org.selectOrganization(item.slug);
              navigate('/workspace');
            }}
          >
            {item.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() =>
            window.dispatchEvent(new Event('gorecore:create-workspace'))
          }
        >
          {copy.workspace.createTitle}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({ collapsed }: { collapsed: boolean }) {
  const { auth } = usePorts();
  const session = useAuthSession();
  const navigate = useNavigate();
  const name = session?.user.displayName || session?.user.email || '…';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-11 w-full justify-start gap-2 px-2">
          <User className="size-4 shrink-0" />
          {collapsed ? null : (
            <span className="min-w-0 flex-1 truncate text-left text-sm">
              {name}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuItem onClick={() => navigate('/account/profile')}>
          {copy.userMenu.accountSettings}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            window.dispatchEvent(new Event('gorecore:cookie-prefs'))
          }
        >
          {copy.userMenu.cookiePreferences}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => document.documentElement.classList.toggle('dark')}
        >
          {copy.userMenu.toggleTheme}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={async () => {
            const result = await auth.signOut('local');
            if (!result.ok) toast.error(copy.account.localSignOutError);
            else navigate('/auth/login', { replace: true });
          }}
        >
          {copy.userMenu.signOut}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={copy.userMenu.help}
        onClick={() => setOpen(true)}
      >
        <HelpCircle className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.help.title}</DialogTitle>
            <DialogDescription>{copy.help.body}</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </>
  );
}

function BillingStatusBanner({
  organizationId,
}: {
  organizationId?: string;
}) {
  const summary = useBillingSummary(organizationId);
  if (!summary || summary.status === 'active' || summary.status === 'none') {
    return null;
  }
  return (
    <div className="border-border bg-muted/40 mb-6 rounded-lg border px-4 py-3 text-sm">
      {copy.billing.subscriptionTitle}: {summary.planName} —{' '}
      {formatSubscriptionStatus(summary.status)}
    </div>
  );
}

function CreateWorkspaceDialog() {
  const { org } = usePorts();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('gorecore:create-workspace', onOpen);
    return () => window.removeEventListener('gorecore:create-workspace', onOpen);
  }, []);

  async function submit() {
    if (name.trim().length < 2) {
      return;
    }
    setBusy(true);
    const slug = slugify(name.trim());
    const result = await org.createOrganization({ name: name.trim(), slug });
    setBusy(false);
    if (!result.ok) {
      toast.error(formatPortError(result.error));
      return;
    }
    await org.selectOrganization(result.data.slug);
    setOpen(false);
    setName('');
    navigate('/workspace');
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-[380px]">
        <DialogHeader>
          <DialogTitle>{copy.workspace.createTitle}</DialogTitle>
          <DialogDescription>{copy.workspace.createDescription}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="ws-name">{copy.workspace.nameLabel}</Label>
          <Input
            id="ws-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={64}
          />
        </div>
        <DialogFooter>
          <Button type="button" onClick={() => void submit()} disabled={busy}>
            {busy ? copy.workspace.creating : copy.workspace.createSubmit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PaywallDialog() {
  const { billing } = usePorts();
  const { active } = useOrganizations();
  const [open, setOpen] = useState(false);
  const [plans, setPlans] = useState<readonly BillingPlan[]>([]);

  useEffect(() => {
    const onOpen = () => {
      setOpen(true);
      void billing.listAvailablePlans().then((result) => {
        if (result.ok) {
          setPlans(result.data);
        }
      });
    };
    window.addEventListener('gorecore:paywall', onOpen);
    return () => window.removeEventListener('gorecore:paywall', onOpen);
  }, [billing]);

  const summary = useBillingSummary(active?.id);

  async function choose(planId: string) {
    if (!active) {
      return;
    }
    const checkout = await billing.createCheckoutSession(
      active.id,
      planId,
      summary?.seatsUsed ?? 1,
    );
    if (!checkout.ok) {
      toast.error(formatPortError(checkout.error));
      return;
    }
    if (checkout.data.url) {
      window.location.assign(checkout.data.url);
      return;
    }
    const confirmed = await billing.confirmCheckout(active.id);
    if (!confirmed.ok) {
      toast.error(formatPortError(confirmed.error));
      return;
    }
    toast.success(copy.billing.checkoutSuccess);
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{copy.paywall.title}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-3">
          {plans.map((plan) => (
                <Card key={plan.id} className="gap-0 py-0">
                  <CardContent className="space-y-3 p-6">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-semibold">{plan.name}</h3>
                      {summary &&
                      (summary.planId ?? 'free') === plan.id ? (
                        <Badge variant="secondary">{copy.paywall.current}</Badge>
                      ) : null}
                    </div>
                    <p className="text-2xl font-semibold tracking-tight">
                      {plan.priceAmount.toLocaleString('ru-RU')} ₽
                      <span className="text-muted-foreground text-sm font-normal">
                        {copy.paywall.perMonth}
                      </span>
                    </p>
                    <p className="text-muted-foreground text-sm">
                      {plan.description}
                    </p>
                    <ul className="space-y-1 text-sm">
                      {plan.features.map((f) => (
                        <li key={f.id}>{f.name}</li>
                      ))}
                    </ul>
                    <Button
                      className="w-full"
                      disabled={(summary?.planId ?? 'free') === plan.id}
                      onClick={() => void choose(plan.id)}
                    >
                      {plan.priceAmount === 0
                        ? copy.paywall.downgrade
                        : copy.paywall.upgrade}
                    </Button>
                  </CardContent>
                </Card>
              ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CookieBanner() {
  const [visible, setVisible] = useState(() => {
    try {
      return !localStorage.getItem('gorecore-cookie-consent');
    } catch {
      return true;
    }
  });
  const [prefs, setPrefs] = useState(false);

  useEffect(() => {
    const onOpen = () => setPrefs(true);
    window.addEventListener('gorecore:cookie-prefs', onOpen);
    return () => window.removeEventListener('gorecore:cookie-prefs', onOpen);
  }, []);

  function accept() {
    try {
      localStorage.setItem('gorecore-cookie-consent', 'necessary');
    } catch {
      // ignore
    }
    setVisible(false);
    setPrefs(false);
  }

  return (
    <>
      {visible ? (
        <div className="border-border bg-background fixed inset-x-0 bottom-0 z-50 border-t p-4 shadow-lg">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">{copy.cookie.title}</p>
              <p className="text-muted-foreground text-sm">{copy.cookie.body}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setPrefs(true)}>
                {copy.cookie.manage}
              </Button>
              <Button onClick={accept}>{copy.cookie.accept}</Button>
            </div>
          </div>
        </div>
      ) : null}
      <Dialog open={prefs} onOpenChange={setPrefs}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.cookie.title}</DialogTitle>
            <DialogDescription>{copy.cookie.body}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={accept}>{copy.cookie.accept}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function openPaywall() {
  window.dispatchEvent(new Event('gorecore:paywall'));
}

function slugify(name: string): string {
  const map: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
    и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
    с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  const latin = name
    .toLowerCase()
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('');
  return latin.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
}
