---
"@usehercules/auth-tanstack": patch
---

A failed token exchange in `handleCallbackRoute` now sends the user back into the app with `?auth_error=token_exchange_failed` by default, like the other failures a new sign-in fixes, instead of answering with an HTTP 500 JSON body. A common cause is a callback URL that loads twice, whose second load presents a code the first already spent. `onError` and `errorRedirectUrl` still take precedence, and the failure is still logged as an error.
