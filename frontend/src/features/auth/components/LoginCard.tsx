import { KeyRound, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { AuthEntry } from "@features/auth/authEntry";

type LoginCardProps = {
  authEntry: AuthEntry;
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister?: (username: string, password: string) => Promise<boolean>;
  loading: boolean;
  errorMessage: string;
};

const ENTRY_COPY = {
  staff: {
    badge: "评估与管理",
    title: "登录专业工作台",
    login: {
      subtitle: "进入评估执行、记录查看与结果管理。",
      helper: "请输入已授权账号后继续。",
      submit: "登录并进入工作台",
      footnote: "登录后将优先进入评估或管理页面。",
    },
    register: {
      subtitle: "创建新的工作账号，用于测试或接入环境。",
      helper: "请输入要创建的工作账号信息。",
      submit: "创建工作账号",
      footnote: "注册通过后将进入工作台页面。",
    },
  },
  patient: {
    badge: "陪伴入口",
    title: "登录语音陪伴",
    login: {
      subtitle: "进入语音陪伴、日常交流与轻量互动。",
      helper: "请输入账号信息后继续。",
      submit: "登录并继续",
      footnote: "登录后将直接进入陪伴会话页面。",
    },
    register: {
      subtitle: "创建独立账号，用于进入陪伴与互动场景。",
      helper: "请输入要创建的陪伴账号信息。",
      submit: "创建陪伴账号",
      footnote: "注册通过后将直接进入陪伴页面。",
    },
  },
} as const;

export default function LoginCard({
  authEntry,
  onLogin,
  onRegister,
  loading,
  errorMessage,
}: LoginCardProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");

  const isRegister = mode === "register";
  const copy = ENTRY_COPY[authEntry];
  const modeCopy = isRegister ? copy.register : copy.login;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError("");

    if (!username.trim() || !password) {
      setLocalError("请输入用户名和密码。");
      return;
    }

    const action = isRegister ? onRegister : onLogin;
    if (!action) {
      setLocalError("当前暂不开放注册。");
      return;
    }

    const ok = await action(username.trim(), password);
    if (!ok && !errorMessage) {
      setLocalError(
        isRegister ? "注册失败，请检查输入内容。" : "登录失败，请检查账号和密码。"
      );
    }
  }

  return (
    <div className="auth-login-card">
      <span
        className={`auth-login-badge ${authEntry === "patient" ? "auth-login-badge--patient" : "auth-login-badge--staff"}`}
      >
        {copy.badge}
      </span>

      <h2 className="auth-login-title">{copy.title}</h2>
      <p className="auth-login-subtitle">{modeCopy.subtitle}</p>

      <div className="auth-mode-switch" role="tablist" aria-label="认证模式">
        <button
          type="button"
          role="tab"
          aria-selected={!isRegister}
          className={`auth-mode-btn ${!isRegister ? "is-active" : ""}`}
          onClick={() => {
            setLocalError("");
            setMode("login");
          }}
        >
          登录
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isRegister}
          className={`auth-mode-btn ${isRegister ? "is-active" : ""}`}
          onClick={() => {
            setLocalError("");
            setMode("register");
          }}
        >
          注册
        </button>
      </div>

      <form className="auth-form" onSubmit={handleSubmit}>
        <p className="auth-form-helper">{modeCopy.helper}</p>

        <div className="auth-field">
          <label className="auth-field-label">用户名</label>
          <div className="auth-input-wrap">
            <UserRound className="auth-input-icon" size={18} strokeWidth={2} />
            <input
              className="auth-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="请输入用户名"
              autoComplete="username"
            />
          </div>
        </div>

        <div className="auth-field">
          <label className="auth-field-label">密码</label>
          <div className="auth-input-wrap">
            <KeyRound className="auth-input-icon" size={18} strokeWidth={2} />
            <input
              className="auth-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入密码"
              autoComplete={isRegister ? "new-password" : "current-password"}
            />
          </div>
        </div>

        {(localError || errorMessage) && (
          <div className="auth-error">{localError || errorMessage}</div>
        )}

        <button
          className={`auth-submit ${authEntry === "patient" ? "auth-submit--patient" : ""}`}
          type="submit"
          disabled={loading}
        >
          {loading ? "正在处理…" : modeCopy.submit}
        </button>

        <p className="auth-footnote">{modeCopy.footnote}</p>
      </form>
    </div>
  );
}
