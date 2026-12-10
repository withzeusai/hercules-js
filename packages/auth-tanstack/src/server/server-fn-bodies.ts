import { redirect } from "@tanstack/react-router";
import { deleteCookie, getCookies, getRequest, setCookie } from "@tanstack/react-start/server";
import * as client from "openid-client";

import { evaluateRecentAuth } from "../internal/recent-auth";
import type { NoUserInfo, UserInfo } from "../types";
import type { GetAuthURLOptions, RecentAuthResult, SignInUrlOptions } from "./auth";
import { collectClaims, userInfoFromSession } from "./claims";
import {
  SIGN_IN_COOKIE_MAX_AGE,
  defaultScope,
  encodePkceCookie,
  getConfig,
  pkceCookieName,
  sessionCookieDomain,
  staleSignInCookieNames,
} from "./config";
import { resolveLogoutLocation } from "./refresh";
import {
  cookieSecurity,
  resolvePostLogoutRedirectUri,
  resolveRedirectUri,
  toCookieSameSite,
} from "./request-url";
import { clearSessionCookies, isSessionExpired, logoutGeneration } from "./session";
import { getResolvedSession } from "./session-context";
import { readSession } from "./session-store";

// Bodies for the server functions in `auth.ts`. They live in this separate
// module, loaded via dynamic import from each handler, so nothing server-only
// (openid-client, cookie/session plumbing) is statically reachable from the
// root barrel — the client bundle must never pull this graph in.

/**
 * OIDC `prompt` sent when the caller passes none. The provider keeps its own
 * single-sign-on session, so without it a sign-in silently reuses whichever
 * account last signed in there, even in another app. `login` makes the user
 * sign in explicitly every time.
 */
const DEFAULT_PROMPT = "login";

/**
 * Map {@link GetAuthURLOptions} onto OIDC authorization-request parameters.
 * Pure so the option→parameter mapping can be unit-tested directly.
 */
export function authorizationParameters(
  options: Pick<GetAuthURLOptions, "screenHint" | "scope" | "maxAge" | "loginHint" | "prompt">,
  flow: { redirectUri: string; state: string; codeChallenge: string },
): Record<string, string> {
  const parameters: Record<string, string> = {
    redirect_uri: flow.redirectUri,
    scope: options.scope ?? defaultScope(),
    state: flow.state,
    code_challenge: flow.codeChallenge,
    code_challenge_method: "S256",
  };
  // An explicit empty string opts out of `prompt` entirely.
  const prompt = options.prompt ?? DEFAULT_PROMPT;
  if (prompt) parameters.prompt = prompt;
  if (options.screenHint) parameters.screen_hint = options.screenHint;
  // `max_age=0` is meaningful (always force reauthentication), so gate on type.
  if (typeof options.maxAge === "number" && options.maxAge >= 0) {
    parameters.max_age = String(Math.floor(options.maxAge));
  }
  if (options.loginHint) parameters.login_hint = options.loginHint;
  return parameters;
}

/**
 * Start an Authorization Code + PKCE flow: mint a verifier/state, stash them in
 * a short-lived state-keyed cookie (alongside any `returnPathname`), and return
 * the provider's authorization URL.
 *
 * **Side effect:** sets a `${PKCE_COOKIE_PREFIX}<state>` cookie. Call this on a
 * user action or from a redirect route — not prefetched in a loader to render a
 * link — or abandoned flows pile up verifier cookies (we bound, but don't
 * eliminate, the pile-up).
 */
