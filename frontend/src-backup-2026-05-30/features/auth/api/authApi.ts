import { API_BASE } from "@shared/config";
import { FRONTEND_ONLY } from "@shared/devMode";
import { mockGetMe, mockLogin, mockRegister } from "@shared/mockBackend";

export type AuthUser = {
  id: string;
  username: string;
  role?: "user" | "admin";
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
    const txt = await res.text();
    throw new Error(`Login failed: ${res.status} ${txt}`);
  }

  return (await res.json()) as { token: string; user: AuthUser };
}

export async function register(username: string, password: string) {
  if (FRONTEND_ONLY) {
    return mockRegister(username, password);
  }

  const res = await fetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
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
