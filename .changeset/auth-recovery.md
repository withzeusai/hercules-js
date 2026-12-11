---
"@usehercules/auth": patch
"@usehercules/auth-tanstack": patch
---

React sign-in can finish after a slow token exchange or backend confirmation, even after the retry button appears. Sign-out clears local authentication state before contacting the provider and clears the hosted app's login cookie. TanStack sign-out also cancels pending sign-ins and keeps delayed callbacks and refresh responses from restoring an old session.
