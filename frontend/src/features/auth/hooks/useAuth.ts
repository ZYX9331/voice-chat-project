import { useCallback, useState } from "react";
import {
  getMe,
  login as loginApi,
  register as registerApi,
  type AuthUser,
} from "@features/auth/api/authApi";

const TOKEN_KEY = "auth_token";
const USER_KEY = "auth_user";

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useAuth() {
  const [token, setToken] = useState("");
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const isAuthenticated = Boolean(token && currentUser);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setToken("");
    setCurrentUser(null);
    setAuthError("");
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      setAuthError("");
      setAuthLoading(true);
      try {
        const data = await loginApi(username, password);
        setToken(data.token);
        setCurrentUser(data.user);
        localStorage.setItem(TOKEN_KEY, data.token);
        localStorage.setItem(USER_KEY, JSON.stringify(data.user));
        return true;
      } catch (error: unknown) {
        setAuthError(getErrorMessage(error, "Login failed."));
        logout();
        return false;
      } finally {
        setAuthLoading(false);
      }
    },
    [logout]
  );

  const register = useCallback(
    async (username: string, password: string) => {
      setAuthError("");
      setAuthLoading(true);
      try {
        const data = await registerApi(username, password);
        if (!data?.token) {
          const loginData = await loginApi(username, password);
          setToken(loginData.token);
          setCurrentUser(loginData.user);
          localStorage.setItem(TOKEN_KEY, loginData.token);
          localStorage.setItem(USER_KEY, JSON.stringify(loginData.user));
          return true;
        }

        let user = data.user;
        if (!user) {
          const me = await getMe(data.token);
          user = me.user;
        }

        if (!user) {
          throw new Error("注册失败：未返回用户信息");
        }

        setToken(data.token);
        setCurrentUser(user);
        localStorage.setItem(TOKEN_KEY, data.token);
        localStorage.setItem(USER_KEY, JSON.stringify(user));
        return true;
      } catch (error: unknown) {
        setAuthError(getErrorMessage(error, "Registration failed."));
        logout();
        return false;
      } finally {
        setAuthLoading(false);
      }
    },
    [logout]
  );

  const bootstrapAuth = useCallback(async () => {
    const storedToken = localStorage.getItem(TOKEN_KEY) || "";
    if (!storedToken) {
      setAuthLoading(false);
      return;
    }

    setAuthLoading(true);
    setToken(storedToken);
    try {
      const data = await getMe(storedToken);
      setCurrentUser(data.user);
      localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    } catch {
      logout();
    } finally {
      setAuthLoading(false);
    }
  }, [logout]);

  return {
    token,
    currentUser,
    isAuthenticated,
    authLoading,
    authError,
    login,
    register,
    logout,
    bootstrapAuth,
  };
}

