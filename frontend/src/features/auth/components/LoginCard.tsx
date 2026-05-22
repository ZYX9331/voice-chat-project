import { useState } from "react";
import type { FormEvent } from "react";

type LoginCardProps = {
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister?: (username: string, password: string) => Promise<boolean>;
  loading: boolean;
  errorMessage: string;
};

export default function LoginCard({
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError("");
    if (!username.trim() || !password) {
      setLocalError("请输入用户名和密码");
      return;
    }
    const action = isRegister ? onRegister : onLogin;
    if (!action) {
      setLocalError("当前不可注册");
      return;
    }
    const ok = await action(username.trim(), password);
    if (!ok && !errorMessage) {
      setLocalError(isRegister ? "注册失败，请检查输入" : "登录失败，请检查账号密码");
    }
  }

  return (
    <div className="auth-card">
      <div className="auth-title">语音聊天系统</div>
      <div className="auth-subtitle">
        {isRegister ? "创建账号并进入系统" : "请先登录以继续"}
      </div>

      <form className="auth-form" onSubmit={handleSubmit}>
        <label className="auth-label">
          用户名
          <input
            className="auth-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="请输入用户名"
            autoComplete="username"
          />
        </label>

        <label className="auth-label">
          密码
          <input
            className="auth-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入密码"
            autoComplete="current-password"
          />
        </label>

        {(localError || errorMessage) && (
          <div className="auth-error">{localError || errorMessage}</div>
        )}

        <button className="auth-submit" type="submit" disabled={loading}>
          {loading ? "处理中…" : isRegister ? "注册" : "登录"}
        </button>
      </form>

      <div className="auth-switch">
        {isRegister ? "已有账号？" : "还没有账号？"}
        <button
          type="button"
          className="auth-link"
          onClick={() => {
            setLocalError("");
            setMode(isRegister ? "login" : "register");
          }}
        >
          {isRegister ? "去登录" : "去注册"}
        </button>
      </div>
    </div>
  );
}
