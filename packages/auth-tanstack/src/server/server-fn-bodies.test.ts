import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionData } from "./session";

vi.mock("./session-context", () => ({
  getResolvedSession: vi.fn(),
  refreshResolvedSession: vi.fn(),
}));

vi.mock("@tanstack/react-start/server", () => ({
  getRequest: vi.fn(),
  getCookies: vi.fn(() => ({})),
  setCookie: vi.fn(),
  deleteCookie: vi.fn(),
}));

// `signOutBody` throws the redirect; return a marker object so the test can
// catch it and inspect the options (headers) it was built with.
vi.mock("@tanstack/react-router", () => ({
  redirect: vi.fn((options: unknown) => ({ isRedirect: true, options })),
}));

vi.mock("openid-client", () => ({
  discovery: vi.fn(async () => ({ serverMetadata: () => ({}) })),
  None: vi.fn(() => undefined),
  randomPKCECodeVerifier: vi.fn(() => "test-verifier"),
  calculatePKCECodeChallenge: vi.fn(async () => "test-challenge"),
  randomState: vi.fn(() => "test-state"),
  buildAuthorizationUrl: vi.fn(),
  buildEndSessionUrl: vi.fn(),
}));

import { getCookies, getRequest, setCookie } from "@tanstack/react-start/server";
import { buildAuthorizationUrl } from "openid-client";
import { setAuthOptions } from "./auth-options";
import { decodePkceState, pkceCookieName } from "./config";
import { getResolvedSession } from "./session-context";
import {
  authorizationParameters,
  checkRecentAuthBody,
  getSignInUrlBody,
  signOutBody,
} from "./server-fn-bodies";

const FLOW = {
  redirectUri: "https://app.example.com/auth/callback",
  state: "s",
  codeChallenge: "c",
};

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const fakeJwt = (payload: object) => `${b64url({ alg: "none" })}.${b64url(payload)}.sig`;

function sessionWithAuthTime(authTime: unknown): SessionData {
  return {
    accessToken: "opaque-access-token",
    idToken: fakeJwt({ sub: "user-1", auth_time: authTime }),
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  };
}

beforeAll(() => {
  process.env.HERCULES_AUTH_ISSUER_URL = "https://issuer.example.com";
  process.env.HERCULES_AUTH_CLIENT_ID = "test-client";
  process.env.HERCULES_AUTH_COOKIE_PASSWORD = "test-password-at-least-32-characters-long";
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCookies).mockReturnValue({});
});

afterEach(() => {
  setAuthOptions({});
  vi.unstubAllEnvs();
});

