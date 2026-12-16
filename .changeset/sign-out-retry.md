---
"@usehercules/auth": patch
"@usehercules/auth-tanstack": patch
---

Use `useAuth().signOutPending` to keep a sign-out button available if clearing the login cookie fails after the app session ends. The flag survives a reload when tab storage is available. TanStack clears the user and tokens when the app signs out. React also preserves the sign-in return path when a token refresh finishes during backend sync.
