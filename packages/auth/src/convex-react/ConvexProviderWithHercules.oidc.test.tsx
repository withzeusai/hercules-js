import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { render, waitFor } from "@testing-library/react";
import {
  ErrorResponse,
  InMemoryWebStorage,
  User,
  UserManager,
  WebStorageStateStore,
  type UserManagerSettings,
} from "oidc-client-ts";
import { useAuth as useOidcAuth } from "react-oidc-context";
import { HerculesAuthProvider } from "../react/HerculesAuthProvider.js";
import { ConvexProviderWithHerculesAuth } from "./ConvexProviderWithHercules.js";

type ConvexAuth = {
  isLoading: boolean;
  fetchAccessToken: (args: { forceRefreshToken: boolean }) => Promise<string | null>;
};

const AUTHORITY = "https://auth.example.com";
const CLIENT_ID = "test-client";

function jwt(claims: Record<string, unknown>): string {
  return `${btoa(JSON.stringify({ alg: "RS256" }))}.${btoa(JSON.stringify(claims))}.signature`;
}

let convexAuth: ConvexAuth | null = null;
let oidcError: unknown;

vi.mock("convex/react", () => ({
  ConvexProviderWithAuth: ({
    children,
    useAuth,
  }: {
    children: ReactNode;
    useAuth: () => ConvexAuth;
  }) => {
    convexAuth = useAuth();
    return children;
  },
}));

function OidcErrorProbe() {
  oidcError = useOidcAuth().error;
  return null;
}

async function renderWithRealOidc(userManagerSettings?: Partial<UserManagerSettings>) {
  render(
    <HerculesAuthProvider
      authority={AUTHORITY}
      client_id={CLIENT_ID}
      userManagerSettings={userManagerSettings}
    >
      <ConvexProviderWithHerculesAuth client={{} as never}>
        <OidcErrorProbe />
      </ConvexProviderWithHerculesAuth>
    </HerculesAuthProvider>,
  );
  await waitFor(() => expect(convexAuth?.isLoading).toBe(false));
  return convexAuth!;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  convexAuth = null;
  oidcError = undefined;
});

// Goes through react-oidc-context's real provider, whose signinSilent resolves
// null on failure instead of throwing.
describe("ConvexProviderWithHerculesAuth with the real react-oidc-context provider", () => {
  it("retries a lost refresh reply through the real user manager", async () => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: AUTHORITY, aud: CLIENT_ID, sub: "end-user", iat: now };
    const store = new InMemoryWebStorage();
    const userStore = new WebStorageStateStore({ store });
    await userStore.set(
      `user:${AUTHORITY}:${CLIENT_ID}`,
      new User({
        access_token: "access",
        refresh_token: "refresh",
        token_type: "Bearer",
        expires_at: now + 3600,
        profile: { ...claims, exp: now + 3600 },
      }).toStorageString(),
    );
    const freshIdToken = jwt({ ...claims, exp: now + 9000 });
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        Response.json({ access_token: "a2", token_type: "Bearer", id_token: freshIdToken }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const auth = await renderWithRealOidc({
      userStore,
      metadata: { issuer: AUTHORITY, token_endpoint: `${AUTHORITY}/token` },
    });
    vi.useFakeTimers();

    const token = auth.fetchAccessToken({ forceRefreshToken: true });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await token).toBe(freshIdToken);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns null on invalid_grant at once and records the error in auth state", async () => {
    const signinSilent = vi
      .spyOn(UserManager.prototype, "signinSilent")
      .mockRejectedValue(new ErrorResponse({ error: "invalid_grant" }));
    const auth = await renderWithRealOidc();

    expect(await auth.fetchAccessToken({ forceRefreshToken: true })).toBeNull();
    expect(signinSilent).toHaveBeenCalledOnce();
    await waitFor(() => expect(oidcError).toMatchObject({ message: "invalid_grant" }));
  });
});
