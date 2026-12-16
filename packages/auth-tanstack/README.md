# @usehercules/auth-tanstack

Authentication and session management for [TanStack Start](https://tanstack.com/start) apps, backed by any OpenID Connect (OIDC) provider.

## Installation

```bash
npm install @usehercules/auth-tanstack
```

Peer dependencies: `@tanstack/react-router`, `@tanstack/react-start`, and — only if you use the client hooks — `react`.

## Environment variables

| Variable                                 | Required | Description                                                                                                                                                                                                          |
| ---------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HERCULES_AUTH_ISSUER_URL`               | yes      | OIDC issuer used for discovery (`{issuer}/.well-known/openid-configuration`). For Amazon Cognito this is the user-pool issuer (`https://cognito-idp.<region>.amazonaws.com/<userPoolId>`), not the hosted-UI domain. |
| `HERCULES_AUTH_CLIENT_ID`                | yes      | OAuth client ID.                                                                                                                                                                                                     |
| `HERCULES_AUTH_CLIENT_SECRET`            | no       | OAuth client secret. Omit for a public (PKCE-only) client.                                                                                                                                                           |
| `HERCULES_AUTH_COOKIE_PASSWORD`          | yes      | Random secret the session-cookie key (AES-256-GCM) is derived from with HKDF. Must be at least 32 characters. It is not stretched, so use generated random bytes, not a passphrase. Changing it signs everyone out.  |
| `HERCULES_AUTH_REDIRECT_URI`             | no       | Public callback URL. Environment fallback for the `herculesAuthMiddleware({ redirectUri })` option (the option wins).                                                                                                |
| `HERCULES_AUTH_POST_LOGOUT_REDIRECT_URI` | no       | Where the provider returns the user after sign-out. Environment fallback for the `herculesAuthMiddleware({ postLogoutRedirectUri })` option (the option wins). Defaults to the app's own origin.                     |
| `HERCULES_AUTH_COOKIE_MAX_AGE`           | no       | Session cookie lifetime in seconds. Defaults to ~400 days — the cookie deliberately outlives the access token so the sealed refresh token can sign an idle user back in.                                             |
| `HERCULES_AUTH_COOKIE_NAME`              | no       | Base name of the session cookie (default `hercules_session`). Useful when two apps on one host need separate sessions.                                                                                               |
| `HERCULES_AUTH_COOKIE_DOMAIN`            | no       | `Domain` attribute for the session cookie (e.g. `.example.com` to share it across subdomains). Default: host-only.                                                                                                   |
| `HERCULES_AUTH_SCOPE`                    | no       | Scopes requested at sign-in when a call passes none. Environment fallback for the `herculesAuthMiddleware({ scope })` option (the option wins). Defaults to `openid profile email offline_access`.                   |

Each value also accepts alias names, tried in order: the canonical `HERCULES_AUTH_*` name, a standard OIDC alias where one applies (`HERCULES_OIDC_AUTHORITY` for the issuer, `HERCULES_OIDC_CLIENT_ID` for the client ID), then the unprefixed `AUTH_*` name.

Generate a cookie password:

```bash
openssl rand -base64 24
```

Defaults you can rely on: the callback path is `/auth/callback`, the requested scope is `openid profile email offline_access`, and users are sent to `/` after a successful callback. Override these per call (see the API below).

The default scope includes `offline_access` so the provider issues a refresh token. Without one the session cannot be renewed once the access token expires, and the refresh actions (`refreshAuth`, `refreshIdToken`, …) can only hand back the current tokens. If your provider rejects `offline_access`, request a narrower scope with `herculesAuthMiddleware({ scope })` or `HERCULES_AUTH_SCOPE`.

### Session lifetime

The session (access, ID, and refresh tokens) is sealed into a long-lived HttpOnly cookie. When the access token expires, any server-side read — `getAuth()` in a loader, or the actions behind the client hooks — transparently refreshes the session with the sealed refresh token and re-seals the cookie, so users stay signed in across idle periods for as long as the refresh token (and the cookie's max age) allows.

## Setup

### 1. App middleware (recommended)

Register `herculesAuthMiddleware` on your TanStack Start instance so its configuration applies to every sign-in, callback, and session cookie. It is **required behind a TLS-terminating proxy** (a load balancer, or preview/deploy infrastructure) and when your app is **embedded cross-site** (e.g. in an iframe); for plain local development it is optional.

```ts
// src/start.ts
import { createStart } from "@tanstack/react-start";
import { herculesAuthMiddleware } from "@usehercules/auth-tanstack";

export const startInstance = createStart(() => ({
  requestMiddleware: [
    herculesAuthMiddleware({
      redirectUri: "https://app.example.com/auth/callback",
    }),
  ],
}));
```

**Options**

| Option                  | Description                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `redirectUri`           | Public callback URL, e.g. `https://app.example.com/auth/callback`. Behind a TLS-terminating proxy, `request.url` only reflects the internal `http://` hop — so cookies would be written without `Secure` and `redirect_uri` built from the wrong origin. Setting this makes the SDK derive the real origin/protocol from it, and it becomes the default `redirect_uri` sent to the provider. Falls back to `request.url` when unset. |
| `cookieSameSite`        | `SameSite` attribute for the PKCE verifier and session cookies: `"lax"` or `"none"`. Defaults to protocol-derived — `none` over HTTPS (so the cookies are set/sent when the app is embedded cross-site) and `lax` over HTTP (local dev). `"none"` always implies `Secure`.                                                                                                                                                           |
| `postLogoutRedirectUri` | Where the provider returns the user after sign-out, sent as `post_logout_redirect_uri`. Wins over `HERCULES_AUTH_POST_LOGOUT_REDIRECT_URI`; defaults to the app's own origin. An absolute value is sent verbatim, so it can also pin a spelling the provider registered (e.g. a trailing slash); per-sign-out destinations belong in `signOut({ returnTo })`.                                                                        |
| `cookieMaxAge`          | Session cookie lifetime in seconds. Wins over `HERCULES_AUTH_COOKIE_MAX_AGE`; defaults to ~400 days.                                                                                                                                                                                                                                                                                                                                 |
| `cookieDomain`          | `Domain` attribute for the session cookie. Wins over `HERCULES_AUTH_COOKIE_DOMAIN`; defaults to host-only.                                                                                                                                                                                                                                                                                                                           |
| `scope`                 | Scopes requested at sign-in when a call passes none. Wins over `HERCULES_AUTH_SCOPE`; defaults to `openid profile email offline_access` so a refresh token is issued. Narrow it only for a provider that rejects `offline_access`.                                                                                                                                                                                                   |

`redirectUri` is the app-wide default; an individual `handleSignInRoute({ redirectUri })` or `getSignInUrl({ redirectUri })` call can still override it per flow.

> **CSRF note:** registering anything in `requestMiddleware` opts your app out of TanStack Start's default CSRF protection middleware. If you use `herculesAuthMiddleware`, pair it with your own CSRF middleware (e.g. TanStack's `createCsrfMiddleware`) in the same array. This matters doubly here because the session cookie defaults to `SameSite=None` over HTTPS for iframe embedding, which removes the browser's same-site CSRF backstop for state-changing requests.

### 2. Callback route

Create `src/routes/auth/callback.tsx`. This must match the `redirect_uri` registered with your provider.

```ts
import { createFileRoute } from "@tanstack/react-router";
import { handleCallbackRoute } from "@usehercules/auth-tanstack";

export const Route = createFileRoute("/auth/callback")({
  server: { handlers: { GET: handleCallbackRoute() } },
});
```

`handleCallbackRoute` accepts options:

```ts
handleCallbackRoute({
  // Override where users land after sign-in (else the sign-in flow's returnPathname, else "/").
  // Always anchored to the callback's origin — an absolute URL cannot redirect off-site.
  returnPathname: "/dashboard",
  // Inspect the token response (e.g. to provision the user) before the session is sealed.
  // If it throws, sign-in fails with reason on_success_failed and no session is set.
  onSuccess: async ({ accessToken, idToken, refreshToken, claims }) => {},
  // Where to send the user when the callback fails (302). Ignored when onError is set.
  errorRedirectUrl: "/sign-in?error=auth_failed",
  // Full control over failure responses. `reason` says what went wrong (see below);
  // `error` is a typed error (OAuthProviderError, OAuthStateMismatchError,
  // PKCECookieMissingError) or the underlying exchange error.
  onError: async ({ reason, error, request, returnPathname }) =>
    new Response("Sign-in failed", { status: 400 }),
});
```

#### When the callback fails

Without `onError` or `errorRedirectUrl`, every failure sends the user back into the app instead of showing an error body. They return to the page the sign-in started from (the flow's `returnPathname`, anchored to your origin), or `/` when that is unknown, with an `auth_error` query parameter naming the reason:

| `auth_error`            | When                                                                                                                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access_denied`         | The user canceled or refused at the provider.                                                                                                                                                         |
| `provider_error`        | The provider returned another OAuth error instead of a code (e.g. `login_required` after `prompt: "none"`).                                                                                           |
| `invalid_callback`      | The callback URL has no `state` or no `code`, such as a bookmarked `/auth/callback`.                                                                                                                  |
| `sign_in_expired`       | No sign-in is pending for this `state`: it took longer than 10 minutes, was evicted because more than 10 sign-ins were pending, already completed (a reloaded callback), or its cookie is unreadable. |
| `token_exchange_failed` | The provider refused the authorization code or could not be reached. A common cause is two overlapping loads of the callback, where the second reused a code the first had already spent.             |
| `on_success_failed`     | Your `onSuccess` threw (e.g. provisioning the user failed, or the app rejected them).                                                                                                                 |
| `session_failed`        | The session could not be sealed (e.g. a missing or short cookie password).                                                                                                                            |

The value is always one of these seven, never provider or error text, so it is safe to show a message for it. Read it with `AUTH_ERROR_PARAM` (exported from the root entry), and if a guard starts sign-in automatically, skip that while `auth_error` is present, or a user who cancels is sent straight back to the provider.

Handle `on_success_failed` in `onError` when you want to show the user why your `onSuccess` refused them, since the redirect carries only the reason. No failure sets a session cookie, and a session the browser already had from an earlier sign-in is left as it was. Every failure is logged (the first four as warnings, the rest as errors), and the failed flow's PKCE cookie is expired on whatever response is returned.

### 3. Sign-in route

Create `src/routes/auth/sign-in.tsx`. Visiting it starts the Authorization Code + PKCE flow and redirects to the provider.

```ts
import { createFileRoute } from "@tanstack/react-router";
import { handleSignInRoute } from "@usehercules/auth-tanstack";

export const Route = createFileRoute("/auth/sign-in")({
  server: { handlers: { GET: handleSignInRoute() } },
});
```

### 4. Provider (optional — only for client hooks)

Wrap your app in `src/routes/__root.tsx` if you want `useAuth()` and friends. Skip this if you only read auth server-side in loaders.

```tsx
import { HerculesAuthProvider } from "@usehercules/auth-tanstack/client";
import { Outlet, createRootRoute } from "@tanstack/react-router";

export const Route = createRootRoute({
  component: () => (
    <HerculesAuthProvider>
      <Outlet />
    </HerculesAuthProvider>
  ),
});
```

## Usage

### Read the session in a loader (protected routes)

```ts
import { createFileRoute, redirect } from "@tanstack/react-router";
import { getAuth } from "@usehercules/auth-tanstack";

export const Route = createFileRoute("/dashboard")({
  loader: async () => {
    const { user } = await getAuth();
    if (!user) throw redirect({ href: "/auth/sign-in" });
    return { user };
  },
});
```

### Client hook

```tsx
import { useAuth } from "@usehercules/auth-tanstack/client";

function ProfileButton() {
  const { user, loading, signOut, signOutPending } = useAuth();
  if (loading) return <span>Loading…</span>;
  if (!user && !signOutPending) return <a href="/auth/sign-in">Sign in</a>;
  return (
    <button onClick={() => signOut().catch(() => alert("Please try signing out again."))}>
      Sign out{user && ` (${user.email})`}
    </button>
  );
}
```

The app session can end before the login gate clears its cookie. If `signOut()` rejects, keep offering Sign out while `signOutPending` is true. A reload can restore the retry from tab storage. Only the flag is saved. Continue to use `user` to decide whether to show private data.

With `useAuth({ ensureSignedIn: true })` the hook re-fetches auth once when there is no user. It does not itself redirect, so `user` stays nullable even after `loading` settles — gate on `loading` and send signed-out users to sign-in yourself.

### Call an API with the access token

```tsx
import { useAccessToken } from "@usehercules/auth-tanstack/client";

const { getAccessToken } = useAccessToken();
const token = await getAccessToken(); // always fresh; refreshes if needed
await fetch("/api/data", { headers: { Authorization: `Bearer ${token}` } });
```

`useIdToken` is the ID-token twin (`{ idToken, getIdToken, refresh, loading, error }`) for providers/APIs that consume the ID token instead.

### Require a recent login for sensitive actions

`useRecentAuth` (client) is presentation-only; `checkRecentAuth` (server) is the enforcement half. Both judge the `auth_time` claim, preferring the ID token's (OIDC puts it there; many access tokens lack it), and fail closed.

```ts
import { checkRecentAuth, getSignInUrl } from "@usehercules/auth-tanstack";

// In a server function guarding a sensitive mutation:
const { isStale } = await checkRecentAuth({ data: { maxAge: 300 } });
if (isStale) {
  // Send the user back through sign-in; maxAge forwards OIDC max_age so the
  // provider forces a fresh login when the last one is older than 5 minutes.
  const url = await getSignInUrl({ data: { returnPathname: "/settings", maxAge: 300 } });
  throw redirect({ href: url });
}
```

### Sign out (server)

```ts
import { signOut } from "@usehercules/auth-tanstack";

export const Route = createFileRoute("/logout")({
  loader: async () => {
    await signOut(); // clears the session, redirects to the OIDC end-session endpoint
  },
});
```

Sign-out clears the app's session and pending sign-in cookies. It leaves a
random, HTTP-only cookie so the SDK can ignore a callback or refresh that
arrives after sign-out. This cookie contains no credentials and expires 400 days
after sign-out. If it expires or is cleared while a later session is active,
the user needs to sign in again.

**Where the user lands afterwards.** The SDK sends the app's origin as
`post_logout_redirect_uri` (or `postLogoutRedirectUri` when configured, or
`signOut({ returnTo })` when passed). OIDC RP-Initiated Logout requires that
value to match one of the client's registered post-logout URIs _exactly_
(simple string comparison, no URL normalization), and a provider that doesn't
find it keeps the user on its own signed-out page instead of returning them.
So `https://app.example.com` and `https://app.example.com/` are different URIs
here, and any `returnTo` you pass must itself be registered. `returnTo` is
resolved against the app's own origin; use `postLogoutRedirectUri` to land on a
different host, or to pin the exact spelling when your provider registered the
trailing-slash form (an absolute value there is sent verbatim).

**Inside an iframe.** The provider's end-session page refuses to be framed, so
`useAuth().signOut()` in a framed app sends the end-session request in the
background and navigates the frame to its own post-logout destination instead.
Top-level sign-out is unchanged.

## API

**`@usehercules/auth-tanstack`**

- Middleware: `herculesAuthMiddleware`
- Route handlers: `handleSignInRoute`, `handleCallbackRoute`
- Server functions: `getAuth`, `signOut`, `getSignInUrl`, `getSignUpUrl`, `getAuthorizationUrl`, `checkRecentAuth`
- Actions (server functions backing the client hooks, exported for direct use): `getAuthAction`, `checkSessionAction`, `getAccessTokenAction`, `refreshAccessTokenAction`, `getIdTokenAction`, `refreshIdTokenAction`, `refreshAuthAction`
- Errors: `OAuthProviderError`, `OAuthStateMismatchError`, `PKCECookieMissingError`, and `AUTH_ERROR_PARAM` (the query parameter a failed callback adds)
- Types: `User`, `Session`, `Impersonator`, `UserInfo`, `NoUserInfo`, `ClientUserInfo`, `AuthResult`, `BaseTokenClaims`, `CustomClaims`, `GetAuthURLOptions`, `SignInUrlOptions`, `RecentAuthResult`, `AuthPrompt`, `HandleSignInOptions`, `HandleCallbackOptions`, `CallbackErrorParams`, `CallbackErrorReason`, `HandleAuthSuccessData`, `HerculesAuthMiddlewareOptions`

Authorization URL options (`getSignInUrl`, `getSignUpUrl`, `getAuthorizationUrl`, `handleSignInRoute`): `returnPathname`, `redirectUri`, `scope`, `maxAge` (OIDC `max_age`), `loginHint` (OIDC `login_hint`), `prompt` (OIDC `prompt`), and — on `getAuthorizationUrl` — `screenHint`.

Every sign-in sends `prompt=login` unless you pass `prompt`, so the user signs in explicitly instead of silently reusing an account already signed in at the provider. Pass `select_account`, `consent`, or `none` to change that, or an empty string to send no `prompt`.

**`@usehercules/auth-tanstack/client`**

- Provider/hooks: `HerculesAuthProvider`, `useAuth`, `useAccessToken`, `useIdToken`, `useTokenClaims`, `useRecentAuth`
- Types: `AuthContextType`, `HerculesAuthProviderProps`, `UseAccessTokenReturn`, `UseIdTokenReturn`, `JWTPayload`, `TokenClaims`

`getAuth()` maps standard OIDC ID-token claims (`sub`, `email`, `given_name`, …) to the `User`/`UserInfo` shape; organization, role, and permission fields are populated only when your provider includes the corresponding claims.

## License

MIT. Portions are derived from WorkOS's
[`@workos/authkit-tanstack-react-start`](https://github.com/workos/authkit-tanstack-start)
and [`@workos/authkit-session`](https://github.com/workos/authkit-session),
also MIT; see [LICENSE](./LICENSE) for both notices.
