import { ArrowLeft, ArrowRight, HeartHandshake, Stethoscope } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { AuthEntry } from "@features/auth/authEntry";
import CursorGlow from "./CursorGlow";
import "./auth.css";

type AuthScreenProps = {
  children: ReactNode;
  entry: AuthEntry;
  onEntryChange: (entry: AuthEntry) => void;
  onEntryHome?: () => void;
  initialView?: "home" | "login";
};

const HERO_COPY = {
  home: {
    eyebrow: "认知健康平台",
    title: (
      <>
        评估与陪伴，
        <br />
        同一份<em>专业</em>的关怀
      </>
    ),
    body:
      "面向认知健康的双场景服务平台。AI 语音驱动，隐私优先，以温和的方式守护每一段日常。",
    pills: ["专业评估体系", "AI 语音陪伴", "温和可信"],
    highlights: [
      {
        label: "专业体系",
        text: "基于标准化评估流程，清晰、可追溯，辅助专业判断。",
      },
      {
        label: "温和体验",
        text: "浅色界面、自然对话、零学习门槛，适合每一位使用者。",
      },
    ],
  },
  staff: {
    eyebrow: "专业评估入口",
    title: (
      <>
        专业评估
        <br />
        与<em>高效管理</em>
      </>
    ),
    body: "继续进行认知评估执行、记录查看与团队协作。标准化流程，每一步都清晰。",
    pills: ["标准化流程", "记录可追溯", "高效协作"],
    highlights: [
      {
        label: "适用人群",
        text: "专业评估人员、社区工作者及项目管理者。",
      },
      {
        label: "进入后",
        text: "登录后将根据账号类型进入相应功能页面。",
      },
    ],
  },
  patient: {
    eyebrow: "语音陪伴入口",
    title: (
      <>
        日常陪伴，
        <br />
        <em>自然对话</em>
      </>
    ),
    body: "进入语音互动与日常交流。温和的界面，自然的对话——陪伴就在身边。",
    pills: ["自然交流", "温和界面", "打开即聊"],
    highlights: [
      {
        label: "适用场景",
        text: "日常聊天、情绪陪伴与轻量互动，不涉及评估功能。",
      },
      {
        label: "进入后",
        text: "登录后将根据账号类型进入相应功能页面。",
      },
    ],
  },
} as const;

const ENTRY_CARDS: Array<{
  type: AuthEntry;
  badge: string;
  title: string;
  desc: string;
  icon: typeof Stethoscope;
}> = [
  {
    type: "staff",
    badge: "专业入口",
    title: "评估与管理",
    desc: "执行认知评估、查看记录与管理结果。",
    icon: Stethoscope,
  },
  {
    type: "patient",
    badge: "陪伴入口",
    title: "语音陪伴",
    desc: "进入语音互动、日常聊天与轻量交流。",
    icon: HeartHandshake,
  },
];

export default function AuthScreen({
  children,
  entry,
  onEntryChange,
  onEntryHome,
  initialView = "home",
}: AuthScreenProps) {
  const [view, setView] = useState<"home" | "login">(initialView);

  const hero = HERO_COPY[view === "home" ? "home" : entry];

  useEffect(() => {
    setView(initialView);
  }, [initialView]);

  function handleSelectCard(type: AuthEntry) {
    onEntryChange(type);
    setView("login");
  }

  function handleBack() {
    setView("home");
    onEntryHome?.();
  }

  return (
    <div className="auth-shell desktop-ui">
      <CursorGlow />
      <div className="auth-orb auth-orb--1" />
      <div className="auth-orb auth-orb--2" />
      <div className="auth-orb auth-orb--3" />
      <div className="auth-layout">
        <section className="auth-hero">
          <div className="auth-brand-row">
            <div className="auth-brand-mark" aria-hidden="true">
              <img src="/logo.svg" alt="" />
            </div>
            <div className="auth-brand-copy">
              <div className="auth-hero-eyebrow">{hero.eyebrow}</div>
              <p className="auth-hero-kicker">筛查与陪伴双入口</p>
            </div>
          </div>

          <h1 className="auth-hero-title">{hero.title}</h1>
          <p className="auth-hero-body">{hero.body}</p>

          <div className="auth-hero-pills" aria-label="平台特点">
            {hero.pills.map((pill) => (
              <span key={pill} className="auth-hero-pill">
                {pill}
              </span>
            ))}
          </div>

          <div className="auth-hero-highlights">
            {hero.highlights.map((item) => (
              <div key={item.label} className="auth-highlight-card">
                <span className="auth-highlight-label">{item.label}</span>
                <p className="auth-highlight-text">{item.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="auth-content">
          {view === "home" ? (
            <div className="auth-content-panel auth-fade-up auth-fade-up--1">
              <div className="auth-content-header">
                <span className="auth-content-label">登录入口</span>
                <h2 className="auth-content-title">请选择当前使用场景</h2>
                <p className="auth-content-copy">
                  保持一个主入口，根据当前身份与目标进入对应流程。
                </p>
              </div>

              <div className="auth-entry-grid">
                {ENTRY_CARDS.map((card, index) => {
                  const Icon = card.icon;

                  return (
                    <button
                      key={card.type}
                      type="button"
                      className={`auth-entry-card auth-entry-card--${card.type} auth-fade-up auth-fade-up--${index + 2}`}
                      onClick={() => handleSelectCard(card.type)}
                    >
                      <div className="auth-entry-card-top">
                        <span className={`auth-entry-badge auth-entry-badge--${card.type}`}>
                          {card.badge}
                        </span>
                        <span className="auth-entry-arrow">
                          进入
                          <ArrowRight size={15} strokeWidth={2.1} />
                        </span>
                      </div>

                      <div className="auth-entry-icon">
                        <Icon size={18} strokeWidth={2.1} />
                      </div>
                      <div className="auth-entry-card-title">{card.title}</div>
                      <p className="auth-entry-card-desc">{card.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="auth-login-shell auth-fade-up auth-fade-up--1">
              <button type="button" className="auth-back-btn" onClick={handleBack}>
                <ArrowLeft size={15} strokeWidth={2.2} />
                返回入口选择
              </button>
              {children}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
