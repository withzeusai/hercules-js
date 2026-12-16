// @vitest-environment jsdom
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientUserInfo } from "../types";

const actions = vi.hoisted(() => ({
  checkSessionAction: vi.fn(),
  getAuthAction: vi.fn(),
  getSignOutUrl: vi.fn(),
  refreshAuthAction: vi.fn(),
  getSessionTokensAction: vi.fn(),
  refreshSessionTokensAction: vi.fn(),
}));

vi.mock("../server/actions", () => actions);

import { HerculesAuthProvider, useAuth } from "./HerculesAuthProvider";
import { idTokenStore, tokenSource, tokenStore } from "./tokenStore";

const SIGNED_IN: ClientUserInfo = {
  user: {
    id: "user_1",
    email: "ada@example.com",
    emailVerified: true,
    firstName: null,
    lastName: null,
    profilePictureUrl: null,
  },
  sessionId: "session_1",
  roles: [],
  permissions: [],
  entitlements: [],
  featureFlags: [],
};

function UserEmail() {
  const { user } = useAuth();
  return <span>{user ? user.email : "signed out"}</span>;
}

function renderProvider(initialAuth: ClientUserInfo | { user: null } = SIGNED_IN) {
  const onSessionExpired = vi.fn();
  const view = render(
    <HerculesAuthProvider initialAuth={initialAuth} onSessionExpired={onSessionExpired}>
      <UserEmail />
    </HerculesAuthProvider>,
  );
  return { ...view, onSessionExpired };
}

beforeEach(() => {
  vi.clearAllMocks();
  tokenSource.reset();
  // What the server returns once the session cookie no longer unseals.
  actions.getSessionTokensAction.mockResolvedValue({ serverTime: Date.now() });
});

afterEach(cleanup);