describe("authorizationParameters", () => {
  it("uses the middleware scope when the call passes none", () => {
    setAuthOptions({ scope: "openid profile email offline_access" });
    expect(authorizationParameters({}, FLOW).scope).toBe("openid profile email offline_access");
  });

  it("falls back to HERCULES_AUTH_SCOPE when no middleware scope is set", () => {
    vi.stubEnv("HERCULES_AUTH_SCOPE", "openid offline_access");
    expect(authorizationParameters({}, FLOW).scope).toBe("openid offline_access");
  });

  it("lets a per-call scope win over the middleware and environment defaults", () => {
    setAuthOptions({ scope: "openid profile email offline_access" });
    vi.stubEnv("HERCULES_AUTH_SCOPE", "openid offline_access");
    expect(authorizationParameters({ scope: "openid" }, FLOW).scope).toBe("openid");
  });

  it("builds the base PKCE parameters with the default scope", () => {
    // offline_access is on by default so a refresh token is issued; without
    // one the session can never be renewed.
    expect(authorizationParameters({}, FLOW)).toEqual({
      redirect_uri: FLOW.redirectUri,
      scope: "openid profile email offline_access",
      state: "s",
      code_challenge: "c",
      code_challenge_method: "S256",
      prompt: "login",
    });
  });

  it("requires an explicit sign-in by default", () => {
    // The provider's single-sign-on session must not silently pick the account.
    expect(authorizationParameters({}, FLOW).prompt).toBe("login");
    expect(authorizationParameters({ maxAge: 300 }, FLOW)).toMatchObject({
      prompt: "login",
      max_age: "300",
    });
  });

  it.each(["none", "select_account", "consent", "login consent"])(
    "lets the caller override prompt with %j",
    (prompt) => {
      expect(authorizationParameters({ prompt }, FLOW).prompt).toBe(prompt);
    },
  );

  it("omits prompt when the caller passes an empty string", () => {
    expect(authorizationParameters({ prompt: "" }, FLOW)).not.toHaveProperty("prompt");
  });

  it("maps screenHint, maxAge, and loginHint onto their OIDC parameters", () => {
    const parameters = authorizationParameters(
      { screenHint: "sign-up", maxAge: 300, loginHint: "user@example.com", scope: "openid" },
      FLOW,
    );
    expect(parameters).toMatchObject({
      screen_hint: "sign-up",
      max_age: "300",
      login_hint: "user@example.com",
      scope: "openid",
    });
  });

  it("forwards max_age=0 (always force reauthentication)", () => {
    expect(authorizationParameters({ maxAge: 0 }, FLOW).max_age).toBe("0");
  });

  it("omits max_age for negative or absent values", () => {
    expect(authorizationParameters({ maxAge: -1 }, FLOW).max_age).toBeUndefined();
    expect(authorizationParameters({}, FLOW).max_age).toBeUndefined();
  });
});

it("binds a sign-in started from a server function to the current logout generation", async () => {
  vi.mocked(getCookies).mockReturnValue({ hercules_session_logout: "after-logout" });
  vi.mocked(getRequest).mockReturnValue(new Request("https://app.example.com/start"));
  vi.mocked(buildAuthorizationUrl).mockReturnValueOnce(
    new URL("https://issuer.example.com/authorize"),
  );
  await getSignInUrlBody();
  const [name, value] = vi.mocked(setCookie).mock.calls[0]!;
  expect(name).toBe(pkceCookieName("test-state"));
  expect(decodePkceState(value)?.logoutGeneration).toBe("after-logout");
});

describe("checkRecentAuthBody", () => {
  it("reports fresh when auth_time is within maxAge", async () => {
    const authTime = Math.floor(Date.now() / 1000) - 60;
    vi.mocked(getResolvedSession).mockResolvedValue(sessionWithAuthTime(authTime));

    const result = await checkRecentAuthBody({ maxAge: 300 });

    expect(result.isStale).toBe(false);
    expect(result.authenticatedAt).toEqual(new Date(authTime * 1000));
  });

  it("reports stale when auth_time is older than maxAge", async () => {
    const authTime = Math.floor(Date.now() / 1000) - 600;
    vi.mocked(getResolvedSession).mockResolvedValue(sessionWithAuthTime(authTime));

    expect((await checkRecentAuthBody({ maxAge: 300 })).isStale).toBe(true);
  });

  it("fails closed without a session", async () => {
    vi.mocked(getResolvedSession).mockResolvedValue(null);
    expect(await checkRecentAuthBody({ maxAge: 300 })).toEqual({
      authenticatedAt: null,
      isStale: true,
    });
  });

  it("fails closed for an expired (unrefreshable) session", async () => {
    vi.mocked(getResolvedSession).mockResolvedValue({
      accessToken: "at",
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });
    expect((await checkRecentAuthBody({ maxAge: 300 })).isStale).toBe(true);
  });

  it("fails closed when the session has no auth_time claim", async () => {
    vi.mocked(getResolvedSession).mockResolvedValue(sessionWithAuthTime(undefined));
    expect(await checkRecentAuthBody({ maxAge: 300 })).toEqual({
      authenticatedAt: null,
      isStale: true,
    });
  });
});

