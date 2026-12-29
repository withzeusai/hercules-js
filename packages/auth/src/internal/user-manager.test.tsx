import { act, renderHook, waitFor } from "@testing-library/react";
import {
  InMemoryWebStorage,
  User,
  UserManager,
  WebStorageStateStore,
  type NavigateParams,
  type UserManagerSettings,
} from "oidc-client-ts";
import { AuthProvider, useAuth } from "react-oidc-context";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HerculesUserManager } from "./user-manager";

const AUTHORITY = "https://tenant.hercules-auth.com";
const END_SESSION = "https://auth.example.com/api/auth/oauth2/end-session";
const CLIENT_ID = "configured-client";
const RETURN_URI = "https://app.example.com";
const managers: UserManager[] = [];

function token(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "RS256" })}.${encode(claims)}.synthetic-signature`;
}

function user(idToken?: string, profile: Record<string, unknown> = {}): User {
  const now = Math.floor(Date.now() / 1000);
  return new User({
    id_token: idToken,
    access_token: "opaque-access-token",
    refresh_token: "opaque-refresh-token",
    token_type: "Bearer",
    scope: "openid offline_access",
    expires_at: now + 3600,
    profile: {
      iss: AUTHORITY,
      aud: CLIENT_ID,
      sub: "end-user",
      iat: now,
      exp: now + 3600,
      ...profile,
    },
  });
}

function fixture(
  settings: Partial<UserManagerSettings> = {},
  Manager: typeof UserManager = HerculesUserManager,
) {
  const events: string[] = [];
  const navigate = vi.fn(async (params: NavigateParams) => {
    events.push("navigate");
    return { url: params.url };
  });
  const close = vi.fn();
  const navigator = {
    prepare: vi.fn(async () => ({ navigate, close })),
    callback: vi.fn(async () => {}),
  };
  const manager = new Manager(
    {
      authority: AUTHORITY,
      client_id: CLIENT_ID,
      redirect_uri: `${RETURN_URI}/auth/callback`,
      post_logout_redirect_uri: RETURN_URI,
      automaticSilentRenew: false,
      userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
      stateStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
      metadata: {
        issuer: AUTHORITY,
        authorization_endpoint: `${AUTHORITY}/api/auth/oauth2/authorize`,
        end_session_endpoint: END_SESSION,
        revocation_endpoint: `${AUTHORITY}/api/auth/oauth2/revoke`,
      },
      ...settings,
    },
    navigator,
    navigator,
    navigator,
  );
  manager.events.addUserUnloaded(() => {
    events.push("unloaded");
  });
  managers.push(manager);
  return { manager, navigate, close, events };
}

function navigationUrl(navigate: ReturnType<typeof fixture>["navigate"]): URL {
  const params = navigate.mock.calls[0]?.[0];
  expect(params).toBeDefined();
  return new URL(params!.url);
}

const GATE_LOGOUT = "/_hercules/gate/callback/logout";

function stubProviderFetch(providerFetch: typeof fetch): void {
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === GATE_LOGOUT) return Promise.resolve(new Response(null, { status: 204 }));
    return providerFetch(input, init);
  });
}

beforeEach(() => {
  stubProviderFetch(vi.fn().mockRejectedValue(new Error("Unexpected provider fetch")));
});

afterEach(async () => {
  for (const manager of managers.splice(0)) {
    manager.stopSilentRenew();
    await manager.events.unload();
  }
  vi.unstubAllGlobals();
});

describe("HerculesUserManager signoutRedirect", () => {
  it.each([
    { name: "missing", sid: undefined },
    { name: "null", sid: null },
    { name: "empty", sid: "" },
    { name: "numeric", sid: 0 },
    { name: "boolean", sid: false },
    { name: "an array", sid: [] },
    { name: "an object", sid: {} },
  ])("uses confirmation when the literal ID-token sid is $name", async ({ sid }) => {
    const { manager, navigate, events } = fixture();
    const fetch = vi.fn();
    stubProviderFetch(fetch);
    await manager.storeUser(user(token({ sid }), { sid: "profile-is-not-the-ID-token" }));

    await manager.signoutRedirect();

    const url = navigationUrl(navigate);
    expect(url.origin + url.pathname).toBe(END_SESSION);
    expect(url.searchParams.has("id_token_hint")).toBe(false);
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(url.searchParams.get("post_logout_redirect_uri")).toBe(RETURN_URI);
    expect(await manager.getUser()).toBeNull();
    expect(events).toEqual(["unloaded", "navigate"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses configured routing instead of claims in the omitted hint", async () => {
    const { manager, navigate } = fixture();
    await manager.storeUser(
      user(token({ sid: null, iss: "https://untrusted.example.com", aud: "another-client" })),
    );

    await manager.signoutRedirect();

    const url = navigationUrl(navigate);
    expect(url.origin + url.pathname).toBe(END_SESSION);
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
  });

  it("includes the configured client even without a return URI", async () => {
    const { manager, navigate } = fixture({ post_logout_redirect_uri: "" });
    await manager.storeUser(user(token({ sid: null })));

    await manager.signoutRedirect();

    const url = navigationUrl(navigate);
    expect(url.searchParams.has("post_logout_redirect_uri")).toBe(false);
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
  });

  it.each([
    {
      name: "a session-bound token whose profile omits sid",
      idToken: token({ sid: "session-id" }),
      extraQueryParams: {},
    },
    { name: "an unreadable token", idToken: "not-a-jwt", extraQueryParams: {} },
    { name: "no ID token", idToken: undefined, extraQueryParams: {} },
    {
      name: "duplicate hints",
      idToken: token({ sid: null }),
      extraQueryParams: { id_token_hint: token({ sid: null }) },
    },
    {
      name: "a different explicit client",
      idToken: token({ sid: null }),
      extraQueryParams: { client_id: "another-client" },
    },
  ])("keeps the upstream URL byte-for-byte for $name", async ({ idToken, extraQueryParams }) => {
    const original = fixture({ extraQueryParams }, UserManager);
    const adapted = fixture({ extraQueryParams });
    await original.manager.storeUser(user(idToken));
    await adapted.manager.storeUser(user(idToken));

    await original.manager.signoutRedirect();
    await adapted.manager.signoutRedirect();

    expect(adapted.navigate.mock.calls[0]?.[0]).toEqual(original.navigate.mock.calls[0]?.[0]);
    expect(adapted.events).toEqual(original.events);
  });

  it("leaves duplicate client IDs to existing provider validation", async () => {
    const settings = {
      metadata: {
        issuer: AUTHORITY,
        end_session_endpoint: `${END_SESSION}?client_id=${CLIENT_ID}`,
      },
      extraQueryParams: { client_id: CLIENT_ID },
    };
    const original = fixture(settings, UserManager);
    const adapted = fixture(settings);
    await original.manager.storeUser(user(token({ sid: null })));
    await adapted.manager.storeUser(user(token({ sid: null })));

    await original.manager.signoutRedirect();
    await adapted.manager.signoutRedirect();

    expect(adapted.navigate.mock.calls[0]?.[0]).toEqual(original.navigate.mock.calls[0]?.[0]);
  });

  it.each(["signoutPopup", "signoutSilent"] as const)("does not change %s", async (method) => {
    const { manager, navigate } = fixture();
    const idToken = token({ sid: null });
    await manager.storeUser(user(idToken));

    await manager[method]();

    expect(navigationUrl(navigate).searchParams.get("id_token_hint")).toBe(idToken);
  });

  it("does not replace an explicitly supplied session-bound hint", async () => {
    const { manager, navigate } = fixture();
    const supplied = token({ sid: "explicit-session" });
    await manager.storeUser(user(token({ sid: null })));

    await manager.signoutRedirect({ id_token_hint: supplied });

    expect(navigationUrl(navigate).searchParams.get("id_token_hint")).toBe(supplied);
  });

  it("preserves state storage, callback data, and navigator parameters", async () => {
    const { manager, navigate } = fixture({ iframeScriptOrigin: "https://bridge.example.com" });
    await manager.storeUser(user(token({ sid: null })));

    await manager.signoutRedirect({ state: { returnTo: "/settings" }, url_state: "client-state" });

    const url = navigationUrl(navigate);
    const state = url.searchParams.get("state");
    expect(state).toContain("client-state");
    expect(navigate.mock.calls[0]?.[0].scriptOrigin).toBe("https://bridge.example.com");
    const callback = await manager.signoutRedirectCallback(
      `${RETURN_URI}?state=${encodeURIComponent(state!)}`,
    );
    expect(callback.userState).toEqual({ returnTo: "/settings" });
  });

  it.each([
    { types: undefined, expected: ["access_token", "refresh_token"] },
    { types: ["refresh_token"] as const, expected: ["refresh_token"] },
  ])("preserves configured revocation order: $expected", async ({ types, expected }) => {
    const { manager, navigate, events } = fixture({
      revokeTokensOnSignout: true,
      ...(types ? { revokeTokenTypes: [...types] } : {}),
    });
    const fetch = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      events.push(`revoke:${body.get("token_type_hint")}`);
      return new Response("{}", { headers: { "content-type": "application/json" } });
    });
    stubProviderFetch(fetch);
    await manager.storeUser(user(token({ sid: null })));

    await manager.signoutRedirect();

    expect(events).toEqual(["unloaded", ...expected.map((type) => `revoke:${type}`), "navigate"]);
    expect(navigationUrl(navigate).searchParams.has("id_token_hint")).toBe(false);
  });

  it("does not reread a user written after the upstream removal", async () => {
    const { manager, navigate, events } = fixture();
    await manager.storeUser(user(token({ sid: null })));
    const readUser = vi.spyOn(manager.settings.userStore, "get");
    manager.events.addUserUnloaded(async () => {
      await manager.storeUser(user(token({ sid: null, iat: 2 })));
    });

    await manager.signoutRedirect();

    expect(readUser).toHaveBeenCalledOnce();
    expect(events).toEqual(["unloaded", "navigate"]);
    expect(navigationUrl(navigate).searchParams.has("id_token_hint")).toBe(false);
  });

  it("delegates navigator failure and close to the upstream error path", async () => {
    const { manager, navigate, close, events } = fixture();
    const error = new Error("navigation failed");
    navigate.mockRejectedValueOnce(error);
    await manager.storeUser(user(token({ sid: null })));

    await expect(manager.signoutRedirect()).rejects.toThrow(error);

    expect(close).toHaveBeenCalledOnce();
    expect(events).toEqual(["unloaded"]);
  });

  it("removes the session before trying revocation and still ends it when revocation fails", async () => {
    const { manager, navigate, events } = fixture({ revokeTokensOnSignout: true });
    const attempts: string[] = [];
    stubProviderFetch(async (_input, init) => {
      expect(await manager.getUser()).toBeNull();
      attempts.push(new URLSearchParams(String(init?.body)).get("token_type_hint")!);
      throw new Error("revocation failed");
    });
    await manager.storeUser(user(token({ sid: "active" })));

    await manager.signoutRedirect();

    expect(attempts).toEqual(["access_token", "refresh_token"]);
    expect(navigate).toHaveBeenCalledOnce();
    expect(events).toEqual(["unloaded", "navigate"]);
    expect(await manager.getUser()).toBeNull();
  });

  it("clears the app gate and a corrupt user before failed provider discovery", async () => {
    const { manager } = fixture({ metadata: undefined });
    await manager.settings.userStore.set(`user:${AUTHORITY}:${CLIENT_ID}`, "{broken");
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(await manager.getUser()).toBeNull();
      if (input === GATE_LOGOUT) return new Response(null, { status: 204 });
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetch);

    await expect(manager.signoutRedirect()).rejects.toThrow();

    expect(fetch).toHaveBeenCalledWith(
      GATE_LOGOUT,
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "manual",
        signal: expect.any(AbortSignal),
      }),
    );
    expect(await manager.getUser()).toBeNull();
  });

  it("keeps callback state through token rotation only in this sign-in", async () => {
    const { manager } = fixture({
      metadata: { issuer: AUTHORITY, token_endpoint: `${AUTHORITY}/token` },
    });
    let rotation = 0;
    stubProviderFetch(async () =>
      Response.json({
        access_token: "rotated",
        token_type: "Bearer",
        refresh_token: `rotated-${++rotation}`,
      }),
    );
    const state = { returnTo: "/notes/1?q=hello#section" };
    await manager.storeUser(new User({ ...user(), userState: state }));
    expect((await manager.getUser())?.state).toBeUndefined();
    expect((await manager.signinSilent())?.state).toEqual(state);
    expect((await manager.signinSilent())?.state).toEqual(state);
    expect((await manager.getUser())?.state).toBeUndefined();

    // A new login in a second tab replaces the persisted session.
    const other = fixture({ userStore: manager.settings.userStore });
    await other.manager.storeUser(user());
    expect((await manager.signinSilent())?.state).toBeUndefined();

    await manager.storeUser(new User({ ...user(), userState: state }));
    await manager.removeUser();
    await manager.storeUser(user());
    expect((await manager.signinSilent())?.state).toBeUndefined();
  });

  it("a refresh that arrives after logout cannot restore the session", async () => {
    const { manager } = fixture({
      metadata: { issuer: AUTHORITY, token_endpoint: `${AUTHORITY}/token` },
    });
    let received!: () => void;
    const pending = new Promise<void>((resolve) => {
      received = resolve;
    });
    let respond!: (value: Response) => void;
    stubProviderFetch(async () => {
      received();
      return new Promise<Response>((resolve) => {
        respond = resolve;
      });
    });
    await manager.storeUser(user());
    const refreshing = manager.signinSilent();

    await pending;
    await manager.signoutRedirect();
    respond(Response.json({ access_token: "rotated", token_type: "Bearer" }));

    await expect(refreshing).rejects.toThrow("session changed");
    expect(await manager.getUser()).toBeNull();
  });

  it("times out a stalled discovery without navigating when it eventually completes", async () => {
    vi.useFakeTimers();
    try {
      const { manager, navigate } = fixture();
      let release!: (url: string) => void;
      vi.spyOn(manager.metadataService, "getEndSessionEndpoint").mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      await manager.storeUser(user());
      const timedOut = expect(manager.signoutRedirect()).rejects.toThrow("too long");

      await vi.advanceTimersByTimeAsync(5000);
      await timedOut;
      expect(await manager.getUser()).toBeNull();

      release(END_SESSION);
      await vi.advanceTimersByTimeAsync(0);
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([404, 405])(
    "clears local state on a standalone app returning %i at the gate path",
    async (status) => {
      const { manager, navigate } = fixture({ metadata: { issuer: AUTHORITY } });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status })));
      await manager.storeUser(user());

      await manager.signoutRedirect();

      expect(await manager.getUser()).toBeNull();
      expect(navigate).not.toHaveBeenCalled();
    },
  );

  it("reports an unsuccessful gate response after removing the local session", async () => {
    const { manager, navigate } = fixture();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await manager.storeUser(user());

    await expect(manager.signoutRedirect()).rejects.toThrow("sign-in cookie");

    expect(await manager.getUser()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("HerculesUserManager signoutRedirect inside a frame", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function simulateFrame() {
    vi.spyOn(window, "top", "get").mockReturnValue({} as Window);
  }

  function stubEndSession(events: string[]) {
    const fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
      if (init?.mode === "no-cors") {
        events.push("end-session");
      } else {
        events.push(`revoke:${new URLSearchParams(String(init?.body)).get("token_type_hint")}`);
      }
      return new Response("{}", { headers: { "content-type": "application/json" } });
    });
    stubProviderFetch(fetch);
    return fetch;
  }

  function endSessionUrl(fetch: ReturnType<typeof stubEndSession>): URL {
    const call = fetch.mock.calls.find(([, init]) => init?.mode === "no-cors");
    expect(call).toBeDefined();
    return new URL(String(call![0]));
  }

  it("retries gate cleanup with the original provider session hint, then forgets it", async () => {
    simulateFrame();
    const { manager } = fixture();
    const idToken = token({ sid: "session-before-gate-failure" });
    await manager.storeUser(user(idToken));
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    await expect(manager.signoutRedirect()).rejects.toThrow("sign-in cookie");
    expect(await manager.getUser()).toBeNull();
    await manager.signoutRedirect();
    await manager.signoutRedirect();

    const hints = fetch.mock.calls
      .filter(([, init]) => init?.mode === "no-cors")
      .map(([url]) => new URL(String(url)).searchParams.get("id_token_hint"));
    expect(hints).toEqual([idToken, null]);
  });

  it("uses the current user's hint if someone signs in between logout attempts", async () => {
    simulateFrame();
    const { manager } = fixture();
    await manager.storeUser(user(token({ sid: "previous" })));
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    await expect(manager.signoutRedirect()).rejects.toThrow("sign-in cookie");

    const current = token({ sid: "current" });
    await manager.storeUser(user(current));
    const fetch = stubEndSession([]);
    await manager.signoutRedirect();
    expect(endSessionUrl(fetch).searchParams.get("id_token_hint")).toBe(current);
  });

  it.each([
    { name: "a different top window", top: () => ({}) as Window },
    {
      name: "an inaccessible top window",
      top: (): Window => {
        throw new DOMException("Blocked a frame", "SecurityError");
      },
    },
  ])("ends the session in the background under $name", async ({ top }) => {
    vi.spyOn(window, "top", "get").mockImplementation(top);
    const { manager, navigate, events } = fixture();
    const fetch = stubEndSession(events);
    const idToken = token({ sid: "session-id" });
    await manager.storeUser(user(idToken));

    await manager.signoutRedirect();

    expect(navigate).not.toHaveBeenCalled();
    expect(events).toEqual(["unloaded", "end-session"]);
    const url = endSessionUrl(fetch);
    expect(url.origin + url.pathname).toBe(END_SESSION);
    expect(url.searchParams.get("id_token_hint")).toBe(idToken);
    expect(url.searchParams.get("post_logout_redirect_uri")).toBe(RETURN_URI);
    expect(fetch).toHaveBeenCalledWith(url.toString(), {
      mode: "no-cors",
      credentials: "omit",
      signal: expect.any(AbortSignal),
    });
    expect(await manager.getUser()).toBeNull();
  });

  it("applies the sessionless hint transform to the background request", async () => {
    simulateFrame();
    const { manager, navigate, events } = fixture();
    const fetch = stubEndSession(events);
    await manager.storeUser(user(token({ sid: null })));

    await manager.signoutRedirect();

    expect(navigate).not.toHaveBeenCalled();
    const url = endSessionUrl(fetch);
    expect(url.searchParams.has("id_token_hint")).toBe(false);
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
  });

  it("keeps navigating when the app redirects its top window", async () => {
    simulateFrame();
    const { manager, navigate, events } = fixture({ redirectTarget: "top" });
    const fetch = stubEndSession(events);
    await manager.storeUser(user(token({ sid: "session-id" })));

    await manager.signoutRedirect();

    expect(navigate).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps configured revocation before the background request", async () => {
    simulateFrame();
    const { manager, navigate, events } = fixture({ revokeTokensOnSignout: true });
    stubEndSession(events);
    await manager.storeUser(user(token({ sid: "session-id" })));

    await manager.signoutRedirect();

    expect(navigate).not.toHaveBeenCalled();
    expect(events).toEqual([
      "unloaded",
      "revoke:access_token",
      "revoke:refresh_token",
      "end-session",
    ]);
  });

  it("signs out locally when the background request fails", async () => {
    simulateFrame();
    const { manager, close, events } = fixture();
    stubProviderFetch(
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await manager.storeUser(user(token({ sid: "session-id" })));

    await expect(manager.signoutRedirect()).resolves.toBeUndefined();

    expect(close).not.toHaveBeenCalled();
    expect(events).toEqual(["unloaded"]);
    expect(await manager.getUser()).toBeNull();
  });

  it("stops waiting for a background request that hangs", async () => {
    simulateFrame();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    const { manager, events } = fixture();
    stubProviderFetch(
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        init?.signal?.throwIfAborted();
        return new Promise<Response>(() => {});
      }),
    );
    await manager.storeUser(user(token({ sid: "session-id" })));

    await expect(manager.signoutRedirect()).resolves.toBeUndefined();

    expect(timeout).toHaveBeenCalledWith(5000);
    expect(events).toEqual(["unloaded"]);
  });

  it("settles the React navigator action as signed out", async () => {
    simulateFrame();
    const { manager, events } = fixture();
    stubEndSession(events);
    await manager.storeUser(user(token({ sid: "session-id" })));
    const { result } = renderHook(() => useAuth(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <AuthProvider userManager={manager}>{children}</AuthProvider>
      ),
    });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(async () => {
      await result.current.signoutRedirect();
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.activeNavigator).toBeUndefined();
    expect(result.current.error).toBeUndefined();
  });
});
