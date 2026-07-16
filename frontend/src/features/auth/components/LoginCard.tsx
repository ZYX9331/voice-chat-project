import { Building2, KeyRound, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { RegisterInput } from "@features/auth/api/authApi";
import type { AuthEntry } from "@features/auth/authEntry";

type RegisterRole = NonNullable<RegisterInput["role"]>;

type LoginCardProps = {
  authEntry: AuthEntry;
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister?: (input: RegisterInput) => Promise<boolean>;
  loading: boolean;
  errorMessage: string;
};

const LOGIN_COPY = {
  staff: {
    badge: "评估与管理",
    title: "登录专业工作台",
    subtitle: "进入评估执行、记录查看与结果管理。",
    helper: "请输入已授权账号后继续。",
    submit: "登录并进入工作台",
    footnote: "登录后将根据账号权限进入评估或管理页面。",
  },
  patient: {
    badge: "陪伴入口",
    title: "登录语音陪伴",
    subtitle: "进入语音陪伴、日常交流与轻量互动。",
    helper: "请输入账号信息后继续。",
    submit: "登录并继续",
    footnote: "登录后将根据账号类型进入相应功能页面。",
  },
} as const;

const REGISTER_COPY: Record<
  RegisterRole,
  {
    badge: string;
    title: string;
    subtitle: string;
    helper: string;
    submit: string;
    footnote: string;
    switchText: string;
    switchHint: string;
  }
> = {
  user: {
    badge: "普通用户注册",
    title: "创建认知陪伴账号",
    subtitle: "用于保存陪伴记录、认知练习进度和个人筛查相关结果。",
    helper: "默认创建普通用户账号，请填写基础登录信息。",
    submit: "注册并开始使用",
    footnote: "注册成功后将进入语音陪伴页面。管理员账号由系统开通。",
    switchText: "我是医护或机构工作人员",
    switchHint: "用于为来访者进行 MoCA 筛查与记录管理。",
  },
  clinician: {
    badge: "专业账号注册",
    title: "创建专业筛查账号",
    subtitle: "用于 MoCA 筛查执行、记录归档与机构场景协作。",
    helper: "请填写账号信息和工作单位，系统会用于筛查记录和定向题地点素材。",
    submit: "注册并进入筛查工作台",
    footnote: "注册成功后将进入 MoCA 筛查工作台。管理员账号由系统开通。",
    switchText: "返回普通用户注册",
    switchHint: "普通用户账号用于语音陪伴和个人记录。",
  },
};

export default function LoginCard({
  authEntry,
  onLogin,
  onRegister,
  loading,
  errorMessage,
}: LoginCardProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [organization, setOrganization] = useState("");
  const [localError, setLocalError] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [registerRole, setRegisterRole] = useState<RegisterRole>("user");

  const isRegister = mode === "register";
  const loginCopy = LOGIN_COPY[authEntry];
  const registerCopy = REGISTER_COPY[registerRole];
  const displayCopy = isRegister ? registerCopy : loginCopy;
  let visualEntry: AuthEntry = authEntry;
  if (isRegister) {
    visualEntry = registerRole === "user" ? "patient" : "staff";
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError("");

    if (!username.trim() || !password) {
      setLocalError("请输入用户名和密码。");
      return;
    }

    if (!isRegister) {
      const ok = await onLogin(username.trim(), password);
      if (!ok && !errorMessage) {
        setLocalError("登录失败，请检查账号和密码。");
      }
      return;
    }

    if (!onRegister) {
      setLocalError("当前暂不开放注册。");
      return;
    }

    const passwordLength = Array.from(password).length;
    if (passwordLength < 6 || passwordLength > 128) {
      setLocalError("密码长度需为 6–128 个字符。");
      return;
    }

    if (password !== confirmPassword) {
      setLocalError("两次输入的密码不一致，请重新确认。");
      return;
    }

    const trimmedOrganization = organization.trim();
    if (registerRole === "clinician" && !trimmedOrganization) {
      setLocalError("医护或机构工作人员注册时，请填写工作单位。");
      return;
    }

    const ok = await onRegister({
      username: username.trim(),
      password,
      role: registerRole,
      organization: registerRole === "clinician" ? trimmedOrganization : undefined,
    });
    if (!ok && !errorMessage) {
      setLocalError("注册失败，请检查输入内容。");
    }
  }

  function switchToLogin() {
    setLocalError("");
    setConfirmPassword("");
    setMode("login");
  }

  function switchToRegister() {
    setLocalError("");
    setConfirmPassword("");
    setMode("register");
    setRegisterRole("user");
  }

  function toggleRegisterRole() {
    setLocalError("");
    setConfirmPassword("");
    setRegisterRole((current) => (current === "user" ? "clinician" : "user"));
  }

  return (
    <div className="auth-login-card">
      <span
        className={`auth-login-badge ${visualEntry === "patient" ? "auth-login-badge--patient" : "auth-login-badge--staff"}`}
      >
        {displayCopy.badge}
      </span>

      <h2 className="auth-login-title">{displayCopy.title}</h2>
      <p className="auth-login-subtitle">{displayCopy.subtitle}</p>

      <div className="auth-mode-switch" role="tablist" aria-label="认证模式">
        <button
          type="button"
          role="tab"
          aria-selected={!isRegister}
          className={`auth-mode-btn ${!isRegister ? "is-active" : ""}`}
          onClick={switchToLogin}
        >
          登录
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isRegister}
          className={`auth-mode-btn ${isRegister ? "is-active" : ""}`}
          onClick={switchToRegister}
        >
          注册
        </button>
      </div>

      <form className="auth-form" onSubmit={handleSubmit}>
        <p className="auth-form-helper">{displayCopy.helper}</p>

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
              minLength={isRegister ? 6 : undefined}
              maxLength={isRegister ? 128 : undefined}
            />
          </div>
        </div>

        {isRegister && (
          <div className="auth-field">
            <label className="auth-field-label" htmlFor="auth-confirm-password">
              确认密码
            </label>
            <div className="auth-input-wrap">
              <KeyRound className="auth-input-icon" size={18} strokeWidth={2} />
              <input
                autoComplete="new-password"
                className="auth-input"
                id="auth-confirm-password"
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="请再次输入密码"
                required
                type="password"
                value={confirmPassword}
                minLength={6}
                maxLength={128}
              />
            </div>
          </div>
        )}

        {isRegister && registerRole === "clinician" && (
          <div className="auth-field">
            <label className="auth-field-label">工作单位/机构</label>
            <div className="auth-input-wrap">
              <Building2 className="auth-input-icon" size={18} strokeWidth={2} />
              <input
                className="auth-input"
                value={organization}
                onChange={(e) => setOrganization(e.target.value)}
                placeholder="如：XX 医院记忆门诊、社区卫生服务中心"
                autoComplete="organization"
              />
            </div>
          </div>
        )}

        {isRegister && (
          <p className="auth-register-switch-note">
            <button
              type="button"
              className="auth-inline-link"
              onClick={toggleRegisterRole}
            >
              {registerCopy.switchText}
            </button>
            <span>{registerCopy.switchHint}</span>
          </p>
        )}

        {(localError || errorMessage) && (
          <div className="auth-error">{localError || errorMessage}</div>
        )}

        <button
          className={`auth-submit ${visualEntry === "patient" ? "auth-submit--patient" : ""}`}
          type="submit"
          disabled={loading}
        >
          {loading ? "正在处理…" : displayCopy.submit}
        </button>

        <p className="auth-footnote">{displayCopy.footnote}</p>
      </form>
    </div>
  );
}
