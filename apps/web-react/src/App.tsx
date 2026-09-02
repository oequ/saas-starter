import { Navigate, Route, Routes } from 'react-router-dom';

import { AppShell } from './components/app-shell';
import {
  AuthGuard,
  GuestGuard,
  OnboardingGuard,
  WorkspaceGuard,
} from './components/route-guards';
import { AccountProfilePage } from './pages/AccountProfilePage';
import { ConfirmEmailPage } from './pages/ConfirmEmailPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { RegisterPage } from './pages/RegisterPage';
import { SignInPage } from './pages/SignInPage';
import { WorkspaceHomePage } from './pages/WorkspaceHomePage';
import { WorkspaceSettingsGeneralPage } from './pages/WorkspaceSettingsGeneralPage';
import { WorkspaceSettingsMembersPage } from './pages/WorkspaceSettingsMembersPage';

export function App() {
  return (
    <Routes>
      <Route element={<GuestGuard />}>
        <Route path="/auth/login" element={<SignInPage />} />
        <Route path="/auth/register" element={<RegisterPage />} />
        <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
      </Route>
      <Route path="/auth/confirm-email" element={<ConfirmEmailPage />} />
      <Route element={<AuthGuard />}>
        <Route element={<OnboardingGuard />}>
          <Route path="/onboarding" element={<OnboardingPage />} />
        </Route>
        <Route element={<WorkspaceGuard />}>
          <Route element={<AppShell />}>
            <Route path="/workspace" element={<WorkspaceHomePage />} />
            <Route
              path="/workspace/settings/general"
              element={<WorkspaceSettingsGeneralPage />}
            />
            <Route
              path="/workspace/settings/members"
              element={<WorkspaceSettingsMembersPage />}
            />
            <Route path="/account/profile" element={<AccountProfilePage />} />
          </Route>
        </Route>
      </Route>
      <Route path="/" element={<Navigate to="/workspace" replace />} />
      <Route path="*" element={<Navigate to="/workspace" replace />} />
    </Routes>
  );
}
