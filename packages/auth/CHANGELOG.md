# @usehercules/auth

## 1.3.4

### Patch Changes

- [#287](https://github.com/withzeusai/hercules-js/pull/287) [`a529c13`](https://github.com/withzeusai/hercules-js/commit/a529c13a7e73fe47ae220ed6b59832c8830940c5) Thanks [@sam0x17](https://github.com/sam0x17)! - Use `useAuth().signOutPending` to keep a sign-out button available if clearing the login cookie fails after the app session ends. The flag survives a reload when tab storage is available. TanStack clears the user and tokens when the app signs out. React also preserves the sign-in return path when a token refresh finishes during backend sync.

## 1.3.3

### Patch Changes

- [#286](https://github.com/withzeusai/hercules-js/pull/286) [`d18dbe0`](https://github.com/withzeusai/hercules-js/commit/d18dbe02985ad9403e1795e6357baa28321e0b82) Thanks [@sam0x17](https://github.com/sam0x17)! - React sign-in can finish after a slow token exchange or backend confirmation, even after the retry button appears. Sign-out clears local authentication state before contacting the provider and clears the hosted app's login cookie. TanStack sign-out also cancels pending sign-ins and keeps delayed callbacks and refresh responses from restoring an old session.

## 1.3.2

### Patch Changes

- [#245](https://github.com/withzeusai/hercules-js/pull/245) [`0310d45`](https://github.com/withzeusai/hercules-js/commit/0310d4573493281980ea4e121d2061b95fd2a277) Thanks [@delbyte](https://github.com/delbyte)! - Restart sign-in after a stale callback every time a sign-in completes, not once per tab. Going Back to the sign-in page and tapping Continue no longer shows "No matching state found in storage" after the first time.

## 1.3.1

### Patch Changes

- [#236](https://github.com/withzeusai/hercules-js/pull/236) [`a839065`](https://github.com/withzeusai/hercules-js/commit/a8390653b2fec4aae7eb899aebe630061d418811) Thanks [@delbyte](https://github.com/delbyte)! - Drop the `zod` dependency. `useAuthCallback` used it for one check, reading the `message` string from a `ConvexError`, and the namespace import pulled about 25 KB gzipped of zod into every app's first page load. A plain type check now does the same job.

## 1.3.0

### Minor Changes

- [#210](https://github.com/withzeusai/hercules-js/pull/210) [`134c5c3`](https://github.com/withzeusai/hercules-js/commit/134c5c371fbe61b218c693ae259bab1961c43c41) Thanks [@grant0417](https://github.com/grant0417)! - Export `useBackendAuth` from `@usehercules/auth/react`: the hook `ConvexProviderWithHerculesAuth` gives Convex, `{ isLoading, isAuthenticated, fetchAccessToken }`, so any backend whose auth provider takes Convex's hook can sign users in with Hercules. Olympus's `OlympusProviderWithAuth` takes it as it is: `<OlympusProviderWithAuth client={client} useAuth={useBackendAuth}>`. `ConvexProviderWithHerculesAuth` now uses the same hook and behaves as before, including its retries of a token renewal that fails for a transient reason.

### Patch Changes

- [#211](https://github.com/withzeusai/hercules-js/pull/211) [`81c841c`](https://github.com/withzeusai/hercules-js/commit/81c841cc36e6fb41be64c5d22f3109d3cd1163b0) Thanks [@delbyte](https://github.com/delbyte)! - `ConvexProviderWithHerculesAuth` now retries a token renewal that fails for a transient reason, such as a dropped connection, a timeout, a 5xx, or the browser being offline, instead of handing Convex a null token. Convex reads null as signed out and does not ask again, so a brief network drop, like a laptop waking from sleep, used to sign the user out of Convex until the page reloaded. It retries twice with a short backoff, and while offline waits for the browser's `online` event. An OAuth error such as `invalid_grant`, or any other 4xx, still ends the session immediately.

## 1.2.2

### Patch Changes

- [#181](https://github.com/withzeusai/hercules-js/pull/181) [`9f1e77a`](https://github.com/withzeusai/hercules-js/commit/9f1e77af6768bb6e7eeb633ee8658eda46e7820d) Thanks [@delbyte](https://github.com/delbyte)! - Give `useAuthCallback` at least 60 seconds for each step after the sign-in tokens are saved: waiting for the backend, such as Convex, to accept the token, and running `onSync`. Each step previously got the same 20 second `timeoutMs` as the token exchange, so a slow Convex connection, which happens on Safari, showed "Authentication timed out" even though sign-in had already succeeded. The token exchange still times out after `timeoutMs`, and a `timeoutMs` above 60 seconds still applies to every step.

- [#141](https://github.com/withzeusai/hercules-js/pull/141) [`c5ad544`](https://github.com/withzeusai/hercules-js/commit/c5ad5449403b0c40f77efb86b498bf5bb75ae789) Thanks [@delbyte](https://github.com/delbyte)! - Start `automaticSilentRenew: true` renewal when `HerculesAuthProvider` mounts and stop it when it unmounts. Under React Strict Mode the provider's initializer runs twice, and both `UserManager` instances started renewing with the same refresh token.

## 1.2.1

### Patch Changes

- [#167](https://github.com/withzeusai/hercules-js/pull/167) [`b6ebb11`](https://github.com/withzeusai/hercules-js/commit/b6ebb11e9eae9c3cc1cd716e16f931ff50daef73) Thanks [@delbyte](https://github.com/delbyte)! - Stop `HerculesAuthProvider` from crashing with `SecurityError: The operation is insecure.` when the browser blocks `localStorage`, such as in a third-party iframe with third-party cookies blocked. The provider now falls back to `sessionStorage`, where sign-in still completes, and then to in-memory storage, where the app renders but a redirect sign-in cannot complete in that frame. Behavior is unchanged when `localStorage` is available, and a `userStore` or `stateStore` you pass is still used as is.

- [#160](https://github.com/withzeusai/hercules-js/pull/160) [`3129b5c`](https://github.com/withzeusai/hercules-js/commit/3129b5cb96601121ae648248a614062acf0c7776) Thanks [@delbyte](https://github.com/delbyte)! - Show a minimal loading spinner while `HerculesAuthProvider` restores an expired session, instead of a blank page. Pass `loadingFallback` to render your own UI, or `loadingFallback={null}` to keep the previous behavior.

- [#163](https://github.com/withzeusai/hercules-js/pull/163) [`8f4c5cb`](https://github.com/withzeusai/hercules-js/commit/8f4c5cb37a6a5fa0585ccbe8ce116ddcdeb46ed0) Thanks [@delbyte](https://github.com/delbyte)! - Stop redirect sign-out from navigating an app inside an iframe, such as the App Builder preview, to the hosted end-session page, which refuses to be framed. Framed apps now send the end-session request in the background and sign out locally. Top-level sign-out and `redirectTarget: "top"` are unchanged.

- [#161](https://github.com/withzeusai/hercules-js/pull/161) [`d88e235`](https://github.com/withzeusai/hercules-js/commit/d88e23507858f22102199365385081bb14da5fd8) Thanks [@delbyte](https://github.com/delbyte)! - Restart sign-in once when `useAuthCallback` receives a callback whose OIDC state is missing from this browser, such as an email verification link opened in a different browser or in-app webview. The orphaned code is dropped from the URL and never redeemed. A second missing-state failure in the same tab shows the existing error screen.

- [#159](https://github.com/withzeusai/hercules-js/pull/159) [`c6ea27f`](https://github.com/withzeusai/hercules-js/commit/c6ea27f3597462f8714b7d42d34cc33200127fe2) Thanks [@delbyte](https://github.com/delbyte)! - Use the hosted sign-out confirmation flow when a refreshed ID token no longer identifies a browser session. Preserve configured token revocation and normal session-bound sign-out.

## 1.2.0

### Minor Changes

- [#87](https://github.com/withzeusai/hercules-js/pull/87) [`613443f`](https://github.com/withzeusai/hercules-js/commit/613443f5f091ad79e94cbcba03f8017309722ce5) Thanks [@karanthakkar1996](https://github.com/karanthakkar1996)! - Add `signin({ returnTo? })`: post-sign-in destination via OIDC state.

  - **`signin(options?)`** now accepts an optional `returnTo` (in-app path such as `/projects/42`) and round-trips it through the OIDC `state` value, surfaced after the redirect on `auth.user.state` as `{ returnTo }` for the callback page to honor.
  - When `returnTo` is omitted, it defaults to the current URL (path + query + hash), so signing in returns users to the page they started from instead of always landing on `/`.
  - Backward compatible: existing bare `signin()` calls keep working, and callback pages that ignore `auth.user.state` keep their current behavior.

## 1.1.0

### Minor Changes

- [#40](https://github.com/withzeusai/hercules-js/pull/40) [`3037113`](https://github.com/withzeusai/hercules-js/commit/30371131ec9d1fb3faca6813d5025eb576c0107d) Thanks [@karanthakkar1996](https://github.com/karanthakkar1996)! - Add Hercules Auth impersonation handoff handling and React state helpers.

## 1.0.46

### Patch Changes

- [#58](https://github.com/withzeusai/hercules-js/pull/58) [`8353845`](https://github.com/withzeusai/hercules-js/commit/835384566343e865b7c03497b1adcfed237038ec) Thanks [@delbyte](https://github.com/delbyte)! - Recover expired sessions on mount, replace the OIDC internal silent-renew timer with a lock-wrapped one, and share the refresh lock between every refresh site in the SDK.

  **Cold-mount recovery gate.** `HerculesAuthProvider` now wraps its children in an internal `AuthRecoveryGate`. On the first commit, if `react-oidc-context` reports a `user` whose access token has expired (`user.expired === true`), the gate blocks rendering its children and fires a single `signinSilent()` through a cross-tab Web Lock (`navigator.locks.request("__herculesAuthRefresh", ...)` with an in-memory mutex fallback for browsers without Web Locks). The blocking decision is derived synchronously each render, so children never paint with an expired user — they wait behind the optional `loadingFallback?: ReactNode` prop (default `null`) until the refresh resolves, throws, or hits a 10s timeout. The gate fires at most once per mount. While `isLoading` is true the gate is transparent, so consumer apps' own `<AuthLoading>` UI continues to render during initialization. This fixes the "session looks expired on PWA cold mount / OS-backgrounded resume" symptom where react-oidc-context dispatches `INITIALISED` with `isAuthenticated: false` for an expired-but-restorable user, and the host app renders sign-in UI (or auto-fires `signinRedirect()`) before any other refresh path can run.

  **Lock-wrapped renewal listener replaces SilentRenewService.** `automaticSilentRenew` now defaults to `false`. To avoid losing the foreground-renewal coverage that `oidc-client-ts`'s `SilentRenewService` previously provided, `HerculesAuthProvider` also installs an internal `accessTokenExpiring` listener that fires `signinSilent()` through the same `__herculesAuthRefresh` lock — same trigger as `SilentRenewService` (≈60s before access-token expiry), but routed through the lock so it cannot race with `ConvexProviderWithHerculesAuth`'s own refresh path. Consumers who explicitly pass `automaticSilentRenew: true` in `userManagerSettings` get the original library timer back and the SDK listener is skipped, so explicit opt-in keeps the prior behavior.

  **Why disabling the library timer matters.** `oidc-client-ts` defaults `automaticSilentRenew` to `true`, which starts an internal `SilentRenewService` timer that fires `signinSilent()` 60s before access-token expiry. On PWA suspend the timer freezes; on resume it fires within milliseconds of `ConvexProviderWithHerculesAuth`'s own refresh path (and any `force-refresh` Convex triggers from queries firing after expiry). Both paths `POST /oauth2/token` with the same parent refresh token. The OIDC server (Better Auth) treats the second as a revoked-token replay and mass-deletes every refresh token for the user under that client. The end-user is force-logged-out on the next render and reloading does not help because `localStorage` still holds the now-invalid user state. Only clearing site data recovers. Confirmed in production for multiple customer apps.

  **Shared lock primitive.** The `__herculesAuthRefresh` lock implementation now lives in `packages/auth/src/internal/refresh-lock.ts` and is shared between the recovery gate, the `accessTokenExpiring` listener, and `ConvexProviderWithHerculesAuth`'s `fetchAccessToken`. All three sites serialize through the same Web Lock under the same key, so none of them can race with each other or with a customer-pasted recovery gate that uses the same key.

  **Customers who already pasted a recovery gate by hand.** Several customer apps already shipped the same gate pattern manually. When they upgrade to this release they will have BOTH the SDK gate and their own. Both fire `signinSilent()` through the shared lock, and they serialize — no race. If their copy also disabled `automaticSilentRenew` in `userManagerSettings`, that setting still wins (`userManagerSettings?.automaticSilentRenew ?? false`). Removing the hand-pasted gate is recommended but not required.

  **Opt-out.** Pass `automaticSilentRenew: true` in `userManagerSettings` to restore the library's internal timer (and skip the SDK listener). The recovery gate cannot be disabled separately, but it is a no-op when the user is null or not expired.

## 1.0.45

### Patch Changes

- [#46](https://github.com/withzeusai/hercules-js/pull/46) [`63e336b`](https://github.com/withzeusai/hercules-js/commit/63e336b7aba615b35fec8ca10247cff37b0f459b) Thanks [@delbyte](https://github.com/delbyte)! - Keep `fetchAccessToken` referentially stable across silent renewals.

  Convex's `ConvexProviderWithAuth` lists `fetchAccessToken` in two `useEffect`
  dependency arrays. When silent renew lands (`USER_LOADED` updates `user.id_token`),
  the previous implementation produced a new callback identity each time, which
  tore down and re-established the Convex auth subscription. During that window
  `useConvexAuth().isAuthenticated` flipped to `false` and Convex's `<Authenticated>`
  / `<Unauthenticated>` switch unmounted the authed subtree. Reading the token
  and `signinSilent` through refs makes the callback stable, so silent renewal
  no longer remounts the authed subtree.

## 1.0.44

### Patch Changes

- [#24](https://github.com/withzeusai/hercules-js/pull/24) [`3c01de3`](https://github.com/withzeusai/hercules-js/commit/3c01de3f1f3c075362abc5e8e8dc45a710b4baf5) Thanks [@grant0417](https://github.com/grant0417)! - Fix Convex provider reporting `isLoading` as `true` when `isAuthenticated` is already `true`, preventing unnecessary loading states. Skip token refresh when the current token won't expire within the next hour.

## 1.0.43

### Patch Changes

- [#20](https://github.com/withzeusai/hercules-js/pull/20) [`1b71f08`](https://github.com/withzeusai/hercules-js/commit/1b71f08fbc22204fed07475fa35a672accbed1bc) Thanks [@delbyte](https://github.com/delbyte)! - Re-enable forced token refresh in `ConvexProviderWithHerculesAuth` so Convex
  can recover after a 401 instead of getting the same expired id token back.
  Concurrent refresh requests share a single in-flight `signinSilent` call to
  avoid the React 19 strict-mode duplicate-refresh race that motivated the
  original disable.

## 1.0.42

### Patch Changes

- [#17](https://github.com/withzeusai/hercules-js/pull/17) [`8c4f95f`](https://github.com/withzeusai/hercules-js/commit/8c4f95ff1fde1c98a855b16b8653af3bb35f086b) Thanks [@grant0417](https://github.com/grant0417)! - Add `signin` method to `useAuth` hook that wraps `signinRedirect` in a stable callback

## 1.0.41

### Patch Changes

- [#14](https://github.com/withzeusai/hercules-js/pull/14) [`5efd2ba`](https://github.com/withzeusai/hercules-js/commit/5efd2bacb54710376c585f4362c0e7988e8bf7fb) Thanks [@grant0417](https://github.com/grant0417)! - Add changesets for package versioning and publishing
