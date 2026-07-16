import type {
  SessionDetail,
  SessionMeta,
  StreamEvent,
} from "@features/chat/types/chat";
import { uid } from "./uid";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";

type MockRole = "user" | "clinician" | "admin";
type PublicRegisterRole = Exclude<MockRole, "admin">;

type MockUser = {
  id: string;
  username: string;
  role: MockRole;
  organization?: string;
};

type StoredUser = MockUser & {
  password: string;
};

type MockRegisterInput = {
  username: string;
  password: string;
  role?: PublicRegisterRole;
  organization?: string;
};

type MockSession = SessionDetail & {
  userId: string;
};

type MockState = {
  users: StoredUser[];
  sessions: MockSession[];
};

type ProactiveEventType = "idle_timeout" | "reopen_session";

const MOCK_STATE_KEY = "mock_backend_state_v1";
const TOKEN_PREFIX = "mock-token:";
const ADMIN_USERNAMES = new Set(["demo1", "zyx"]);

function nowIso() {
  return new Date().toISOString();
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function normalizeUsername(username: string) {
  return username.trim().toLowerCase();
}

function inferRole(username: string): MockRole {
  return ADMIN_USERNAMES.has(username) ? "admin" : "user";
}

function titleFromSeed(seedText?: string) {
  const trimmed = (seedText || "").trim();
  return trimmed ? trimmed.slice(0, 24) : "New Chat";
}

function buildAssistantReply(
  input: string,
  promptMode: string | undefined,
  inputType: "text" | "audio"
) {
  const normalizedInput = input.trim() || "（空内容）";
  if (promptMode === "companion") {
    return [
      "现在是前端-only 模式，回复来自本地 mock。",
      `我已经收到你的${inputType === "audio" ? "语音" : "文字"}内容：${normalizedInput}`,
      "你可以继续调样式、列表状态和聊天流转，不依赖后端。",
    ].join("");
  }

  return [
    "这是前端-only 模式下的本地模拟回复。",
    `当前输入：${normalizedInput}。`,
    "界面、会话列表和管理员抽屉都可以继续联调。",
  ].join("");
}

function splitText(text: string, size = 18) {
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += size) {
    chunks.push(text.slice(index, index + size));
  }
  return chunks.length > 0 ? chunks : [text];
}

function wait(ms = 80) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function saveState(state: MockState) {
  localStorage.setItem(MOCK_STATE_KEY, JSON.stringify(state));
}

function createSession(
  userId: string,
  title: string,
  messages: SessionDetail["messages"],
  promptMode: string = "companion"
) {
  const createdAt = nowIso();
  return {
    id: uid("mock_session"),
    userId,
    title,
    createdAt,
    updatedAt: createdAt,
    messages,
    promptMode,
    initiativeEnabled: true,
    initiativeMuted: false,
    unansweredInitiativeCount: 0,
    initiativeTriggerCount: 0,
    initiativeAcceptedCount: 0,
    lastInitiativeAcceptedAt: "",
    lastAssistantInitiativeAt: "",
  } satisfies MockSession;
}

function createDefaultState(): MockState {
  const adminId = uid("user");
  const designerId = uid("user");
  const welcomeAt = nowIso();

  return {
    users: [
      {
        id: adminId,
        username: "demo1",
        password: "demo1234",
        role: "admin",
      },
      {
        id: designerId,
        username: "designer",
        password: "demo1234",
        role: "user",
      },
    ],
    sessions: [
      createSession(adminId, "UI Draft Session", [
        {
          id: uid("msg"),
          role: "assistant",
          text: "Frontend-only mode is active. You can work on the UI without the backend.",
          createdAt: welcomeAt,
        },
      ]),
      createSession(designerId, "Landing Draft", [
        {
          id: uid("msg"),
          role: "assistant",
          text: "Use this local mock session to verify layout and interaction states.",
          createdAt: welcomeAt,
        },
      ]),
    ],
  };
}

function loadState() {
  const raw = localStorage.getItem(MOCK_STATE_KEY);
  if (!raw) {
    const initial = createDefaultState();
    saveState(initial);
    return initial;
  }

  try {
    const parsed = JSON.parse(raw) as MockState;
    if (!Array.isArray(parsed.users) || !Array.isArray(parsed.sessions)) {
      throw new Error("invalid mock state");
    }
    return parsed;
  } catch {
    const initial = createDefaultState();
    saveState(initial);
    return initial;
  }
}

function currentUserFromToken(token: string | null, state: MockState): MockUser | null {
  if (!token || !token.startsWith(TOKEN_PREFIX)) return null;
  const username = normalizeUsername(token.slice(TOKEN_PREFIX.length));
  const user = state.users.find((item) => item.username === username);
  return user ? toPublicUser(user) : null;
}

function ensureCurrentUser(state: MockState) {
  const user = currentUserFromToken(localStorage.getItem(AUTH_TOKEN_KEY), state);
  if (!user) {
    throw new Error("Not signed in. Please log in first.");
  }
  return user;
}