describe("signOutBody", () => {
  function signOutHeaders(thrown: unknown): string[] {
    const { options } = thrown as { options: { headers?: [string, string][] } };
    return (options.headers ?? []).map(([, header]) => header);
  }

  // openid-client reports no end_session_endpoint here, so the redirect target
  // is the post_logout_redirect_uri itself: exactly what the provider compares
  // against its registered list.
  it("posts back to the bare origin by default", async () => {
    vi.mocked(getRequest).mockReturnValue(new Request("https://app.example.com/account"));

    const thrown = await signOutBody().then(
      () => expect.unreachable("signOutBody must throw a redirect"),
      (error: unknown) => error,
    );

    expect((thrown as { options: { href: string } }).options.href).toBe("https://app.example.com");
  });

  it("posts back to the bare origin for a root returnTo", async () => {
    vi.mocked(getRequest).mockReturnValue(new Request("https://app.example.com/account"));

    const thrown = await signOutBody("/").then(
      () => expect.unreachable("signOutBody must throw a redirect"),
      (error: unknown) => error,
    );

    expect((thrown as { options: { href: string } }).options.href).toBe("https://app.example.com");
  });

  it("clears session cookies with the configured cookie domain", async () => {
    vi.stubEnv("HERCULES_AUTH_COOKIE_DOMAIN", ".example.com");
    vi.mocked(getRequest).mockReturnValue(new Request("https://app.example.com/account"));
    vi.mocked(getCookies).mockReturnValue({ "hercules_session.0": "sealed", other: "x" });

    const thrown = await signOutBody().then(
      () => expect.unreachable("signOutBody must throw a redirect"),
      (error: unknown) => error,
    );

    const headers = signOutHeaders(thrown).filter((header) => header.includes("Max-Age=0"));
    // Deletion must carry the same Domain the session was set with, or the
    // browser treats it as a different cookie and the session survives — and a
    // host-only cookie from before the domain was configured needs its own
    // host-only delete for the same reason.
    expect(headers).toHaveLength(2);
    expect(headers.every((h) => h.startsWith("hercules_session.0=;"))).toBe(true);
    expect(headers.every((h) => h.includes("Max-Age=0"))).toBe(true);
    expect(headers.filter((h) => h.includes("Domain=.example.com"))).toHaveLength(1);
  });

  it("cancels pending callbacks and clears the host gate even without a readable session", async () => {
    vi.stubEnv("HERCULES_AUTH_COOKIE_DOMAIN", ".example.com");
    vi.mocked(getRequest).mockReturnValue(new Request("https://app.example.com/"));
    vi.mocked(getCookies).mockReturnValue({
      hercules_pkce_first: "verifier",
      hercules_pkce_second: "another",
      "__Host-hercules_gate": "gate",
      preference: "keep",
    });

    const thrown = await signOutBody().catch((error: unknown) => error);
    const headers = signOutHeaders(thrown).filter((header) => header.includes("Max-Age=0"));
    expect(headers.map((header) => header.split("=")[0])).toEqual([
      "hercules_pkce_first",
      "hercules_pkce_second",
      "__Host-hercules_gate",
    ]);
    expect(
      headers.every(
        (h) =>
          h.includes("Path=/") &&
          h.includes("Max-Age=0") &&
          h.includes("Secure") &&
          !h.includes("Domain="),
      ),
    ).toBe(true);
  });

  it("clears session cookies without a Domain attribute when none is configured", async () => {
    vi.mocked(getRequest).mockReturnValue(new Request("https://app.example.com/account"));
    vi.mocked(getCookies).mockReturnValue({ "hercules_session.0": "sealed" });

    const thrown = await signOutBody().then(
      () => expect.unreachable("signOutBody must throw a redirect"),
      (error: unknown) => error,
    );

    const headers = signOutHeaders(thrown).filter((header) => header.includes("Max-Age=0"));
    expect(headers).toHaveLength(1);
    expect(headers[0]).not.toContain("Domain=");
  });
});