async function generateAuthorizationUrl(options: GetAuthURLOptions = {}): Promise<string> {
  const request = getRequest();

  const codeVerifier = client.randomPKCECodeVerifier();
  const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
  const state = client.randomState();

  const redirectUri = resolveRedirectUri(request, options.redirectUri);

  const config = await getConfig();
  const authorizationUrl = client.buildAuthorizationUrl(
    config,
    authorizationParameters(options, { redirectUri, state, codeChallenge }),
  );

  // Over HTTPS default to SameSite=None; Secure so the cookie can be set even
  // when the app is embedded cross-site (this runs in a server-function fetch
  // response, and a SameSite=Lax cookie is dropped when set from a cross-site
  // response that isn't a top-level navigation). SameSite=None requires Secure,
  // so fall back to Lax over plain HTTP (local dev); overridable via
  // herculesAuthMiddleware({ cookieSameSite }).
  const { secure, sameSite } = cookieSecurity(request);
  const cookieName = pkceCookieName(state);
  const cookies = getCookies();
  setCookie(
    cookieName,
    encodePkceCookie(cookieName, {
      verifier: codeVerifier,
      returnPathname: options.returnPathname,
      redirectUri,
      logoutGeneration: logoutGeneration(cookies),
    }),
    {
      httpOnly: true,
      secure,
      sameSite: toCookieSameSite(sameSite),
      path: "/",
      maxAge: SIGN_IN_COOKIE_MAX_AGE,
    },
  );

  // Bound the number of pending verifier cookies. `getCookies()` reflects the
  // incoming request in the browser's order (the cookie just set is not
  // included), so this expires the oldest and keeps the most recent flows.
  // Clear with the same SameSite/Secure the cookies were set with so the
  // deletion is honored in the cross-site server-function context.
  for (const name of staleSignInCookieNames(Object.keys(cookies))) {
    deleteCookie(name, { path: "/", secure, sameSite: toCookieSameSite(sameSite) });
  }

  return authorizationUrl.toString();
}

/**
 * Backs `getAuth`: the current session mapped to {@link UserInfo}. Resolves via
 * the per-request session context, so an expired session with a refresh token
 * is transparently refreshed (and re-sealed onto the response) instead of
 * reported as signed out.
 */
export async function getAuthBody(): Promise<UserInfo | NoUserInfo> {
  const session = await getResolvedSession();
  if (!session) return { user: null };

  return userInfoFromSession(session);
}

/**
 * Backs `signOut`: clear the session cookies and redirect to the provider's
 * end-session URL (or `returnTo`). Reads the raw session (no auto-refresh) —
 * refreshing tokens just to discard them would be a wasted grant.
 *
 * With no session, skip the provider entirely: there is nothing to end, and a
 * hintless end-session request only earns the OP's confirmation page. The
 * cookie clear still runs, so a stale or unsealable cookie is swept up.
 */
export async function signOutBody(returnTo?: string): Promise<never> {
  const session = await readSession();

  const request = getRequest();
  const postLogoutRedirectUri = resolvePostLogoutRedirectUri(request, returnTo);
  const location = session
    ? await resolveLogoutLocation(postLogoutRedirectUri, session.idToken)
    : postLogoutRedirectUri;

  // Clear with the same SameSite/Secure/Domain used to set the session so the
  // cookies are removed even when sign-out runs in a cross-site context or the
  // session cookie is domain-scoped (deletion matches on name/path/domain).
  const { secure, sameSite } = cookieSecurity(request);
  const clearHeaders = clearSessionCookies(Object.keys(getCookies()), {
    secure,
    sameSite,
    domain: sessionCookieDomain(),
  }).map((header) => ["Set-Cookie", header] as [string, string]);

  throw redirect({
    href: location,
    reloadDocument: true,
    ...(clearHeaders.length > 0 ? { headers: clearHeaders } : {}),
  });
}

/** Backs `getAuthorizationUrl`. */
export async function getAuthorizationUrlBody(options?: GetAuthURLOptions): Promise<string> {
  return generateAuthorizationUrl(options ?? {});
}

/** Backs `getSignInUrl`: normalizes the string shorthand, then sign-in hint. */
export async function getSignInUrlBody(data?: string | SignInUrlOptions): Promise<string> {
  const options = typeof data === "string" ? { returnPathname: data } : (data ?? {});
  return generateAuthorizationUrl({ ...options, screenHint: "sign-in" });
}

/** Backs `getSignUpUrl`: normalizes the string shorthand, then sign-up hint. */
export async function getSignUpUrlBody(data?: string | SignInUrlOptions): Promise<string> {
  const options = typeof data === "string" ? { returnPathname: data } : (data ?? {});
  return generateAuthorizationUrl({ ...options, screenHint: "sign-up" });
}

/**
 * Backs `checkRecentAuth`: judge the session's `auth_time` claim against
 * `maxAge`. Fails closed — no session, an expired-and-unrefreshable session,
 * or a missing `auth_time` claim all report stale.
 */
export async function checkRecentAuthBody(data: { maxAge: number }): Promise<RecentAuthResult> {
  const session = await getResolvedSession();
  if (!session || isSessionExpired(session)) {
    return { authenticatedAt: null, isStale: true };
  }
  return evaluateRecentAuth({
    authTime: collectClaims(session).auth_time,
    maxAgeSeconds: data.maxAge,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
}
