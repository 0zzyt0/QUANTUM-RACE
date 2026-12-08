# CLAUDE.md

All shared rules live in **[AGENTS.md](AGENTS.md)** — read it first, then `COORDINATION.md` and `DEVELOPMENT_STATUS.md`. This file intentionally adds no architectural rules of its own, so nothing here can conflict with what other agents follow.

Claude-specific notes:

- Branch prefix: `feature/claude/QR-XXX-…`.
- The GitHub CLI token in Claude's cloud workspace may be unavailable; when Claude cannot create Issues, it records tasks in `COORDINATION.md` and ChatGPT mirrors them to Issues.
- End commits with the session attribution lines provided by the environment.
