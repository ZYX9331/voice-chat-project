import { API_PROXY_PREFIXES } from "../src/shared/apiProxyPrefixes";

interface Env {
  BACKEND_ORIGIN: string;
}

type PagesContext<Bindings> = {
  request: Request;
  env: Bindings;
  next: () => Promise<Response>;
};

const API_PREFIXES: ReadonlySet<string> = new Set(API_PROXY_PREFIXES);

function isApiRequest(pathname: string) {
  const firstSegment = pathname.split("/")[1];
  return API_PREFIXES.has(firstSegment);
}

export const onRequest = async (context: PagesContext<Env>) => {
  const requestUrl = new URL(context.request.url);

  if (!isApiRequest(requestUrl.pathname)) {
    return context.next();
  }

  const configuredOrigin = context.env?.BACKEND_ORIGIN;
  const backendOrigin =
    typeof configuredOrigin === "string" && /^https:\/\//.test(configuredOrigin.trim())
      ? configuredOrigin.trim().replace(/\/+$/, "")
      : null;
  if (!backendOrigin) {
    return new Response("BACKEND_ORIGIN is not configured.", { status: 502 });
  }

  const upstreamUrl = `${backendOrigin}${requestUrl.pathname}${requestUrl.search}`;
  const headers = new Headers();
  for (const headerName of [
    "accept",
    "accept-language",
    "authorization",
    "content-type",
    "if-modified-since",
    "if-none-match",
    "range",
  ]) {
    const value = context.request.headers.get(headerName);
    if (value) headers.set(headerName, value);
  }
  headers.set("X-Forwarded-Host", requestUrl.host);
  headers.set("X-Forwarded-Proto", "https");

  try {
    return await fetch(upstreamUrl, {
      method: context.request.method,
      headers,
      body:
        context.request.method === "GET" || context.request.method === "HEAD"
          ? undefined
          : context.request.body,
      redirect: "manual",
    });
  } catch (error) {
    console.error("Backend proxy request failed", error);
    return new Response("Backend proxy request failed.", { status: 502 });
  }
};
