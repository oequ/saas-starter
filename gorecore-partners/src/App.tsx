import { AdminCommissionsPage } from './pages/AdminCommissionsPage';
import { AdminPartnerDetailPage } from './pages/AdminPartnerDetailPage';
import { AdminPartnersPage } from './pages/AdminPartnersPage';
import { AdminPayoutsPage } from './pages/AdminPayoutsPage';
import { MockCommercePage } from './pages/MockCommercePage';
import { MockRefPage } from './pages/MockRefPage';
import { PartnerDashboardPage } from './pages/PartnerDashboardPage';
import { NavLink, usePath } from './router';
import { useAppState } from './state';
import type { Actor } from './ports/partner-port';

export function App() {
  const path = usePath();
  const { actor, setActor, partners } = useAppState();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">Gorecore Partners</div>
        <nav className="nav">
          <NavLink to="/">Dashboard</NavLink>
          <NavLink to="/admin/partners">Partners</NavLink>
          <NavLink to="/admin/commissions">Commissions</NavLink>
          <NavLink to="/admin/payouts">Payouts</NavLink>
          <NavLink to="/mock-commerce">Mock commerce</NavLink>
        </nav>
        <div className="nav" role="group" aria-label="Session">
          <SessionButton
            label="Admin"
            active={actor.kind === 'admin'}
            onClick={() => setActor({ kind: 'admin' })}
          />
          {partners.map((p) => (
            <SessionButton
              key={p.id}
              label={p.displayName}
              active={actor.kind === 'partner' && actor.partnerId === p.id}
              onClick={() =>
                setActor({ kind: 'partner', partnerId: p.id } satisfies Actor)
              }
            />
          ))}
        </div>
      </header>
      <main className="main">{route(path)}</main>
    </div>
  );
}

function SessionButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={active ? 'session-btn active' : 'session-btn'}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function route(path: string) {
  const partnerDetail = path.match(/^\/admin\/partners\/([^/]+)$/);
  if (partnerDetail) {
    return <AdminPartnerDetailPage partnerId={partnerDetail[1]} />;
  }
  const mockRef = path.match(/^\/mock\/ref\/([^/]+)$/);
  if (mockRef) {
    return <MockRefPage code={mockRef[1]} />;
  }
  switch (path) {
    case '/admin/partners':
      return <AdminPartnersPage />;
    case '/admin/commissions':
      return <AdminCommissionsPage />;
    case '/admin/payouts':
      return <AdminPayoutsPage />;
    case '/mock-commerce':
      return <MockCommercePage />;
    default:
      return <PartnerDashboardPage />;
  }
}