function ensureUserState(
  state: MockState,
  username: string,
  password: string,
  options?: { role?: MockRole; organization?: string }
) {
  const normalized = normalizeUsername(username);
  let user = state.users.find((item) => item.username === normalized);
  if (!user) {
    user = {
      id: uid("user"),
      username: normalized,
      password: password || "demo1234",
      role: options?.role || inferRole(normalized),
      organization: options?.organization?.trim() || undefined,
    };
    state.users.push(user);
    state.sessions.unshift(
      createSession(user.id, "New Mock Session", [
        {
          id: uid("msg"),
          role: "assistant",
          text: `Local mock account ${normalized} is ready.`,
          createdAt: nowIso(),
        },
      ])
    );
  } else if (password) {
    user.password = password;
  }
  return user;
}

function toPublicUser(user: StoredUser): MockUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    organization: user.organization,
  };
}

function cloneSession(session: MockSession): SessionDetail {
  return clone({
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messages: session.messages,
    promptMode: session.promptMode,
    initiativeEnabled: session.initiativeEnabled,
    initiativeMuted: session.initiativeMuted,
    unansweredInitiativeCount: session.unansweredInitiativeCount,
    initiativeTriggerCount: session.initiativeTriggerCount,
    initiativeAcceptedCount: session.initiativeAcceptedCount,
    lastInitiativeAcceptedAt: session.lastInitiativeAcceptedAt,
    lastAssistantInitiativeAt: session.lastAssistantInitiativeAt,
  });
}

function toSessionMeta(session: MockSession): SessionMeta {
  const lastMessage = [...session.messages]
    .reverse()
    .find((message) => Boolean(message.text?.trim()));

  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    lastPreview: lastMessage?.text?.slice(0, 80) || "",
    promptMode: session.promptMode,
  };
}

function ensureSessionForUser(
  state: MockState,
  user: MockUser,
  sessionId?: string | null,
  seedText?: string
) {
  const existing = state.sessions.find(
    (session) => session.id === sessionId && session.userId === user.id
  );
  if (existing) return existing;

  const created = createSession(user.id, titleFromSeed(seedText), []);
  state.sessions.unshift(created);
  return created;
}

function requireAdmin(user: MockUser) {
  if (user.role !== "admin") {
    throw new Error("admin required");
  }
}

export async function mockLogin(username: string, password: string) {
  const normalized = normalizeUsername(username);
  if (!normalized || !password.trim()) {
    throw new Error("Login failed: username and password are required.");
  }

  const state = loadState();
  const user = ensureUserState(state, normalized, password);
  saveState(state);

  return {
    token: `${TOKEN_PREFIX}${user.username}`,
    user: toPublicUser(user),
  };
}

export async function mockRegister(input: MockRegisterInput) {
  const normalized = normalizeUsername(input.username);
  const password = input.password || "";
  const role: PublicRegisterRole = input.role === "clinician" ? "clinician" : "user";
  const organization = (input.organization || "").trim();

  if (!normalized || !password.trim()) {
    throw new Error("Registration failed: username and password are required.");
  }
  if (role === "clinician" && !organization) {
    throw new Error("Registration failed: organization is required.");
  }

  const state = loadState();
  const existing = state.users.find((item) => item.username === normalized);
  if (existing) {
    throw new Error("Registration failed: username already exists.");
  }

  const user = ensureUserState(state, normalized, password, {
    role,
    organization,
  });
  saveState(state);

  return {
    token: `${TOKEN_PREFIX}${user.username}`,
    user: toPublicUser(user),
  };
}

export async function mockGetMe(token: string) {
  const state = loadState();
  const user = currentUserFromToken(token, state);
  if (!user) {
    throw new Error("Authentication failed: invalid token.");
  }
  return { user };
}

export async function mockFetchSessions() {
  const state = loadState();
  const user = ensureCurrentUser(state);
  const items = state.sessions
    .filter(
      (session) => session.userId === user.id && session.promptMode === "companion"
    )
    .sort((left, right) => (right.updatedAt || "").localeCompare(left.updatedAt || ""))
    .map(toSessionMeta);

  return { items };
}

export async function mockFetchSessionDetail(sessionId: string) {
  const state = loadState();
  const user = ensureCurrentUser(state);
  const session = state.sessions.find(
    (item) => item.id === sessionId && item.userId === user.id
  );
  if (!session) {
    throw new Error("Failed to load session detail.");
  }

  return cloneSession(session);
}

export async function mockDeleteSession(sessionId: string) {
  const state = loadState();
  const user = ensureCurrentUser(state);
  state.sessions = state.sessions.filter(
    (session) => !(session.id === sessionId && session.userId === user.id)
  );
  saveState(state);
}

