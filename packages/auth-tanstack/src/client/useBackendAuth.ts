import { useCallback, useMemo } from "react";
import { useAuth } from "./HerculesAuthProvider";
import { useIdToken } from "./useIdToken";

/** What {@link useBackendAuth} returns: the shape a backend's auth provider takes. */
export interface BackendAuth {
  /** Whether the session or its ID token is still loading. */
  isLoading: boolean;
  /** Whether there is a signed-in user with an ID token to send. */
  isAuthenticated: boolean;
  /** The session's current ID token, or null when there is none. */
  fetchAccessToken: (options: { forceRefreshToken: boolean }) => Promise<string | null>;
}

/**
 * The signed-in user's ID token, for a backend's auth provider: the hook
 * Olympus's `OlympusProviderWithAuth` takes as `useAuth`. It must be called
 * inside a configured `HerculesAuthProvider`.
 *
 * `isAuthenticated` means "an ID token exists", not "a session exists". The
 * provider is seeded with `initialAuth` during SSR, so `user` is set from the
 * first client render, before the token store has fetched anything. Reporting
 * authenticated then would have the backend ask for a token the store does
 * not have yet, read the empty answer as signed out, and run the page's
 * queries without the user.
 *
 * `fetchAccessToken` hands back the token store's current ID token, which the
 * store refreshes on its own ahead of expiry, whatever `forceRefreshToken`
 * says: no refresh grant per page load, and never an empty answer for a live
 * session. It keeps its identity while the user does, so a backend signs in
 * again only when the user changes.
 *
 * With server rendering, create the client with `expectAuth: true`, so the
 * queries the server rendered do not run again signed out before the token
 * arrives.
 *
 * @example
 * <OlympusProviderWithAuth client={client} useAuth={useBackendAuth}>
 *   <App />
 * </OlympusProviderWithAuth>
 *
 * @public
 */
export function useBackendAuth(): BackendAuth {
  const { user, loading } = useAuth();
  const { idToken, loading: tokenLoading, getIdToken } = useIdToken();
  const userId = user?.id;

  const isAuthenticated = user !== null && idToken != null;
  // Once authenticated, stay out of the loading state: a background refresh
  // must not make the backend hold its requests again.
  const isLoading = isAuthenticated ? false : loading || tokenLoading;

  const fetchAccessToken = useCallback(
    async () => {
      try {
        return (await getIdToken()) ?? null;
      } catch {
        // Resolve rather than reject: the token store schedules its own retry
        // and re-renders this hook when a token lands.
        return null;
      }
    },
    // A new identity for a new user, so the backend asks again as them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getIdToken, userId],
  );

  return useMemo(
    () => ({ isLoading, isAuthenticated, fetchAccessToken }),
    [isLoading, isAuthenticated, fetchAccessToken],
  );
}
