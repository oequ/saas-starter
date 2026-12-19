import { Navigate, Route, Routes } from 'react-router-dom';

import { DemoModeBanner } from './components/demo-mode-banner';
import { ShellLayout } from './components/shell-layout';
import { Toaster } from './components/ui/sonner';
import { TooltipProvider } from './components/ui/tooltip';
import {
  AuthGuard,
  GuestGuard,
  WorkspaceGuard,
} from './components/route-guards';
import { SignInPage } from './pages/SignInPage';
import { PasswordSignInPage } from './pages/PasswordSignInPage';
import { RegisterPage } from './pages/RegisterPage';
import {
  ConfirmEmailPage,
  ForgotPasswordPage,
  ResetPasswordPage,
} from './pages/AuthFlowPages';
import { WorkspaceEntryPage } from './pages/WorkspaceEntryPage';
import { BillingPage } from './pages/BillingPage';
import { GeneralSettingsPage } from './pages/SettingsPages';
import { MembersPage } from './pages/MembersPage';
import { ApiKeysPage } from './pages/ApiKeysPage';
import { UsagePage } from './pages/WorkspacePages';
import {
  AccountProfilePage,
  AccountSecurityPage,
  AccountSessionsPage,
} from './pages/AccountPages';
import { LegalDocumentPage } from './pages/LegalDocumentPage';

export function App() {
  return (
    <TooltipProvider>
      <div className="flex h-svh flex-col overflow-hidden">
        <DemoModeBanner />
        <div className="min-h-0 flex-1">
          <Routes>
            <Route
              path="/auth/login"
              element={
                <GuestGuard>
                  <SignInPage />
                </GuestGuard>
              }
            />
            <Route
              path="/auth/login/password"
              element={<GuestGuard><PasswordSignInPage /></GuestGuard>}
            />
            <Route
              path="/auth/register"
              element={
                <GuestGuard>
                  <RegisterPage />
                </GuestGuard>
              }
            />
            <Route
              path="/auth/forgot-password"
              element={
                <GuestGuard>
                  <ForgotPasswordPage />
                </GuestGuard>
              }
            />
            <Route
              path="/auth/confirm-email"
              element={<ConfirmEmailPage />}
            />
            <Route
              path="/auth/reset-password"
              element={<ResetPasswordPage />}
            />
            <Route path="/auth/:docId" element={<LegalDocumentPage />} />

            <Route
              element={
                <AuthGuard>
                  <ShellLayout />
                </AuthGuard>
              }
            >
              <Route path="/workspace" element={<WorkspaceEntryPage />} />
              <Route
                path="/workspace/api-keys"
                element={
                  <WorkspaceGuard>
                    <ApiKeysPage />
                  </WorkspaceGuard>
                }
              />
              <Route
                path="/workspace/settings/general"
                element={
                  <WorkspaceGuard>
                    <GeneralSettingsPage />
                  </WorkspaceGuard>
                }
              />
              <Route
                path="/workspace/settings/members"
                element={
                  <WorkspaceGuard>
                    <MembersPage />
                  </WorkspaceGuard>
                }
              />
              <Route
                path="/workspace/settings/billing"
                element={
                  <WorkspaceGuard>
                    <BillingPage />
                  </WorkspaceGuard>
                }
              />
              <Route
                path="/workspace/settings/usage"
                element={
                  <WorkspaceGuard>
                    <UsagePage />
                  </WorkspaceGuard>
                }
              />
              <Route
                path="/account/profile"
                element={<AccountProfilePage />}
              />
              <Route
                path="/account/security"
                element={<AccountSecurityPage />}
              />
              <Route
                path="/account/sessions"
                element={<AccountSessionsPage />}
              />
            </Route>

            <Route path="/" element={<Navigate to="/workspace" replace />} />
            <Route
              path="*"
              element={<Navigate to="/workspace" replace />}
            />
          </Routes>
        </div>
        <Toaster />
      </div>
    </TooltipProvider>
  );
}
