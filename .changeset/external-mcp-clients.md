---
"@usehercules/agents": minor
---

The app's users can connect Claude, Claude Code, ChatGPT or Codex to the app's tools. Set `externalClients: true` on `defineTools`: the tool server then tells such a client where to sign in, and takes the token Hercules Auth issues it once the user approves. The client's calls reach a tool's handler as that user, with `caller.agentId` null. Off by default: without it, only Hercules can call the server, as before.
