import * as client from "openid-client";
import { getAuthOptions } from "./auth-options";
import { fromBase64Url, toBase64Url } from "./encoding";

// Each value accepts several variable names, tried in order: the canonical
// `HERCULES_AUTH_*` name, a standard OIDC alias where one applies, then the
// unprefixed `AUTH_*` name as a last resort.

/**
 * OIDC issuer URL used for discovery (`{issuer}/.well-known/openid-configuration`).
 * For Amazon Cognito this is the user-pool issuer
 * (`https://cognito-idp.<region>.amazonaws.com/<userPoolId>`), NOT the hosted-UI
 * domain — the hosted domain does not serve the discovery document.
 */
export const ISSUER_URL_ENV_VARS = [
  "HERCULES_AUTH_ISSUER_URL",
  "HERCULES_OIDC_AUTHORITY",
  "AUTH_ISSUER_URL",
] as const;
/** OAuth client (app client) identifier. */
export const CLIENT_ID_ENV_VARS = [
  "HERCULES_AUTH_CLIENT_ID",
  "HERCULES_OIDC_CLIENT_ID",
  "AUTH_CLIENT_ID",
] as const;
/** OAuth client secret. Optional — omit for a public (PKCE-only) client. */
export const CLIENT_SECRET_ENV_VARS = [
  "HERCULES_AUTH_CLIENT_SECRET",
  "AUTH_CLIENT_SECRET",
] as const;
/**
 * Public callback URL (`redirect_uri`). Optional — used as the fallback when
 * `herculesAuthMiddleware({ redirectUri })` is not configured.
 */
export const REDIRECT_URI_ENV_VARS = ["HERCULES_AUTH_REDIRECT_URI", "AUTH_REDIRECT_URI"] as const;
/**
 * Public URL the provider returns to after sign-out (`post_logout_redirect_uri`).
 * Optional. The fallback when `herculesAuthMiddleware({ postLogoutRedirectUri })`
 * is not configured. Defaults to the app's own origin.
 */
export const POST_LOGOUT_REDIRECT_URI_ENV_VARS = [
  "HERCULES_AUTH_POST_LOGOUT_REDIRECT_URI",
  "AUTH_POST_LOGOUT_REDIRECT_URI",
] as const;
/** Session cookie lifetime in seconds. Optional — see {@link sessionCookieMaxAge}. */
export const COOKIE_MAX_AGE_ENV_VARS = [
  "HERCULES_AUTH_COOKIE_MAX_AGE",
  "AUTH_COOKIE_MAX_AGE",
] as const;
/** Session cookie `Domain` attribute. Optional — unset means host-only. */
export const COOKIE_DOMAIN_ENV_VARS = [
  "HERCULES_AUTH_COOKIE_DOMAIN",
  "AUTH_COOKIE_DOMAIN",
] as const;
/**
 * Space-delimited OAuth scopes requested at sign-in when a call passes none.
 * Optional — see {@link defaultScope}.
 */
export const SCOPE_ENV_VARS = ["HERCULES_AUTH_SCOPE", "AUTH_SCOPE"] as const;

/** Where to send the user once the callback completes. */
export const DEFAULT_REDIRECT = "/";
/** Callback route the provider returns to, unless overridden. */
export const DEFAULT_CALLBACK_PATH = "/auth/callback";
/**
 * OAuth scopes requested when none are configured. Includes `offline_access`
 * so the provider issues a refresh token: without one the session can never be
 * renewed, and the refresh actions can only hand back the current tokens.
 * Providers that reject `offline_access` need a narrower scope via
 * `herculesAuthMiddleware({ scope })` or `HERCULES_AUTH_SCOPE`.
 */
export const DEFAULT_SCOPE = "openid profile email offline_access";
/** Lifetime (seconds) of a pending sign-in's PKCE cookie. */
export const SIGN_IN_COOKIE_MAX_AGE = 600;
/**
 * Cap on simultaneously pending sign-in flows. Beyond this we expire surplus
 * verifier cookies on the next sign-in so the request `Cookie` header cannot
 * grow without bound from abandoned attempts.
 */
export const MAX_PENDING_SIGN_INS = 10;
/**
 * Prefix for per-flow PKCE cookies. Each pending sign-in stores its
 * `code_verifier` under `${PKCE_COOKIE_PREFIX}${state}`, so concurrent flows
 * (a double-click, a retry, a second tab) keep independent cookies instead of
 * overwriting one shared name and invalidating each other.
 */
