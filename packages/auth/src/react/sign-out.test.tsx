import { act, renderHook, waitFor } from "@testing-library/react";
import { User } from "oidc-client-ts";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HerculesAuthProvider, useHerculesAuthProvider } from "./HerculesAuthProvider";
import { useAuth } from "./use-auth";
import { useUser } from "./use-user";

function wrapper({ children }: PropsWithChildren) {
  return (
    <HerculesAuthProvider
      authority="https://id.example.com"
      client_id="example"
      userManagerSettings={{
        metadata: {
          issuer: "https://id.example.com",
          end_session_endpoint: "https://id.example.com/logout",
        },
      }}
    >
      {children}
    </HerculesAuthProvider>
  );
}

async function mount() {
  const view = renderHook(
    () => ({
      first: useAuth(),
      second: useAuth(),
      user: useUser(),
      manager: useHerculesAuthProvider().userManager,
    }),
    { wrapper },
  );
  await waitFor(() => expect(view.result.current.first.isLoading).toBe(false));
  return view;
}

async function loadUser({ result }: Awaited<ReturnType<typeof mount>>) {
  const manager = result.current.manager;
  const user = new User({
    access_token: "test-token",
    token_type: "Bearer",
    profile: { iss: "https://id.example.com", aud: "example", sub: "user", iat: 1, exp: 2 },
  });
  await act(async () => {
    await manager.storeUser(user);
    await manager.events.load(user);
  });
}

const fetch = vi.fn<typeof globalThis.fetch>();
beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.spyOn(window, "top", "get").mockReturnValue({} as Window);
  fetch
    .mockReset()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("signing out through the provider", () => {
  it("shares a retry after local sign-out and clears the old navigator error on success", async () => {
    const view = await mount();
    await loadUser(view);
    const { result } = view;
    expect(result.current.first.isAuthenticated).toBe(true);
    await act(async () => {
      await expect(result.current.first.signout()).rejects.toThrow("Sign-out could not finish");
    });
    expect(result.current.second.isAuthenticated).toBe(false);
    expect(result.current.second.signOutPending).toBe(true);
    expect(result.current.second.error?.source).toBe("signoutRedirect");
    await act(() => result.current.second.signout());
    expect(result.current.first.signOutPending).toBe(false);
    expect(result.current.first.error).toBeUndefined();
    expect(result.current.user.error).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => String(url).split("?")[0])).toEqual([
      "/_hercules/gate/callback/logout",
      "/_hercules/gate/callback/logout",
      "https://id.example.com/logout",
    ]);
    expect(window.sessionStorage.length).toBe(0);

    await act(() =>
      result.current.manager.events._raiseSilentRenewError(new Error("renew failed")),
    );
    expect(result.current.first.error?.message).toBe("renew failed");
  });

  it.each(["reload", "navigate"])("restores the retry only on a reload (%s)", async (type) => {
    const first = await mount();
    await loadUser(first);
    await act(async () => {
      await expect(first.result.current.first.signout()).rejects.toThrow();
    });
    first.unmount();
    expect(Object.values(window.sessionStorage)).toEqual(["1"]);
    vi.stubGlobal("performance", {
      ...performance,
      now: performance.now.bind(performance),
      getEntriesByType: () => [{ type }],
    });
    const second = await mount();
    expect(second.result.current.first.isAuthenticated).toBe(false);
    expect(second.result.current.first.signOutPending).toBe(type === "reload");
    if (type === "reload") {
      await loadUser(second);
      expect(second.result.current.first.signOutPending).toBe(false);
    }
    expect(window.sessionStorage.length).toBe(0);
  });

  it("can retry when tab storage is blocked", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    const { result } = await mount();
    await act(async () => {
      await expect(result.current.first.signout()).rejects.toThrow();
    });
    expect(result.current.second.signOutPending).toBe(true);
    await act(() => result.current.second.signout());
    expect(result.current.first.signOutPending).toBe(false);
  });
});
