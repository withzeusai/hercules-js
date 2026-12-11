---
"@usehercules/auth-tanstack": minor
---

`handleCallbackRoute` no longer answers a failed sign-in with an HTTP 500 JSON body by default. A failed token exchange (`token_exchange_failed`), a throwing `onSuccess` (`on_success_failed`), and a session that could not be sealed (`session_failed`) now send the user back into the app with `?auth_error=<reason>`, like the other callback failures. A common cause of a failed token exchange is two overlapping loads of the callback URL, where the second presents a code the first already spent. `onError` and `errorRedirectUrl` still take precedence, the failures are still logged as errors, no session cookie is set, and a session from an earlier sign-in is left as it was.