export const PKCE_COOKIE_PREFIX = "hercules_pkce_";

/**
 * Default session-cookie lifetime: 400 days (the practical browser cap).
 *
 * Deliberately decoupled from token lifetimes: the sealed session carries the
 * refresh token, which must outlive the access token, or an idle user is
 * permanently signed out the moment the access token expires. The session's
 * real validity is enforced by the tokens inside it, not the cookie's age.
 */
export const DEFAULT_SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 400;

/**
 * Budget for a PKCE cookie's name plus value. Browsers drop a cookie whose
 * name and value exceed 4096 bytes; this leaves room for the attributes.
 */
export const MAX_PKCE_COOKIE_BYTES = 3800;

/** Cookie name holding the PKCE verifier for the flow identified by `state`. */
export function pkceCookieName(state: string): string {
  return PKCE_COOKIE_PREFIX + state;
}

/**
 * Pending sign-in cookies to expire when a new sign-in starts, given the
 * request's cookie names in the order the browser sent them. Browsers list
 * cookies on the same path oldest first (RFC 6265 §5.4), so this keeps the
 * newest {@link MAX_PENDING_SIGN_INS} − 1, which leaves room for the flow
 * being started, and expires the older ones, which are the likeliest to be
 * abandoned.
 */
export function staleSignInCookieNames(cookieNames: readonly string[]): string[] {
  const pending = cookieNames.filter((name) => name.startsWith(PKCE_COOKIE_PREFIX));
  return pending.slice(0, Math.max(0, pending.length - (MAX_PENDING_SIGN_INS - 1)));
}

/**
 * Encode the cookie value for the flow stored under `name`, dropping
 * `returnPathname` when it would push the cookie past what browsers keep. A
 * dropped cookie fails the callback as an unknown sign-in, so landing on the
 * default page instead is the lesser failure.
 */
export function encodePkceCookie(name: string, state: PkceState): string {
  const value = encodePkceState(state);
  if (name.length + value.length <= MAX_PKCE_COOKIE_BYTES || !state.returnPathname) {
    return value;
  }
  console.warn(
    `[auth-tanstack] returnPathname is too long to store with the sign-in ` +
      `(${state.returnPathname.length} characters); the user will land on the default page instead.`,
  );
  return encodePkceState({ ...state, returnPathname: undefined });
}

/**
 * A hint for a token request the provider rejected with `invalid_client` while
 * no client secret is configured. That is how a confidential client fails when
 * it is set up as a public (PKCE-only) one, and the provider's error does not
 * name the missing variable. Undefined for any other failure.
 */
export function clientAuthHint(error: unknown): string | undefined {
  if (readEnv(CLIENT_SECRET_ENV_VARS)) return undefined;
  if (!(error instanceof Error) || (error as { error?: unknown }).error !== "invalid_client") {
    return undefined;
  }
  return (
    `[auth-tanstack] The provider rejected the client (invalid_client) and no client secret ` +
    `is configured. If this client has a secret, set ${CLIENT_SECRET_ENV_VARS.join(" or ")}.`
  );
}

/**
 * Session cookie lifetime (seconds): the middleware option, then the
 * environment, then {@link DEFAULT_SESSION_COOKIE_MAX_AGE}.
 */
export function sessionCookieMaxAge(): number {
  const { cookieMaxAge } = getAuthOptions();
  if (typeof cookieMaxAge === "number" && cookieMaxAge > 0) return cookieMaxAge;
  const fromEnv = Number(readEnv(COOKIE_MAX_AGE_ENV_VARS));
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return DEFAULT_SESSION_COOKIE_MAX_AGE;
}

/** Session cookie `Domain`: the middleware option, then the environment, then host-only. */
export function sessionCookieDomain(): string | undefined {
  return getAuthOptions().cookieDomain ?? readEnv(COOKIE_DOMAIN_ENV_VARS);
}

/**
 * Scopes requested when a sign-in call passes none: the middleware option, then
 * the environment, then {@link DEFAULT_SCOPE}.
 */
export function defaultScope(): string {
  return getAuthOptions().scope ?? readEnv(SCOPE_ENV_VARS) ?? DEFAULT_SCOPE;
}

