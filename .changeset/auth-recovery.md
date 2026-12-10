---
"@usehercules/auth": patch
"@usehercules/auth-tanstack": patch
---

Clear local authentication state on sign-out and end the hosted app's login-gate session. React sign-in callbacks now recover when a slow token exchange or backend confirmation completes. TanStack sign-out also clears pending sign-in cookies.
