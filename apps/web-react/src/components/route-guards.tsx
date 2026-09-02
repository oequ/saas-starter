import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import { useAuthSession, useOrganizations } from '../lib/use-port-streams';
import { LoadingScreen } from './loading-screen';

export function GuestGuard() {
  const session = useAuthSession();
  const location = useLocation();

  if (session === undefined) {
    return <LoadingScreen />;
  }
  if (session) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from || '/workspace'} replace />;
  }
  return <Outlet />;
}

export function AuthGuard() {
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
  return <Outlet />;
}

/** Signed-in users with no workspace go to onboarding. */
export function WorkspaceGuard() {
  const { organizations, loaded } = useOrganizations();

  if (!loaded) {
    return <LoadingScreen />;
  }
  if (organizations.length === 0) {
    return <Navigate to="/onboarding" replace />;
  }
  return <Outlet />;
}

/**
 * Signed-in users who already have a workspace skip create-workspace.
 * Snapshot orgs only on first load — creating a workspace must not
 * unmount this route before `selectOrganization` runs.
 */
export function OnboardingGuard() {
  const { organizations, loaded } = useOrganizations();
  const [gate, setGate] = useState<'wait' | 'stay' | 'leave'>('wait');

  useEffect(() => {
    if (!loaded || gate !== 'wait') {
      return;
    }
    setGate(organizations.length === 0 ? 'stay' : 'leave');
  }, [loaded, organizations.length, gate]);

  if (gate === 'wait') {
    return <LoadingScreen />;
  }
  if (gate === 'leave') {
    return <Navigate to="/workspace" replace />;
  }
  return <Outlet />;
}
