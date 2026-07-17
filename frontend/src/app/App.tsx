import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from "react-router-dom";
import "./App.css";
import { useAuth } from "@features/auth/hooks/useAuth";
import type { RegisterInput } from "@features/auth/api/authApi";
import type { AuthUser } from "@features/auth/api/authApi";
import {
  DEFAULT_AUTH_ENTRY,
  resolveAuthenticatedPath,
  type AuthEntry,
} from "@features/auth/authEntry";
import AuthScreen from "@features/auth/components/AuthScreen";
import LoginCard from "@features/auth/components/LoginCard";
import CompatibilityBanners from "@shared/runtime/CompatibilityBanners";
import {
  BackendCapabilitiesBanner,
  BackendCapabilitiesProvider,
} from "@shared/runtime/BackendCapabilities";

const loadAdTestPage = () => import("@features/ad-test/pages/AdTestPage");
const AdTestPage = lazy(loadAdTestPage);
const CompanionPage = lazy(() => import("@features/companion/pages/CompanionPage"));
const AdScreeningAdminPage = lazy(
  () => import("@features/admin/pages/AdScreeningAdminPage")
);

type LoginScreenProps = {
  authEntry: AuthEntry;
  onAuthEntryChange: (entry: AuthEntry) => void;
  onEntryHome: () => void;
  initialView: "home" | "login";
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister: (input: RegisterInput) => Promise<boolean>;
  loading: boolean;
  errorMessage: string;
};

function RoleProtectedRoute({
  currentUser,
  allowedRoles,
  children,
}: {
  currentUser: AuthUser | null;
  allowedRoles: Array<NonNullable<AuthUser["role"]>>;
  children: ReactNode;
}) {
  const role = currentUser?.role;
  if (!role || !allowedRoles.includes(role)) {
    return <Navigate to={resolveAuthenticatedPath(currentUser) || "/login"} replace />;
  }
  return <>{children}</>;
}

function LoginScreen({
  authEntry,
  onAuthEntryChange,
  onEntryHome,
  initialView,
  onLogin,
  onRegister,
  loading,
  errorMessage,
}: LoginScreenProps) {
  const navigate = useNavigate();

  function handleAuthEntryChange(entry: AuthEntry) {
    onAuthEntryChange(entry);
  }

  function handleEntryHome() {
    onEntryHome();
    navigate("/login");
  }

  async function handleLogin(username: string, password: string) {
    const ok = await onLogin(username, password);
    if (ok) {
      navigate("/", { replace: true });
    }
    return ok;
  }

  async function handleRegister(input: RegisterInput) {
    const ok = await onRegister(input);
    if (ok) {
      navigate("/", { replace: true });
    }
    return ok;
  }

  return (
    <AuthScreen
      entry={authEntry}
      onEntryChange={handleAuthEntryChange}
      onEntryHome={handleEntryHome}
      initialView={initialView}
    >
      <LoginCard
        authEntry={authEntry}
        onLogin={handleLogin}
        onRegister={handleRegister}
        loading={loading}
        errorMessage={errorMessage}
      />
    </AuthScreen>
  );
}

function RouteLoadingFallback() {
  return (
    <main className="app-route-loading" role="status" aria-live="polite">
      正在加载页面…
    </main>
  );
}

