---
"create-eth": minor
---

New projects ship with 21 [ETHSkills](https://github.com/austintgriffith/ethskills) next to the Scaffold-ETH 2 skills in `.agents/skills/`, pinned in `skills-lock.json`. Run `yarn skills update` to refresh them. create-eth links every skill into `.claude/skills/` and into the folder of the coding agent running it. Use the new `-a, --agent <name>` flag to link skills for other agents.