export async function mockUpdateSessionSettings(
  sessionId: string,
  settings: {
    initiativeEnabled?: boolean;
    initiativeMuted?: boolean;
    unansweredInitiativeCount?: number;
  }
) {
  const state = loadState();
  const user = ensureCurrentUser(state);
  const session = state.sessions.find(
    (item) => item.id === sessionId && item.userId === user.id
  );
  if (!session) {
    throw new Error("Failed to update session settings.");
  }

  if (typeof settings.initiativeEnabled === "boolean") {
    session.initiativeEnabled = settings.initiativeEnabled;
  }
  if (typeof settings.initiativeMuted === "boolean") {
    session.initiativeMuted = settings.initiativeMuted;
  }
  if (typeof settings.unansweredInitiativeCount === "number") {
    session.unansweredInitiativeCount = settings.unansweredInitiativeCount;
  }
  session.updatedAt = nowIso();
  saveState(state);
}

export async function mockStreamSSE(
  url: string,
  options: RequestInit,
  onEvent: (event: StreamEvent) => void
) {
  const state = loadState();
  const user = ensureCurrentUser(state);
  const isAudioStream = url.includes("/chat/audio/stream");
  const isTextStream = url.includes("/chat/text/stream");

  if (!isAudioStream && !isTextStream) {
    throw new Error(`Unsupported mock stream url: ${url}`);
  }

  let promptMode = "screening";
  let sessionId = "";
  let transcript = "";
  let seedText = "";

  if (isAudioStream) {
    const form = options.body;
    if (!(form instanceof FormData)) {
      throw new Error("Mock audio stream expects FormData.");
    }
    sessionId = String(form.get("sessionId") || "");
    promptMode = String(form.get("promptMode") || "screening");
    transcript = "已收到一段语音（前端 mock 转写）";
    seedText = transcript;
  } else {
    const rawBody =
      typeof options.body === "string" ? options.body : String(options.body || "{}");
    const payload = JSON.parse(rawBody) as {
      text?: string;
      sessionId?: string | null;
      promptMode?: string;
    };
    transcript = payload.text?.trim() || "";
    promptMode = payload.promptMode || "screening";
    sessionId = payload.sessionId || "";
    seedText = transcript;
  }

  const session = ensureSessionForUser(state, user, sessionId, seedText);
  if (!session.title || session.title === "New Chat") {
    session.title = titleFromSeed(seedText);
  }
  session.promptMode = promptMode;

  const userMessage = {
    id: uid("msg"),
    role: "user" as const,
    text: transcript || (isAudioStream ? "语音消息" : "文本消息"),
    inputType: isAudioStream ? ("audio" as const) : ("text" as const),
    createdAt: nowIso(),
  };
  session.messages.push(userMessage);

  const assistantText = buildAssistantReply(
    transcript || "语音消息",
    promptMode,
    isAudioStream ? "audio" : "text"
  );
  const assistantMessage = {
    id: uid("msg"),
    role: "assistant" as const,
    text: assistantText,
    createdAt: nowIso(),
  };
  session.messages.push(assistantMessage);
  session.updatedAt = nowIso();
  saveState(state);

  onEvent({
    type: "start",
    sessionId: session.id,
    sessionTitle: session.title,
    ...(isAudioStream ? { transcript } : {}),
  });

  for (const chunk of splitText(assistantText)) {
    await wait();
    onEvent({ type: "delta", content: chunk });
  }

  await wait();
  onEvent({ type: "done" });
}

export async function mockRequestFullTts() {
  return null;
}

export async function mockFetchAdminSessions(userId?: string) {
  const state = loadState();
  const user = ensureCurrentUser(state);
  requireAdmin(user);

  const items = state.sessions
    .filter((session) => !userId || session.userId === userId)
    .sort((left, right) => (right.updatedAt || "").localeCompare(left.updatedAt || ""))
    .map((session) => ({
      ...toSessionMeta(session),
      userId: session.userId,
    }));

  return { items };
}

export async function mockFetchAdminSessionDetail(sessionId: string) {
  const state = loadState();
  const user = ensureCurrentUser(state);
  requireAdmin(user);

  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session) {
    throw new Error("Failed to load admin session detail.");
  }

  return {
    id: session.id,
    userId: session.userId,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messages: clone(session.messages).map((message) => ({
      role: message.role,
      text: message.text,
      createdAt: message.createdAt,
    })),
  };
}

export async function mockFetchAdminUsers() {
  const state = loadState();
  const user = ensureCurrentUser(state);
  requireAdmin(user);

  return {
    items: state.users.map((item) => ({
      id: item.id,
      username: item.username,
      role: item.role,
    })),
  };
}

export async function mockRequestProactive(
  sessionId: string,
  eventType: ProactiveEventType,
  idleSec?: number
) {
  void sessionId;
  void eventType;
  void idleSec;
  return { shouldInitiate: false as const };
}

export async function mockExportResearchMaterialsZip() {
  const state = loadState();
  const user = ensureCurrentUser(state);
  requireAdmin(user);

  const blob = new Blob(
    [
      [
        "frontend-only mock export",
        `user=${user.username}`,
        `sessions=${state.sessions.length}`,
      ].join("\n"),
    ],
    { type: "application/zip" }
  );

  return {
    blob,
    filename: "mock_research_materials.zip",
  };
}
