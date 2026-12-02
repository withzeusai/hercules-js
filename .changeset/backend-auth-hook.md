---
"@usehercules/auth-tanstack": minor
---

Add `useBackendAuth` to `@usehercules/auth-tanstack/client`: the session's ID token in the shape a backend's auth provider takes, for an app on Olympus (`<OlympusProviderWithAuth client={client} useAuth={useBackendAuth}>`). The `convex` peer dependency is now optional, since such an app does not install it.
