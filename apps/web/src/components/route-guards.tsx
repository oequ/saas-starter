import { Navigate, useLocation } from 'react-router-dom';
import { Fragment, type ReactNode } from 'react';

import { useAuthSession, useOrganizations } from '../lib/use-port-streams';
import { safeReturnUrl } from '../lib/safe-return-url';
import { AuthenticatorChallenge } from './authenticator-code';
import { LoadingScreen } from './loading-screen';

export function GuestGuard({ children }: { children: ReactNode }) {
  const session = useAuthSession();
  const location = useLocation();
  if (session === undefined) {
    return <LoadingScreen />;
  }
  if (session) {
    const next = safeReturnUrl(
      new URLSearchParams(location.search).get('returnUrl'),
    );
    return <Navigate to={next} replace />;
  }
  return children;
}

export function AuthGuard({ children }: { children: ReactNode }) {
  const session = useAuthSession();
  const location = useLocation();
  if (session === undefined) {
    return <LoadingScreen />;
  }
  if (!session) {
    const returnUrl = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={`/auth/login?returnUrl=${encodeURIComponent(returnUrl)}`}
        replace
      />
    );
  }
  if (session.pendingFactors) {
    return <AuthenticatorChallenge key={session.user.id} factors={session.pendingFactors} />;
  }
  return <Fragment key={session.user.id}>{children}</Fragment>;
}

export function WorkspaceGuard({ children }: { children: ReactNode }) {
  const { organizations, loaded } = useOrganizations();
  if (!loaded) {
    return <LoadingScreen />;
  }
  if (organizations.length === 0) {
    return <Navigate to="/workspace" replace />;
  }
  return children;
}
