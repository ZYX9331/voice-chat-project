import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./App.css";
import { useAuth } from "@features/auth/hooks/useAuth";
import LoginCard from "@features/auth/components/LoginCard";
import AdTestPage from "@features/ad-test/pages/AdTestPage";
import CompanionPage from "@features/companion/pages/CompanionPage";
import AdScreeningAdminPage from "@features/admin/pages/AdScreeningAdminPage";
import CompatibilityBanners from "@shared/runtime/CompatibilityBanners";

type LoginScreenProps = {
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister: (username: string, password: string) => Promise<boolean>;
  loading: boolean;
  errorMessage: string;
};

function LoginScreen({
  onLogin,
  onRegister,
  loading,
  errorMessage,
}: LoginScreenProps) {
  return (
    <div className="auth-shell desktop-ui">
      <LoginCard
        onLogin={onLogin}
        onRegister={onRegister}
        loading={loading}
        errorMessage={errorMessage}
      />
    </div>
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

  useEffect(() => {
    bootstrapAuth();
  }, [bootstrapAuth]);

  if (authLoading) {
    return (
      <div className="auth-shell desktop-ui">
        <div className="auth-loading">Checking your sign-in state...</div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <CompatibilityBanners />
      <Routes>
        {!isAuthenticated ? (
          <Route
            path="*"
            element={
              <LoginScreen
                onLogin={login}
                onRegister={register}
                loading={authLoading}
                errorMessage={authError}
              />
            }
          />
        ) : (
          <>
            <Route path="/" element={<Navigate to="/companion" replace />} />
            <Route
              path="/companion"
              element={<CompanionPage currentUser={currentUser} onLogout={logout} />}
            />
            <Route
              path="/ad-test"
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
            <Route path="*" element={<Navigate to="/companion" replace />} />
          </>
        )}
      </Routes>
    </BrowserRouter>
  );
}
