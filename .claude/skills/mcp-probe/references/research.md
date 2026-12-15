# Public-web research (moved)

**Read when:** the question is the deployed site or the public web, not the working tree.

That work belongs to the `deploy-research` agent (`.claude/agents/deploy-research.md`): curl for github.io, WebFetch /
WebSearch for prose, read-only. This skill's Chrome cannot reach github.io from a container
([web-egress.md](web-egress.md)), and a public-web fetcher never targets the working tree (localhost). "Is it live?"
from the user is skill `check`.