/** First non-empty value among `names`, or undefined when none are set. */
export function readEnv(names: readonly [string, ...string[]]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  return undefined;
}

/**
 * Like {@link readEnv} but throws when none of the accepted names are set,
 * listing them all so the caller knows every variable that would satisfy it.
 */
export function requireEnv(names: readonly [string, ...string[]]): string {
  const value = readEnv(names);
  if (value === undefined) {
    throw new Error(`[auth-tanstack] Missing required environment variable: ${names.join(" or ")}`);
  }
  return value;
}

// Discovery is a network round-trip and the resolved metadata is static for the
// lifetime of the process, so reuse the Configuration once one request resolves
// it. Only the result is shared, never the pending discovery: on Cloudflare
// Workers a promise whose I/O belongs to one request cannot be awaited by
// another, so a first request cancelled mid-discovery would otherwise leave
// every later sign-in on the isolate waiting on a promise that never settles.
// Concurrent first requests each run their own discovery until one succeeds.
let cachedConfig: client.Configuration | undefined;
export async function getConfig(discover = client.discovery): Promise<client.Configuration> {
  if (cachedConfig) return cachedConfig;
  const issuerUrl = new URL(requireEnv(ISSUER_URL_ENV_VARS));
  const clientId = requireEnv(CLIENT_ID_ENV_VARS);
  const clientSecret = readEnv(CLIENT_SECRET_ENV_VARS);

  // A public client authenticates with PKCE alone (no secret); a confidential
  // client authenticates the token request with its secret.
  cachedConfig = clientSecret
    ? await discover(issuerUrl, clientId, clientSecret)
    : await discover(issuerUrl, clientId, undefined, client.None());
  return cachedConfig;
}

/**
 * Contents of a per-flow PKCE cookie: the `code_verifier`, the optional
 * post-sign-in destination, and the `redirect_uri` this flow was started with.
 */
export interface PkceState {
  verifier: string;
  returnPathname?: string;
  /** The browser's logout generation when this sign-in began. */
  logoutGeneration?: string;
  /**
   * The resolved `redirect_uri` sent in the authorization request. Sealed with
   * the flow so the callback can present the exact same value at the token
   * exchange: openid-client derives the token `redirect_uri` from the callback
   * URL, and providers require it to match the authorization request — notably
   * behind a TLS-terminating proxy or when a per-request `redirectUri` override
   * was used at sign-in.
   */
  redirectUri?: string;
}

const pkceTextEncoder = new TextEncoder();
const pkceTextDecoder = new TextDecoder();

/** Serialize a {@link PkceState} into a compact, cookie-safe string. */
export function encodePkceState(state: PkceState): string {
  const payload: { v: string; r?: string; u?: string; g?: string } = { v: state.verifier };
  if (state.returnPathname) payload.r = state.returnPathname;
  if (state.redirectUri) payload.u = state.redirectUri;
  if (state.logoutGeneration !== undefined) payload.g = state.logoutGeneration;
  return toBase64Url(pkceTextEncoder.encode(JSON.stringify(payload)));
}

/**
 * Parse a PKCE cookie value, or return `undefined` when it is not a readable
 * envelope (truncated, tampered with, or otherwise corrupted). The callback
 * treats an unreadable cookie like an expired one: without the verifier the
 * token exchange cannot succeed, so it is not attempted.
 *
 * Every PKCE cookie has been written as an envelope since the per-flow cookies
 * were introduced, and they live for {@link SIGN_IN_COOKIE_MAX_AGE} seconds, so
 * no bare-verifier cookies remain to accept.
 */
export function decodePkceState(raw: string): PkceState | undefined {
  try {
    const decoded = JSON.parse(pkceTextDecoder.decode(fromBase64Url(raw))) as {
      v?: unknown;
      r?: unknown;
      u?: unknown;
      g?: unknown;
    } | null;
    if (decoded && typeof decoded.v === "string" && decoded.v) {
      if (decoded.g !== undefined && (typeof decoded.g !== "string" || !decoded.g))
        return undefined;
      return {
        verifier: decoded.v,
        returnPathname: typeof decoded.r === "string" ? decoded.r : undefined,
        redirectUri: typeof decoded.u === "string" ? decoded.u : undefined,
        logoutGeneration: decoded.g,
      };
    }
  } catch {
    // Not base64url, not UTF-8 JSON: unreadable.
  }
  return undefined;
}
