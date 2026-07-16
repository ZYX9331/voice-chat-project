import { API_BASE } from "@shared/config";
import { FRONTEND_ONLY } from "@shared/devMode";
import { mockGetMe, mockLogin, mockRegister } from "@shared/mockBackend";

export type AuthUser = {
  id: string;
  username: string;
  role?: "user" | "clinician" | "admin";
  organization?: string;
};

export type RegisterInput = {
  username: string;
  password: string;
  role?: "user" | "clinician";
  organization?: string;
};

export async function login(username: string, password: string) {
  if (FRONTEND_ONLY) {
    return mockLogin(username, password);
  }

  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });

  if (!res.ok) {
    if (res.status === 429) {
      throw new Error("尝试过于频繁，请15分钟后再试。");
    }
    throw new Error("用户名或密码错误。");
  }

  return (await res.json()) as { token: string; user: AuthUser };
}

export async function register(payload: RegisterInput) {
  if (FRONTEND_ONLY) {
    return mockRegister(payload);
  }

  const res = await fetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Registration failed: ${res.status} ${txt}`);
  }

  return (await res.json()) as { token: string; user: AuthUser };
}

export async function getMe(token: string) {
  if (FRONTEND_ONLY) {
    return mockGetMe(token);
  }

  const res = await fetch(`${API_BASE}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Authentication failed: ${res.status} ${txt}`);
  }

  return (await res.json()) as { user: AuthUser };
}
