---
"@usehercules/auth": patch
---

Keep users signed in when a token renewal reply is lost. Each renewal replaces the refresh token, and the provider accepts the replaced token for five minutes only. A renewal that lost its connection, timed out, or got a 5xx is now retried with the same token for up to four minutes, 10 to 30 seconds apart and right away when the browser comes back online or the tab becomes visible, instead of waiting for the next page load. Renewal requests now time out after `silentRequestTimeoutInSeconds` (10 seconds by default) as intended, doubling on each retry up to a minute, so a stalled request no longer holds up every later renewal. Two renewals of the same token in one tab share one request. When the provider refuses a refresh token, the stored session is cleared, so the browser stops resending a token that can never work and the app shows the signed-out state.
