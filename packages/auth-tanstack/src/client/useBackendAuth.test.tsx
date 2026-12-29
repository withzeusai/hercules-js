// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useBackendAuth } from "./useBackendAuth.js";

const mockGetIdToken = vi.fn();

let mockAuthState: Record<string, unknown> = {};
let mockIdTokenState: Record<string, unknown> = {};

vi.mock("./HerculesAuthProvider", () => ({
  useAuth: () => mockAuthState,
}));

vi.mock("./useIdToken", () => ({
  useIdToken: () => mockIdTokenState,
}));

const USER = { id: "user_1", email: "a@b.c" };
const TOKEN = "header.payload.sig";

interface StateOverrides {
  user?: unknown;
  loading?: boolean;
  idToken?: string | undefined;
  tokenLoading?: boolean;
}

function setState(overrides: StateOverrides = {}) {
  const { user = USER as unknown, loading = false, tokenLoading = false } = overrides;
  // Not a destructuring default: `{ idToken: undefined }` is a case under
  // test, and a default would turn it back into a token.
  const idToken = "idToken" in overrides ? overrides.idToken : TOKEN;
  mockAuthState = { user, loading };
  mockIdTokenState = { idToken, loading: tokenLoading, getIdToken: mockGetIdToken };
}

beforeEach(() => {
  mockGetIdToken.mockReset();
  setState();
});

describe("useBackendAuth", () => {
  it("is authenticated once the session has an ID token", () => {
    const { result } = renderHook(() => useBackendAuth());
    expect(result.current).toMatchObject({ isLoading: false, isAuthenticated: true });
  });

  it("is loading, not authenticated, while a session's token is still on its way", () => {
    setState({ idToken: undefined, tokenLoading: true });
    const { result } = renderHook(() => useBackendAuth());
    expect(result.current).toMatchObject({ isLoading: true, isAuthenticated: false });
  });

  it("is signed out when there is no user, or a session yields no ID token", () => {
    setState({ user: null, idToken: undefined });
    expect(renderHook(() => useBackendAuth()).result.current).toMatchObject({
      isLoading: false,
      isAuthenticated: false,
    });
    setState({ idToken: undefined });
    expect(renderHook(() => useBackendAuth()).result.current).toMatchObject({
      isLoading: false,
      isAuthenticated: false,
    });
  });

  it("stays out of the loading state while an authenticated session refreshes", () => {
    setState({ tokenLoading: true });
    const { result } = renderHook(() => useBackendAuth());
    expect(result.current).toMatchObject({ isLoading: false, isAuthenticated: true });
  });

  it("hands back the store's token whether or not a refresh is forced", async () => {
    mockGetIdToken.mockResolvedValue(TOKEN);
    const { result } = renderHook(() => useBackendAuth());
    expect(await result.current.fetchAccessToken({ forceRefreshToken: false })).toBe(TOKEN);
    expect(await result.current.fetchAccessToken({ forceRefreshToken: true })).toBe(TOKEN);
    expect(mockGetIdToken).toHaveBeenCalledTimes(2);
  });

  it("answers null, without throwing, when the store has no token or fails", async () => {
    const { result } = renderHook(() => useBackendAuth());
    mockGetIdToken.mockResolvedValueOnce(undefined);
    expect(await result.current.fetchAccessToken({ forceRefreshToken: false })).toBeNull();
    mockGetIdToken.mockRejectedValueOnce(new Error("offline"));
    expect(await result.current.fetchAccessToken({ forceRefreshToken: true })).toBeNull();
  });

  it("keeps the fetcher's identity for one user, and changes it for another", () => {
    const { result, rerender } = renderHook(() => useBackendAuth());
    const first = result.current.fetchAccessToken;
    setState({ tokenLoading: true });
    rerender();
    expect(result.current.fetchAccessToken).toBe(first);
    setState({ user: { id: "user_2", email: "b@b.c" } });
    rerender();
    expect(result.current.fetchAccessToken).not.toBe(first);
  });
});
