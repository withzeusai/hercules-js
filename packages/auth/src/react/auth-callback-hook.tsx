"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { hasAuthParams, type ErrorContext } from "react-oidc-context";
import { useAuth } from "./use-auth";
import { ConvexError } from "convex/values";

const DEFAULT_TIMEOUT_MS = 20000; // 20 second timeout
// Once the tokens are saved, the backend confirming them (such as a Convex
// WebSocket on Safari) can take longer than the token exchange.
const MIN_TIMEOUT_AFTER_TOKENS_MS = 60_000;
const MISSING_STATE_MESSAGE = "No matching state found in storage";
const MISSING_STATE_RETRY_KEY = "hercules-auth:missing-state-retry";

function convexErrorMessage(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null || !("message" in data)) return undefined;
  return typeof data.message === "string" ? data.message : undefined;
}

function claimMissingStateRetry(error: ErrorContext): boolean {
  if (error.source !== "signinCallback" || error.message !== MISSING_STATE_MESSAGE) return false;

  const url = new URL(window.location.href);
  if (!url.searchParams.has("code")) return false;

  try {
    if (window.sessionStorage.getItem(MISSING_STATE_RETRY_KEY) !== null) return false;
    window.sessionStorage.setItem(MISSING_STATE_RETRY_KEY, "1");
  } catch {
    return false;
  }

  url.searchParams.delete("code");
  url.searchParams.delete("state");
  window.history.replaceState({}, document.title, url.toString());
  return true;
}

// A finished sign-in re-arms the retry, so a later stale callback in the same
// tab (Back to the sign-in page, then Continue) restarts sign-in again.
function releaseMissingStateRetry(): void {
  try {
    window.sessionStorage.removeItem(MISSING_STATE_RETRY_KEY);
  } catch {
    // Storage is unavailable, so the retry was never claimed.
  }
}

/**
 * Authentication callback status states
 * @public
 */
export type AuthCallbackStatus =
  | "processing-oauth" // OIDC is processing the callback
  | "waiting-backend" // OIDC authenticated, waiting for backend
  | "syncing" // Syncing user with backend (e.g., creating user record)
  | "success" // All done
  | "error"; // Something went wrong

/**
 * Options for the useAuthCallback hook
 * @public
 */
export interface UseAuthCallbackOptions {
  /**
   * How long each step waits before offering a retry. A late response can still
   * complete the callback. After tokens are saved, each step gets at least 60 seconds.
   * @default 20000
   */
  timeoutMs?: number;

  /**
   * Whether the backend (e.g., Convex) is authenticated.
   * The hook will wait for this to be true before calling onSync.
   */
  isBackendAuthenticated?: boolean;

  /**
   * Called when the backend is authenticated and ready to sync.
   * Use this to create/update the user in your backend.
   * Return a promise that resolves when sync is complete.
   */
  onSync?: () => Promise<void>;

  /**
   * Called when authentication is successful and sync is complete.
   * Use this to redirect the user.
   */
  onSuccess?: () => void;

  /**
   * Called when OIDC is not authenticated and there are no auth params.
   * This typically means the user navigated directly to the callback page.
   * Use this to redirect them away.
   */
  onNoAuthParams?: () => void;
}

/**
 * Return type for the useAuthCallback hook
 * @public
 */
export interface UseAuthCallbackResult {
  /** Current status of the auth callback flow */
  status: AuthCallbackStatus;

  /** Error message if status is "error" */
  error: string | null;

  /** Whether the auth callback is still in progress */
  isLoading: boolean;

  /** Whether the auth callback completed successfully */
  isSuccess: boolean;

  /** Whether there was an error */
  isError: boolean;

  /** Retry the authentication flow by redirecting to the auth provider */
  retry: () => Promise<void>;
}

/**
 * A hook for handling OAuth/OIDC callback flows.
 *
 * This hook manages the complete authentication callback lifecycle:
 * 1. Processing the OAuth callback from the identity provider
 * 2. Waiting for backend authentication (e.g., Convex)
 * 3. Syncing user data with your backend
 * 4. Handling success and error states
 *
 * @example
 * ```tsx
 * function AuthCallback() {
 *   const navigate = useNavigate();
 *   const { isAuthenticated } = useConvexAuth();
 *   const updateUser = useMutation(api.users.updateCurrentUser);
 *
 *   const { status, error, retry } = useAuthCallback({
 *     isBackendAuthenticated: isAuthenticated,
 *     onSync: () => updateUser(),
 *     onSuccess: () => navigate("/", { replace: true }),
 *     onNoAuthParams: () => navigate("/", { replace: true }),
 *   });
 *
 *   if (status === "error") {
 *     return <ErrorState message={error} onRetry={retry} />;
 *   }
 *
 *   return <LoadingSpinner />;
 * }
 * ```
 *
 * @public
 */
