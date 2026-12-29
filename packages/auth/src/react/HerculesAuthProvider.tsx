"use client";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AuthProvider as ReactAuthProvider,
  type AuthProviderUserManagerProps,
  useAuth,
} from "react-oidc-context";
import { InMemoryWebStorage, WebStorageStateStore, type UserManagerSettings } from "oidc-client-ts";
import { HerculesAuthProviderContext, type SignOutState } from "../internal/auth-context";
import { withRefreshLock } from "../internal/refresh-lock";
import { HerculesUserManager } from "../internal/user-manager";
import {
  clearHerculesImpersonationParamsFromUrl,
  getHerculesImpersonationStorageKey,
  HERCULES_IMPERSONATION_SESSION_ID_PARAM,
  HERCULES_IMPERSONATION_TOKEN_PARAM,
  rememberHerculesImpersonationSession,
} from "./impersonation-core";

const RECOVERY_TIMEOUT_MS = 10_000;
const LOCK_GRACE_MS = 5_000;

export type HerculesAuthProviderProps = Omit<AuthProviderUserManagerProps, "userManager"> & {
  userManagerSettings?: Partial<UserManagerSettings>;
  authority: string;
  client_id: string;
  loadingFallback?: ReactNode;
};

function onSigninCallback() {
  window.history.replaceState({}, document.title, window.location.pathname);
}

function onSignoutCallback() {
  window.location.pathname = "";
}

const DEFAULT_AUTH_CONFIG: Partial<HerculesAuthProviderProps> = {
  onSignoutCallback,
  onSigninCallback,
};

export function useHerculesAuthProvider() {
  const context = useContext(HerculesAuthProviderContext);
  if (!context) {
    throw new Error("HerculesAuthProviderContext not found");
  }
  return context;
}

/**
 * Browsers that deny storage to a frame, such as a third-party iframe with
 * third-party cookies blocked, throw `SecurityError` from the `localStorage`
 * getter. Firefox still allows `sessionStorage` there, which keeps the OIDC
 * state across the sign-in redirect. Memory is the last resort: the app
 * renders, but a redirect sign-in cannot complete in that frame. The state
 * store needs this too: the oidc-client-ts default reads `localStorage`.
 */
function getAuthStorage(): Storage {
  try {
    return window.localStorage;
  } catch {
    try {
      return window.sessionStorage;
    } catch {
      return new InMemoryWebStorage();
    }
  }
}

function resumeSignOut(key: string): boolean {
  // Provider redirects start a new navigation. Only a reload resumes a retry.
  try {
    const [entry] = performance.getEntriesByType("navigation");
    return (
      entry !== undefined &&
      "type" in entry &&
      entry.type === "reload" &&
      window.sessionStorage.getItem(key) === "1"
    );
  } catch {
    return false;
  }
}

function DefaultLoadingFallback() {
  return (
    <div
      role="status"
      aria-label="Loading"
      style={{
        position: "fixed",
        inset: 0,
        display: "grid",
        placeItems: "center",
        pointerEvents: "none",
      }}
    >
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" opacity="0.25" />
        <path d="M22 12a10 10 0 0 0-10-10" strokeLinecap="round">
          <animateTransform
            attributeName="transform"
            type="rotate"
            from="0 12 12"
            to="360 12 12"
            dur="0.8s"
            repeatCount="indefinite"
          />
        </path>
      </svg>
    </div>
  );
}

