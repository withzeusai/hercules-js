import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, configure } from "@testing-library/react";
import { useAuth } from "./use-auth.js";

configure({ reactStrictMode: true });

// ---- Mocks ----

const mockSignoutRedirect = vi.fn();
const mockSigninRedirect = vi.fn();
let mockAuthState: Record<string, unknown> = {};

vi.mock("react-oidc-context", () => ({
  useAuth: () => mockAuthState,
}));

// ---- Helpers ----

function setAuthState(overrides: Record<string, unknown>) {
  mockAuthState = {
    isLoading: false,
    isAuthenticated: true,
    signoutRedirect: mockSignoutRedirect,
    signinRedirect: mockSigninRedirect,
    ...overrides,
  };
}

// ---- Tests ----

beforeEach(() => {
  setAuthState({});
  mockSignoutRedirect.mockReset();
  mockSigninRedirect.mockReset();
});

describe("useAuth", () => {
  it("returns the underlying auth state with a signout method", () => {
    const { result } = renderHook(() => useAuth());

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(typeof result.current.signout).toBe("function");
    expect(typeof result.current.signin).toBe("function");
  });

  it("spreads all properties from the oidc auth context", () => {
    setAuthState({ isAuthenticated: false, isLoading: true });

    const { result } = renderHook(() => useAuth());

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.isLoading).toBe(true);
  });

  it("runs signout through the active OIDC navigator", async () => {
    const { result } = renderHook(() => useAuth());
    await act(() => result.current.signout());
    expect(mockSignoutRedirect).toHaveBeenCalledOnce();
  });

  it("rejects when the OIDC navigator reports incomplete signout", async () => {
    mockSignoutRedirect.mockResolvedValue(null);
    const { result } = renderHook(() => useAuth());
    await expect(result.current.signout()).rejects.toThrow("Sign-out could not finish");
  });

  describe("signin", () => {
    it("passes the current URL as returnTo state by default", async () => {
      mockSigninRedirect.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth());

      await act(async () => {
        await result.current.signin();
      });

      expect(mockSigninRedirect).toHaveBeenCalledOnce();
      expect(mockSigninRedirect).toHaveBeenCalledWith({
        state: {
          returnTo: window.location.pathname + window.location.search + window.location.hash,
        },
      });
    });

    it("passes an explicit returnTo as state", async () => {
      mockSigninRedirect.mockResolvedValue(undefined);

      const { result } = renderHook(() => useAuth());

      await act(async () => {
        await result.current.signin({ returnTo: "/projects/42?tab=members" });
      });

      expect(mockSigninRedirect).toHaveBeenCalledOnce();
      expect(mockSigninRedirect).toHaveBeenCalledWith({
        state: { returnTo: "/projects/42?tab=members" },
      });
    });
  });

  describe("memoization", () => {
    it("returns a stable signout reference across rerenders with same deps", () => {
      const { result, rerender } = renderHook(() => useAuth());

      const firstSignout = result.current.signout;
      rerender();
      const secondSignout = result.current.signout;

      expect(firstSignout).toBe(secondSignout);
    });

    it("returns a stable signin reference across rerenders with same deps", () => {
      const { result, rerender } = renderHook(() => useAuth());

      const firstSignin = result.current.signin;
      rerender();
      const secondSignin = result.current.signin;

      expect(firstSignin).toBe(secondSignin);
    });
  });
});