export function useAuthCallback(options: UseAuthCallbackOptions = {}): UseAuthCallbackResult {
  const {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    isBackendAuthenticated = true,
    onSync,
    onSuccess,
    onNoAuthParams,
  } = options;

  const {
    isLoading: isAuthLoading,
    isAuthenticated: isOidcAuthenticated,
    error: oidcError,
    signinRedirect,
  } = useAuth();

  // A redirect starts a new sign-in in another document. Only its own failure
  // or timeout should update this page while navigation is pending.
  type Restart = { previousError: ErrorContext | undefined };
  type Step = AuthCallbackStatus | Restart;
  const [step, setStep] = useState<Step>("processing-oauth");
  const [notice, setNotice] = useState<{ step: Step; message: string }>();
  const restart = useRef<Restart | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Track mount state to prevent state updates after unmount
  const mountedRef = useRef(true);
  // Track if we had auth params on mount (won't change during lifecycle)
  const hadAuthParams = useRef(hasAuthParams());
  // Track if we've already started sync to prevent double execution
  const syncStarted = useRef(false);

  // Reset on mount, cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    syncStarted.current = false;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const retry = useCallback(async () => {
    const attempt = { previousError: oidcError };
    restart.current = attempt;
    setStep(attempt);
    setError(null);
    try {
      await signinRedirect();
    } catch (err) {
      if (!mountedRef.current || restart.current !== attempt) return;
      setError(err instanceof Error ? err.message : "Failed to restart sign-in. Please try again.");
      setStep("error");
    }
  }, [oidcError, signinRedirect]);

  // A timeout exposes the retry button without cancelling work that can still finish.
  useEffect(() => {
    if (step === "success" || step === "error") return;

    const stepTimeoutMs =
      step === "waiting-backend" || step === "syncing"
        ? Math.max(timeoutMs, MIN_TIMEOUT_AFTER_TOKENS_MS)
        : timeoutMs;
    const timeout = setTimeout(() => {
      if (mountedRef.current) {
        setNotice({ step, message: "Authentication timed out. Please try again." });
      }
    }, stepTimeoutMs);

    return () => clearTimeout(timeout);
  }, [step, timeoutMs]);

  // Track OIDC authentication progression
  useEffect(() => {
    if (typeof step !== "string") {
      if (oidcError?.source === "signinRedirect" && oidcError !== step.previousError) {
        setStep("error");
        setError(oidcError.message || "Failed to restart sign-in. Please try again.");
      }
      return;
    }
    if (restart.current || (step !== "processing-oauth" && step !== "waiting-backend")) return;

    // Handle OIDC errors
    if (oidcError) {
      if (claimMissingStateRetry(oidcError)) {
        void retry();
        return;
      }
      setStep("error");
      setError(oidcError.message || "Authentication failed");
      return;
    }

    // No auth params and not authenticated - navigated here directly
    if (!hadAuthParams.current && !isAuthLoading && !isOidcAuthenticated) {
      onNoAuthParams?.();
      return;
    }

    // OIDC is done loading and authenticated - move to waiting for backend
    if (!isAuthLoading && isOidcAuthenticated && step === "processing-oauth") {
      releaseMissingStateRetry();
      setStep("waiting-backend");
      return;
    }

    // OIDC finished but not authenticated (and we had auth params)
    // Wait a bit before declaring failure to avoid race conditions
    if (
      hadAuthParams.current &&
      !isAuthLoading &&
      !isOidcAuthenticated &&
      !oidcError &&
      step === "processing-oauth"
    ) {
      // Use a small delay to avoid race condition during OIDC state transitions
      const failureTimeout = setTimeout(() => {
        if (mountedRef.current && !isOidcAuthenticated) {
          setNotice({ step, message: "Authentication was cancelled or failed. Please try again." });
        }
      }, 500);

      return () => clearTimeout(failureTimeout);
    }

    return;
  }, [isAuthLoading, isOidcAuthenticated, oidcError, step, onNoAuthParams, retry]);

  // Sync with backend once backend is authenticated
  useEffect(() => {
    if (
      step !== "waiting-backend" ||
      !isBackendAuthenticated ||
      !isOidcAuthenticated ||
      oidcError ||
      restart.current
    ) {
      return;
    }
    if (syncStarted.current) return;

    syncStarted.current = true;

    async function performSync() {
      if (!mountedRef.current) return;

      setStep("syncing");

      try {
        if (onSync) {
          await onSync();
        }

        if (mountedRef.current && !restart.current) {
          setStep("success");
        }
      } catch (err) {
        if (!mountedRef.current || restart.current) return;
        console.error("Auth callback sync failed:", err);

        if (err instanceof ConvexError) {
          // try to extract the error message from the convex error
          const message = convexErrorMessage(err.data);
          if (message !== undefined) {
            setStep("error");
            setError(message);
            return;
          }
        }

        // Check if it's an authentication error
        const errorMessage =
          err instanceof Error
            ? err.message
            : "Failed to complete authentication. Please try again.";

        setStep("error");
        setError(errorMessage);
      }
    }

    performSync();
  }, [step, isBackendAuthenticated, isOidcAuthenticated, oidcError, onSync]);

  const currentNotice = notice?.step === step ? notice.message : null;
  const activeStatus = typeof step === "string" ? step : "processing-oauth";
  const status = currentNotice ? "error" : activeStatus;

  // Handle successful completion
  useEffect(() => {
    if (status === "success" && !restart.current) {
      onSuccess?.();
    }
  }, [status, onSuccess]);

  return {
    status,
    error: currentNotice ?? error,
    isLoading: status !== "success" && status !== "error",
    isSuccess: status === "success",
    isError: status === "error",
    retry,
  };
}