function AuthRecoveryGate({
  children,
  loadingFallback,
  skipRecovery,
}: {
  children: ReactNode;
  loadingFallback: ReactNode;
  skipRecovery: boolean;
}) {
  const { user, isLoading, signinSilent } = useAuth();
  const { setSignOut } = useHerculesAuthProvider();
  useEffect(() => {
    // A newly loaded user supersedes any previous sign-out attempt.
    if (user) setSignOut({ pending: false });
  }, [user, setSignOut]);
  const userExpired = user?.expired === true;
  const hasAttempted = useRef(false);
  const signinSilentRef = useRef(signinSilent);
  signinSilentRef.current = signinSilent;
  const [recoveryDone, setRecoveryDone] = useState(false);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    if (skipRecovery) {
      hasAttempted.current = true;
      setRecoveryDone(true);
      return;
    }
    if (isLoading) return;
    if (hasAttempted.current) return;
    hasAttempted.current = true;

    if (!user || !userExpired) {
      setRecoveryDone(true);
      return;
    }

    setRecovering(true);
    const finish = () => {
      setRecovering(false);
      setRecoveryDone(true);
    };
    setTimeout(finish, RECOVERY_TIMEOUT_MS);

    void withRefreshLock(async () => {
      await Promise.race([
        signinSilentRef.current().catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, RECOVERY_TIMEOUT_MS + LOCK_GRACE_MS)),
      ]);
    }).finally(finish);
  }, [isLoading, skipRecovery, userExpired]);

  const shouldBlock = !skipRecovery && (recovering || (!recoveryDone && !isLoading && userExpired));

  if (shouldBlock) {
    return <>{loadingFallback}</>;
  }

  return <>{children}</>;
}

/**
 * A wrapper React component which provides a {@link ReactAuthProvider}
 * configured with Hercules Auth.
 *
 * @public
 */
export function HerculesAuthProvider({
  children,
  userManagerSettings,
  authority,
  client_id,
  loadingFallback = <DefaultLoadingFallback />,
  ...props
}: HerculesAuthProviderProps) {
  const automaticSilentRenewExplicit = userManagerSettings?.automaticSilentRenew === true;
  const [{ userManager, impersonationStorageKey }] = useState(() => {
    const effectiveAuthority = userManagerSettings?.authority ?? authority;
    const effectiveClientId = userManagerSettings?.client_id ?? client_id;

    const userManager = new HerculesUserManager({
      ...userManagerSettings,
      authority: effectiveAuthority,
      client_id: effectiveClientId,
      prompt: userManagerSettings?.prompt ?? "select_account",
      response_type: userManagerSettings?.response_type ?? "code",
      scope: userManagerSettings?.scope ?? "openid profile email offline_access",
      redirect_uri: userManagerSettings?.redirect_uri ?? `${window.location.origin}/auth/callback`,
      post_logout_redirect_uri:
        userManagerSettings?.post_logout_redirect_uri ?? window.location.origin,
      userStore:
        userManagerSettings?.userStore ?? new WebStorageStateStore({ store: getAuthStorage() }),
      stateStore:
        userManagerSettings?.stateStore ?? new WebStorageStateStore({ store: getAuthStorage() }),
      // Started in the effect below, so a manager that React creates and
      // discards (Strict Mode runs this initializer twice) never renews.
      automaticSilentRenew: false,
      silentRequestTimeoutInSeconds:
        userManagerSettings?.silentRequestTimeoutInSeconds ?? RECOVERY_TIMEOUT_MS / 1000,
    });
    // Only the constructor reads this, so report the caller's value afterward.
    Object.assign(userManager.settings, { automaticSilentRenew: automaticSilentRenewExplicit });

    return {
      userManager,
      impersonationStorageKey: getHerculesImpersonationStorageKey(
        effectiveAuthority,
        effectiveClientId,
      ),
    };
  });

  const pendingKey = `hercules-auth:signout-pending:${userManager.settings.authority}:${userManager.settings.client_id}`;
  const [signOut, setSignOut] = useState<SignOutState>(() => ({
    pending: resumeSignOut(pendingKey),
  }));
  useEffect(() => {
    try {
      if (signOut.pending) window.sessionStorage.setItem(pendingKey, "1");
      else window.sessionStorage.removeItem(pendingKey);
    } catch {
      // Storage can be unavailable in a frame. This page can still retry.
    }
  }, [pendingKey, signOut.pending]);

  useEffect(() => {
    if (automaticSilentRenewExplicit) {
      userManager.startSilentRenew();
      return () => userManager.stopSilentRenew();
    }
    let retryTimerId: ReturnType<typeof setTimeout> | null = null;
    let timeoutRetryCount = 0;
    let stopped = false;
    const events = userManager.events as unknown as {
      _raiseSilentRenewError?: (e: Error) => void;
    };
    const tryRenew = () => {
      if (stopped) return;
      void withRefreshLock(async () => {
        if (stopped) return;
        try {
          await userManager.signinSilent();
          timeoutRetryCount = 0;
        } catch (err) {
          if (stopped) return;
          const isTimeout = err instanceof Error && err.name === "ErrorTimeout";
          if (isTimeout) {
            timeoutRetryCount++;
            const maxRetries = (
              userManager.settings as {
                maxSilentRenewTimeoutRetries?: number;
              }
            ).maxSilentRenewTimeoutRetries;
            if (maxRetries !== undefined && timeoutRetryCount > maxRetries) {
              timeoutRetryCount = 0;
              events._raiseSilentRenewError?.(err as Error);
              return;
            }
            retryTimerId = setTimeout(() => {
              retryTimerId = null;
              tryRenew();
            }, 5000);
          } else {
            timeoutRetryCount = 0;
            events._raiseSilentRenewError?.(err as Error);
          }
        }
      });
    };
    const onExpiring = () => tryRenew();
    userManager.events.addAccessTokenExpiring(onExpiring);
    return () => {
      stopped = true;
      userManager.events.removeAccessTokenExpiring(onExpiring);
      if (retryTimerId !== null) clearTimeout(retryTimerId);
    };
  }, [userManager, automaticSilentRenewExplicit]);

  return (
    <HerculesAuthProviderContext.Provider
      value={{ userManager, impersonationStorageKey, signOut, setSignOut }}
    >
      <ReactAuthProvider userManager={userManager} {...DEFAULT_AUTH_CONFIG} {...props}>
        <HerculesImpersonationHandoff storageKey={impersonationStorageKey} />
        <AuthRecoveryGate
          loadingFallback={loadingFallback}
          skipRecovery={hasCompleteImpersonationHandoff()}
        >
          {children}
        </AuthRecoveryGate>
      </ReactAuthProvider>
    </HerculesAuthProviderContext.Provider>
  );
}

