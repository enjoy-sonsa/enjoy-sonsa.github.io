/**
 * OAuth proxy for Decap CMS + GitHub.
 * Deploy this file to the existing Worker:
 * enjoysonsa-cms-auth.skyleap-45b.workers.dev
 *
 * Required Worker secrets:
 *   GITHUB_OAUTH_ID
 *   GITHUB_OAUTH_SECRET
 *
 * This Worker only handles the OAuth popup flow. It does not access or modify
 * the website DNS, GitHub repository, or website content by itself.
 */
const CMS_ORIGIN = "https://enjoysonsa.com";
const COOKIE_NAME = "decap_oauth_state";
const COOKIE_MAX_AGE = 600;

function secureHeaders(extra = {}) {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    ...extra,
  };
}

function randomState() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function htmlPage(message, status = 400) {
  return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>로그인 오류</title><body><p>${message}</p></body></html>`, {
    status,
    headers: secureHeaders({ "Content-Type": "text/html; charset=utf-8" }),
  });
}

function callbackPage(token) {
  const safeToken = JSON.stringify(token).replace(/</g, "\\u003c");
  const cmsOrigin = JSON.stringify(CMS_ORIGIN);
  const html = `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>로그인 완료</title></head>
<body><p>관리자 로그인 확인 중입니다. 이 창은 자동으로 닫힙니다.</p>
<script>
(() => {
  const token = ${safeToken};
  const cmsOrigin = ${cmsOrigin};
  if (!window.opener) {
    document.body.textContent = "로그인 창을 연 관리자 화면으로 돌아가 다시 시도해 주세요.";
    return;
  }
  const sendToken = (event) => {
    if (event.origin !== cmsOrigin) return;
    window.removeEventListener("message", sendToken);
    window.opener.postMessage(
      "authorization:github:success:" + JSON.stringify({ token }),
      cmsOrigin
    );
    window.close();
  };
  window.addEventListener("message", sendToken);
  window.opener.postMessage("authorizing:github", cmsOrigin);
})();
</script></body></html>`;
  return new Response(html, {
    headers: secureHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    }),
  });
}

async function handleAuth(url, env) {
  if (!env.GITHUB_OAUTH_ID || !env.GITHUB_OAUTH_SECRET) {
    return htmlPage("인증 설정이 아직 완료되지 않았습니다.", 503);
  }

  const provider = url.searchParams.get("provider");
  if (provider !== "github") return htmlPage("지원하지 않는 로그인 제공자입니다.", 400);

  const state = randomState();
  const callback = `https://${url.hostname}/callback?provider=github`;
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_OAUTH_ID);
  authorize.searchParams.set("redirect_uri", callback);
  authorize.searchParams.set("scope", "public_repo,user");
  authorize.searchParams.set("state", state);

  return new Response(null, {
    status: 302,
    headers: secureHeaders({
      Location: authorize.toString(),
      "Set-Cookie": `${COOKIE_NAME}=${state}; Path=/callback; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
    }),
  });
}

async function handleCallback(request, url, env) {
  const provider = url.searchParams.get("provider");
  if (provider !== "github") return htmlPage("지원하지 않는 로그인 제공자입니다.", 400);

  const error = url.searchParams.get("error");
  if (error) return htmlPage("GitHub 로그인이 취소되었거나 승인되지 않았습니다.");

  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  const savedState = getCookie(request, COOKIE_NAME);
  if (!code || !returnedState || !savedState || !safeEqual(returnedState, savedState)) {
    return htmlPage("로그인 확인 정보가 일치하지 않습니다. 관리자 화면에서 다시 로그인해 주세요.", 400);
  }

  const callback = `https://${url.hostname}/callback?provider=github`;
  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: env.GITHUB_OAUTH_ID,
      client_secret: env.GITHUB_OAUTH_SECRET,
      code,
      redirect_uri: callback,
    }),
  });

  if (!tokenResponse.ok) return htmlPage("GitHub 인증 서버와 통신하지 못했습니다.", 502);
  const tokenData = await tokenResponse.json();
  if (!tokenData.access_token) return htmlPage("GitHub에서 접근 토큰을 받지 못했습니다.", 502);

  const response = callbackPage(tokenData.access_token);
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", `${COOKIE_NAME}=; Path=/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET") return htmlPage("허용되지 않은 요청입니다.", 405);
    if (url.pathname === "/auth") return handleAuth(url, env);
    if (url.pathname === "/callback") return handleCallback(request, url, env);
    if (url.pathname === "/") {
      return new Response("Decap CMS OAuth proxy is ready.", {
        headers: secureHeaders({ "Content-Type": "text/plain; charset=utf-8" }),
      });
    }
    return new Response("Not found", { status: 404, headers: secureHeaders() });
  },
};