describe("HerculesAuthProvider when a token read comes back empty", () => {
  it("moves to signed out once the server confirms the session is gone", async () => {
    actions.checkSessionAction.mockResolvedValue(false);
    const { getByText, onSessionExpired } = renderProvider();

    await tokenSource.fetch();

    await waitFor(() => expect(getByText("signed out")).toBeTruthy());
    expect(actions.checkSessionAction).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it("keeps the user when the server still has a session", async () => {
    actions.checkSessionAction.mockResolvedValue(true);
    const { getByText, onSessionExpired } = renderProvider();

    await tokenSource.fetch();

    await waitFor(() => expect(actions.checkSessionAction).toHaveBeenCalledTimes(1));
    expect(getByText("ada@example.com")).toBeTruthy();
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it("leaves a signed-out page alone", async () => {
    renderProvider({ user: null });

    await tokenSource.fetch();

    expect(actions.checkSessionAction).not.toHaveBeenCalled();
  });

  it("stops listening once unmounted", async () => {
    const { unmount } = renderProvider();
    unmount();

    await tokenSource.fetch();

    expect(actions.checkSessionAction).not.toHaveBeenCalled();
  });
});

describe("HerculesAuthProvider sign-out", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  function renderAuth(initialAuth: ClientUserInfo | { user: null } = SIGNED_IN) {
    return renderHook(() => useAuth(), {
      wrapper: ({ children }) => (
        <HerculesAuthProvider initialAuth={initialAuth}>{children}</HerculesAuthProvider>
      ),
    });
  }

  it("retains the provider logout URL across gate failures after the app has signed out", async () => {
    const gate = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", gate);
    actions.getSignOutUrl.mockResolvedValueOnce({ url: "https://issuer.example/end" });
    const { result } = renderAuth();

    await act(async () => {
      await expect(result.current.signOut()).rejects.toThrow("Sign-out could not finish");
      await expect(result.current.signOut()).rejects.toThrow("Sign-out could not finish");
    });
    expect(actions.getSignOutUrl).toHaveBeenCalledOnce();
    expect(gate).toHaveBeenCalledTimes(2);
    expect(result.current.user).toBeNull();
    expect(result.current.signOutPending).toBe(true);
  });

  it("offers a retry after a reload without persisting the provider URL or signing out automatically", async () => {
    const gate = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", gate);
    actions.getSignOutUrl
      .mockResolvedValueOnce({ url: "https://issuer.example/end?id_token_hint=private" })
      .mockResolvedValueOnce({ url: window.location.href });
    const first = renderAuth();
    await act(async () => {
      await expect(first.result.current.signOut()).rejects.toThrow();
    });
    first.unmount();
    expect(Object.values(window.sessionStorage)).toEqual(["1"]);
    vi.stubGlobal("performance", { getEntriesByType: () => [{ type: "reload" }] });
    const reload = renderAuth({ user: null });
    expect(reload.result.current.user).toBeNull();
    expect(reload.result.current.signOutPending).toBe(true);
    expect(gate).toHaveBeenCalledOnce();
    await act(async () => reload.result.current.signOut());
    expect(gate).toHaveBeenCalledTimes(2);
    expect(reload.result.current.signOutPending).toBe(false);
    expect(window.sessionStorage.length).toBe(0);
    expect(actions.getSignOutUrl).toHaveBeenCalledTimes(2);
  });

  it("leaves a fresh navigation signed out after an abandoned retry", async () => {
    const first = renderWithFailingGate();
    await act(async () => {
      await expect(first.result.current.signOut()).rejects.toThrow();
    });
    first.unmount();
    vi.stubGlobal("performance", { getEntriesByType: () => [{ type: "navigate" }] });
    const fresh = renderAuth({ user: null });
    expect(fresh.result.current.signOutPending).toBe(false);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("shares a gate request between simultaneous clicks", async () => {
    const { result, fetch } = renderWithFailingGate();
    await act(async () => {
      const outcomes = await Promise.allSettled([
        result.current.signOut(),
        result.current.signOut(),
      ]);
      expect(outcomes.map((x) => x.status)).toEqual(["rejected", "rejected"]);
    });
    expect(actions.getSignOutUrl).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(result.current.signOutPending).toBe(true);
  });

  it("discards cached and in-flight tokens when the app session ends", async () => {
    const { result } = renderWithFailingGate();
    const tokens = { accessToken: "old-access", idToken: "old-id", serverTime: Date.now() };
    actions.getSessionTokensAction.mockResolvedValueOnce(tokens);
    await tokenSource.fetch();
    expect(idTokenStore.getSnapshot().token).toEqual("old-id");
    const late = Promise.withResolvers<typeof tokens>();
    actions.refreshSessionTokensAction.mockReturnValueOnce(late.promise);
    const refreshing = tokenStore.refreshToken();
    await act(async () => {
      await expect(result.current.signOut()).rejects.toThrow();
    });
    expect(idTokenStore.getSnapshot().token).toBeUndefined();
    expect(tokenStore.getSnapshot().token).toBeUndefined();
    actions.getSessionTokensAction.mockResolvedValueOnce({
      ...tokens,
      accessToken: "new-access",
      idToken: "new-id",
    });
    await tokenSource.fetch();
    late.resolve(tokens);
    expect(await refreshing).toBeUndefined();
    expect(idTokenStore.getSnapshot().token).toBe("new-id");
    expect(tokenStore.getSnapshot().token).toBe("new-access");
  });

  it("ignores a delayed expiry check while sign-out is in progress", async () => {
    const check = Promise.withResolvers<boolean>();
    actions.checkSessionAction.mockReturnValueOnce(check.promise);
    const expired = vi.fn();
    const { result } = renderHook(() => useAuth(), {
      wrapper: ({ children }) => (
        <HerculesAuthProvider initialAuth={SIGNED_IN} onSessionExpired={expired}>
          {children}
        </HerculesAuthProvider>
      ),
    });
    window.dispatchEvent(new Event("focus"));
    expect(actions.checkSessionAction).toHaveBeenCalledOnce();
    const action = Promise.withResolvers<{ url: string }>();
    actions.getSignOutUrl.mockReturnValueOnce(action.promise);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 })),
    );
    await act(async () => {
      const logout = result.current.signOut();
      check.resolve(false);
      await check.promise;
      action.resolve({ url: window.location.href });
      await expect(logout).rejects.toThrow();
    });
    expect(expired).not.toHaveBeenCalled();
    expect(result.current.signOutPending).toBe(true);
  });

  it("exposes the retry before the app action completes and drops it for a new session", async () => {
    const response = Promise.withResolvers<{ url: string }>();
    actions.getSignOutUrl.mockReturnValueOnce(response.promise);
    const first = renderAuth();
    let logout!: Promise<void>;
    act(() => {
      logout = first.result.current.signOut();
    });
    expect(first.result.current.signOutPending).toBe(true);
    expect(Object.values(window.sessionStorage)).toEqual(["1"]);
    first.unmount();
    const replacement = renderAuth({ ...SIGNED_IN, sessionId: "other" });
    expect(replacement.result.current.signOutPending).toBe(false);
    expect(window.sessionStorage.length).toBe(0);
    response.reject(new Error("offline"));
    await expect(logout).rejects.toThrow("offline");
  });

  it("shares the retry across controls when storage is blocked", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    const gate = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", gate);
    actions.getSignOutUrl.mockResolvedValueOnce({ url: window.location.href });
    const { result } = renderHook(() => [useAuth(), useAuth()] as const, {
      wrapper: ({ children }) => (
        <HerculesAuthProvider initialAuth={SIGNED_IN}>{children}</HerculesAuthProvider>
      ),
    });
    await act(async () => {
      await expect(result.current[0].signOut()).rejects.toThrow();
    });
    expect(result.current[1].signOutPending).toBe(true);
    expect(result.current[1].user).toBeNull();
    await act(async () => result.current[1].signOut());
    expect(result.current[0].signOutPending).toBe(false);
  });

  function renderWithFailingGate() {
    vi.spyOn(window, "top", "get").mockReturnValue({} as Window);
    const provider = new URL("https://issuer.example/end");
    provider.searchParams.set("post_logout_redirect_uri", window.location.href);
    actions.getSignOutUrl
      .mockResolvedValueOnce({ url: provider.href })
      .mockResolvedValue({ url: window.location.href });
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    const { result, unmount } = renderAuth();
    return { result, unmount, fetch, provider };
  }

  it.each([
    { name: "uses the retained provider URL when revalidation signs the app out", replaced: false },
    {
      name: "discards the old URL when a replacement session is seen and then clears",
      replaced: true,
    },
  ])("$name", async ({ replaced }) => {
    const { result, fetch, provider } = renderWithFailingGate();
    await act(async () => {
      await expect(result.current.signOut()).rejects.toThrow("Sign-out could not finish");
    });
    if (replaced) {
      // The same user can sign in again and get a different provider session.
      actions.refreshAuthAction.mockResolvedValueOnce({ ...SIGNED_IN, sessionId: "session_2" });
      await act(async () => {
        await result.current.refreshAuth();
      });
      expect(result.current.sessionId).toBe("session_2");
      expect(result.current.signOutPending).toBe(false);
    }
    actions.getAuthAction.mockResolvedValueOnce({ user: null });
    await act(async () => {
      await result.current.getAuth();
    });
    expect(result.current.user).toBeNull();

    await act(async () => {
      await result.current.signOut();
    });
    const providerRequests = fetch.mock.calls.filter(([, init]) => init?.mode === "no-cors");
    expect(providerRequests.map(([url]) => url)).toEqual(replaced ? [] : [provider.href]);
    expect(actions.getSignOutUrl).toHaveBeenCalledTimes(replaced ? 2 : 1);
  });

  it("retains the provider URL when an old auth refresh arrives after local sign-out", async () => {
    const { result, fetch, provider } = renderWithFailingGate();
    const response = Promise.withResolvers<ClientUserInfo>();
    actions.refreshAuthAction.mockReturnValueOnce(response.promise);
    let refreshing: ReturnType<typeof result.current.refreshAuth>;
    act(() => {
      refreshing = result.current.refreshAuth();
    });
    await act(async () => {
      await expect(result.current.signOut()).rejects.toThrow("Sign-out could not finish");
      actions.getAuthAction.mockResolvedValueOnce({ user: null });
      await result.current.getAuth();
    });
    expect(result.current.user).toBeNull();
    await act(async () => {
      response.resolve(SIGNED_IN);
      await refreshing;
    });
    expect(result.current.user).toBeNull();
    expect(result.current.signOutPending).toBe(true);
    await act(async () => {
      await result.current.signOut();
    });
    expect(actions.getSignOutUrl).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(provider.href, expect.objectContaining({ mode: "no-cors" }));
  });

  it("ignores a logout URL prepared after a different session takes over", async () => {
    const { result } = renderAuth();
    const check = Promise.withResolvers<boolean>();
    actions.checkSessionAction.mockReturnValueOnce(check.promise);
    window.dispatchEvent(new Event("focus"));
    expect(actions.checkSessionAction).toHaveBeenCalledOnce();
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    const response = Promise.withResolvers<{ url: string }>();
    actions.getSignOutUrl.mockReturnValueOnce(response.promise);
    let signingOut!: Promise<void>;
    act(() => {
      signingOut = result.current.signOut();
    });

    actions.getAuthAction.mockResolvedValueOnce({ ...SIGNED_IN, sessionId: "session_2" });
    await act(async () => {
      await result.current.getAuth();
    });
    expect(result.current.sessionId).toBe("session_2");
    const before = window.location.href;
    await act(async () => {
      check.resolve(false);
      await check.promise;
      response.resolve({ url: "#obsolete" });
      await signingOut;
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(window.location.href).toBe(before);
    expect(result.current.sessionId).toBe("session_2");
    expect(result.current.signOutPending).toBe(false);
  });

  it("keeps the current page and allows retry when the app action fails", async () => {
    actions.getSignOutUrl.mockRejectedValueOnce(new Error("network unavailable"));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { result } = renderAuth();
    await act(async () => {
      await expect(result.current.signOut()).rejects.toThrow("network unavailable");
    });
    expect(result.current.user?.id).toBe("user_1");
    expect(fetch).not.toHaveBeenCalled();
  });
});