function HerculesImpersonationHandoff({ storageKey }: { storageKey: string }) {
  const auth = useAuth();
  const hasStartedRef = useRef(false);

  useEffect(() => {
    if (hasStartedRef.current || typeof window === "undefined") return;

    const url = new URL(window.location.href);
    const impersonationSessionId = url.searchParams.get(HERCULES_IMPERSONATION_SESSION_ID_PARAM);
    const impersonationToken = url.searchParams.get(HERCULES_IMPERSONATION_TOKEN_PARAM);
    if (!impersonationSessionId && !impersonationToken) return;
    if (!impersonationSessionId || !impersonationToken) {
      window.history.replaceState(
        {},
        document.title,
        clearHerculesImpersonationParamsFromUrl(url).toString(),
      );
      return;
    }
    if (auth.isLoading) return;

    hasStartedRef.current = true;
    rememberHerculesImpersonationSession(storageKey, impersonationSessionId);
    window.history.replaceState(
      {},
      document.title,
      clearHerculesImpersonationParamsFromUrl(url).toString(),
    );

    void (async () => {
      if (auth.isAuthenticated) {
        await auth.removeUser();
      }

      await auth.signinRedirect({
        extraQueryParams: {
          [HERCULES_IMPERSONATION_SESSION_ID_PARAM]: impersonationSessionId,
          [HERCULES_IMPERSONATION_TOKEN_PARAM]: impersonationToken,
        },
      });
    })();
  }, [auth, storageKey]);

  return null;
}

function hasCompleteImpersonationHandoff(): boolean {
  if (typeof window === "undefined") return false;

  const params = new URL(window.location.href).searchParams;
  return (
    params.has(HERCULES_IMPERSONATION_SESSION_ID_PARAM) &&
    params.has(HERCULES_IMPERSONATION_TOKEN_PARAM)
  );
}
