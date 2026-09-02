import { NavLink, Outlet, useNavigate } from 'react-router-dom';

import { Button } from './ui/button';
import { cn } from '../lib/utils';
import { useAuthSession, useOrganizations } from '../lib/use-port-streams';
import { usePorts } from '../PortsContext';

const NAV = [
  { to: '/workspace', label: 'Workspace', end: true },
  { to: '/workspace/settings/members', label: 'Members', end: false },
  { to: '/workspace/settings/general', label: 'Settings', end: false },
  { to: '/account/profile', label: 'Account', end: false },
] as const;

export function AppShell() {
  const { auth, org } = usePorts();
  const session = useAuthSession();
  const { organizations, active } = useOrganizations();
  const navigate = useNavigate();

  async function onOrgChange(slug: string) {
    if (!slug || slug === active?.slug) {
      return;
    }
    await org.selectOrganization(slug);
  }

  async function signOut() {
    await auth.signOut();
    navigate('/auth/login', { replace: true });
  }

  return (
    <div className="bg-background min-h-svh">
      <header className="bg-background/80 supports-[backdrop-filter]:bg-background/60 sticky top-0 z-10 border-b backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-4">
            <p className="text-sm font-semibold tracking-tight">Oequ</p>
            {organizations.length > 0 ? (
              <label className="sr-only" htmlFor="workspace-switcher">
                Workspace
              </label>
            ) : null}
            {organizations.length > 0 ? (
              <select
                id="workspace-switcher"
                className="border-input bg-background h-8 max-w-48 rounded-md border px-2 text-sm"
                value={active?.slug ?? ''}
                onChange={(event) => void onOrgChange(event.target.value)}
              >
                {!active ? (
                  <option value="" disabled>
                    Select workspace
                  </option>
                ) : null}
                {organizations.map((item) => (
                  <option key={item.id} value={item.slug}>
                    {item.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <p className="text-muted-foreground hidden truncate text-xs sm:block">
              {session?.user.email ?? '—'}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void signOut()}
            >
              Sign out
            </Button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-5xl gap-1 px-4 pb-2">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium',
                  isActive
                    ? 'bg-secondary text-secondary-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-accent',
                )
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
