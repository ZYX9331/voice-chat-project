import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./App.css";
import { useAuth } from "@features/auth/hooks/useAuth";
import {
  getStoredAuthEntry,
  resolveAuthenticatedPath,
  setStoredAuthEntry,
  type AuthEntry,
} from "@features/auth/authEntry";
import AuthScreen from "@features/auth/components/AuthScreen";
import LoginCard from "@features/auth/components/LoginCard";
import AdTestPage from "@features/ad-test/pages/AdTestPage";
import CompanionPage from "@features/companion/pages/CompanionPage";
import AdScreeningAdminPage from "@features/admin/pages/AdScreeningAdminPage";
import CompatibilityBanners from "@shared/runtime/CompatibilityBanners";

type LoginScreenProps = {
  authEntry: AuthEntry;
  onAuthEntryChange: (entry: AuthEntry) => void;
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister: (username: string, password: string) => Promise<boolean>;
  loading: boolean;
  errorMessage: string;
};

function LoginScreen({
  authEntry,
  onAuthEntryChange,
  onLogin,
  onRegister,
  loading,
  errorMessage,
}: LoginScreenProps) {
  return (
    <AuthScreen entry={authEntry} onEntryChange={onAuthEntryChange} initialView="home">
      <LoginCard
        authEntry={authEntry}
        onLogin={onLogin}
        onRegister={onRegister}
        loading={loading}
        errorMessage={errorMessage}
      />
    </AuthScreen>
  );
}

export default function App() {
  const isDevAdTestRoute =
    typeof window !== "undefined" && window.location.pathname === "/dev/ad-test";
  const {
    currentUser,
    isAuthenticated,
    authLoading,
    authError,
    login,
    register,
    logout,
    bootstrapAuth,
  } = useAuth();
  const [authEntry, setAuthEntry] = useState<AuthEntry>(() => getStoredAuthEntry());

  useEffect(() => {
    bootstrapAuth();
  }, [bootstrapAuth]);

  function handleAuthEntryChange(entry: AuthEntry) {
    setAuthEntry(entry);
    setStoredAuthEntry(entry);
  }

  const authenticatedPath = resolveAuthenticatedPath(currentUser, authEntry);

  if (authLoading && !isDevAdTestRoute) {
    return (
      <AuthScreen
        entry={authEntry}
        onEntryChange={handleAuthEntryChange}
        initialView="login"
      >
        <div className="auth-login-card auth-loading-card">
          <div className="auth-loading">
            <div className="auth-loading-ring" />
            <div className="auth-loading-text">正在检查登录状态…</div>
          </div>
        </div>
      </AuthScreen>
    );
  }

  return (
    <BrowserRouter>
      <CompatibilityBanners />
      <Routes>
        {!isAuthenticated ? (
          <>
            <Route
              path="/dev/ad-test"
              element={<AdTestPage currentUser={null} />}
            />
            <Route
              path="*"
              element={
                <LoginScreen
                  authEntry={authEntry}
                  onAuthEntryChange={handleAuthEntryChange}
                  onLogin={login}
                  onRegister={register}
                  loading={authLoading}
                  errorMessage={authError}
                />
              }
            />
          </>
        ) : (
          <>
            <Route path="/" element={<Navigate to={authenticatedPath} replace />} />
            <Route
              path="/companion"
              element={<CompanionPage currentUser={currentUser} onLogout={logout} />}
            />
            <Route
              path="/ad-test"
              element={<AdTestPage currentUser={currentUser} onLogout={logout} />}
            />
            <Route
              path="/dev/ad-test"
              element={<AdTestPage currentUser={currentUser} onLogout={logout} />}
            />
            <Route
              path="/screening-admin"
              element={
                <AdScreeningAdminPage
                  currentUser={currentUser}
                  onLogout={logout}
                />
              }
            />
            <Route path="*" element={<Navigate to={authenticatedPath} replace />} />
          </>
        )}
      </Routes>
    </BrowserRouter>
  );
}
