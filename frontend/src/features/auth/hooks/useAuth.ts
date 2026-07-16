import { useCallback, useState } from "react";
import {
  getMe,
  login as loginApi,
  register as registerApi,
  type AuthUser,
  type RegisterInput,
} from "@features/auth/api/authApi";
import { isSupportedAuthRole } from "@features/auth/authEntry";
import { getErrorMessage } from "@shared/errorUtils";
import { AUTH_TOKEN_KEY, AUTH_USER_KEY } from "@shared/storageKeys";

const UNSUPPORTED_ROLE_MESSAGE = "账号类型未配置，请联系管理员。";

function assertSupportedAuthUser(user: AuthUser | null | undefined): asserts user is AuthUser {
  if (!user || !isSupportedAuthRole(user.role)) {
    throw new Error(UNSUPPORTED_ROLE_MESSAGE);
  }
}

export function useAuth() {
  const [token, setToken] = useState("");
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const isAuthenticated = Boolean(token && currentUser);

  const logout = useCallback((errorMessage = "") => {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
    setToken("");
    setCurrentUser(null);
    setAuthError(errorMessage);
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      setAuthError("");
      setAuthLoading(true);
      try {
        const data = await loginApi(username, password);
        assertSupportedAuthUser(data.user);
        setToken(data.token);
        setCurrentUser(data.user);
        localStorage.setItem(AUTH_TOKEN_KEY, data.token);
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
        return true;
      } catch (error: unknown) {
        logout();
        setAuthError(getErrorMessage(error, "Login failed."));
        return false;
      } finally {
        setAuthLoading(false);
      }
    },
    [logout]
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      setAuthError("");
      setAuthLoading(true);
      try {
        const data = await registerApi(input);
        if (!data?.token) {
          const loginData = await loginApi(input.username, input.password);
          assertSupportedAuthUser(loginData.user);
          setToken(loginData.token);
          setCurrentUser(loginData.user);
          localStorage.setItem(AUTH_TOKEN_KEY, loginData.token);
          localStorage.setItem(AUTH_USER_KEY, JSON.stringify(loginData.user));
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
        assertSupportedAuthUser(user);

        setToken(data.token);
        setCurrentUser(user);
        localStorage.setItem(AUTH_TOKEN_KEY, data.token);
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
        return true;
      } catch (error: unknown) {
        logout();
        setAuthError(getErrorMessage(error, "Registration failed."));
        return false;
      } finally {
        setAuthLoading(false);
      }
    },
    [logout]
  );

  const bootstrapAuth = useCallback(async () => {
    const storedToken = localStorage.getItem(AUTH_TOKEN_KEY) || "";
    if (!storedToken) {
      setAuthLoading(false);
      return;
    }

    setAuthLoading(true);
    setToken(storedToken);
    try {
      const data = await getMe(storedToken);
      assertSupportedAuthUser(data.user);
      setCurrentUser(data.user);
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
    } catch (error: unknown) {
      logout(error instanceof Error && error.message === UNSUPPORTED_ROLE_MESSAGE
        ? UNSUPPORTED_ROLE_MESSAGE
        : "");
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