export default function App() {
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
  const [authEntry, setAuthEntry] = useState<AuthEntry>(DEFAULT_AUTH_ENTRY);
  const [selectedAuthEntry, setSelectedAuthEntry] = useState<AuthEntry | null>(null);

  useEffect(() => {
    bootstrapAuth();
  }, [bootstrapAuth]);

  const handleAuthEntryChange = useCallback((entry: AuthEntry) => {
    setAuthEntry(entry);
  }, []);

  const handleEntryHome = useCallback(() => {
    setSelectedAuthEntry(null);
  }, []);

  const handleSelectedAuthEntryChange = useCallback((entry: AuthEntry) => {
    if (entry === "staff") {
      void loadAdTestPage();
    }
    handleAuthEntryChange(entry);
    setSelectedAuthEntry(entry);
  }, [handleAuthEntryChange]);

  const authenticatedPath = resolveAuthenticatedPath(
    currentUser,
    selectedAuthEntry || undefined
  );
  const authenticatedTarget = authenticatedPath || "/login";

  useEffect(() => {
    if (isAuthenticated && !authenticatedPath) {
      logout("账号类型未配置，请联系管理员。");
    }
  }, [authenticatedPath, isAuthenticated, logout]);

  return (
    <BackendCapabilitiesProvider>
      <BrowserRouter>
        <CompatibilityBanners />
        <BackendCapabilitiesBanner />
        <Routes>
        {authLoading ? (
          <Route
            path="*"
            element={
              <AuthScreen
                entry={authEntry}
                onEntryChange={handleSelectedAuthEntryChange}
                initialView="login"
              >
                <div className="auth-login-card auth-loading-card">
                  <div className="auth-loading">
                    <div className="auth-loading-ring" />
                    <div className="auth-loading-text">正在检查登录状态…</div>
                  </div>
                </div>
              </AuthScreen>
            }
          />
        ) : !isAuthenticated || !authenticatedPath ? (
          <>
            <Route
              path="/login"
              element={
                <LoginScreen
                  authEntry={authEntry}
                  onAuthEntryChange={handleSelectedAuthEntryChange}
                  onEntryHome={handleEntryHome}
                  initialView="home"
                  onLogin={login}
                  onRegister={register}
                  loading={authLoading}
                  errorMessage={
                    authError ||
                    (isAuthenticated ? "账号类型未配置，请联系管理员。" : "")
                  }
                />
              }
            />
            <Route
              path="/login/:entry"
              element={<Navigate to="/login" replace />}
            />
            <Route
              path="/companion"
              element={<Navigate to="/login" replace />}
            />
            <Route
              path="/ad-test"
              element={<Navigate to="/login" replace />}
            />
            <Route
              path="/screening-admin"
              element={<Navigate to="/login" replace />}
            />
            <Route
              path="*"
              element={<Navigate to="/login" replace />}
            />
          </>
        ) : (
          <>
            <Route path="/" element={<Navigate to={authenticatedTarget} replace />} />
            <Route
              path="/login"
              element={<Navigate to={authenticatedTarget} replace />}
            />
            <Route
              path="/login/patient"
              element={<Navigate to={authenticatedTarget} replace />}
            />
            <Route
              path="/login/staff"
              element={<Navigate to={authenticatedTarget} replace />}
            />
            <Route
              path="/companion"
              element={
                <RoleProtectedRoute
                  currentUser={currentUser}
                  allowedRoles={["user", "clinician", "admin"]}
                >
                  <Suspense fallback={<RouteLoadingFallback />}>
                    <CompanionPage currentUser={currentUser} onLogout={logout} />
                  </Suspense>
                </RoleProtectedRoute>
              }
            />
            <Route
              path="/ad-test"
              element={
                <RoleProtectedRoute
                  currentUser={currentUser}
                  allowedRoles={["user", "clinician", "admin"]}
                >
                  <Suspense fallback={<RouteLoadingFallback />}>
                    <AdTestPage currentUser={currentUser} onLogout={logout} />
                  </Suspense>
                </RoleProtectedRoute>
              }
            />
            <Route
              path="/screening-admin"
              element={
                <RoleProtectedRoute currentUser={currentUser} allowedRoles={["admin"]}>
                  <Suspense fallback={<RouteLoadingFallback />}>
                    <AdScreeningAdminPage
                      currentUser={currentUser}
                      onLogout={logout}
                    />
                  </Suspense>
                </RoleProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to={authenticatedTarget} replace />} />
          </>
        )}
        </Routes>
      </BrowserRouter>
    </BackendCapabilitiesProvider>
  );
}
