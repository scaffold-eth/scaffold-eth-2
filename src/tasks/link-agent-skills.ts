import { determineAgent } from "@vercel/detect-agent";
import chalk from "chalk";
import { promises as fs } from "fs";
import path from "path";
import type { DefaultRenderer, ListrTaskWrapper, SimpleRenderer } from "listr2";

const SKILLS_DIR = ".agents/skills";

// Project skills directory for every agent in skills@1.9.1 plus @vercel/detect-agent aliases.
// Agents mapped to SKILLS_DIR read `.agents/skills/` natively, so no extra links are created.
const AGENT_SKILLS_DIRS: Record<string, string> = {
  adal: ".adal/skills",
  "aider-desk": ".aider-desk/skills",
  amp: SKILLS_DIR,
  antigravity: SKILLS_DIR,
  "antigravity-cli": SKILLS_DIR,
  astrbot: "data/skills",
  augment: ".augment/skills",
  "augment-cli": ".augment/skills",
  "autohand-code": ".autohand/skills",
  bob: ".bob/skills",
  claude: ".claude/skills",
  "claude-code": ".claude/skills",
  cline: SKILLS_DIR,
  "codearts-agent": ".codeartsdoer/skills",
  codebuddy: ".codebuddy/skills",
  codemaker: ".codemaker/skills",
  codestudio: ".codestudio/skills",
  codex: SKILLS_DIR,
  "command-code": ".commandcode/skills",
  continue: ".continue/skills",
  cortex: ".cortex/skills",
  cowork: ".claude/skills",
  crush: ".crush/skills",
  cursor: SKILLS_DIR,
  "cursor-cli": SKILLS_DIR,
  deepagents: SKILLS_DIR,
  devin: ".devin/skills",
  dexto: SKILLS_DIR,
  droid: SKILLS_DIR,
  eve: "agent/skills",
  firebender: SKILLS_DIR,
  forgecode: ".forge/skills",
  fx: SKILLS_DIR,
  gemini: SKILLS_DIR,
  "gemini-cli": SKILLS_DIR,
  "github-copilot": SKILLS_DIR,
  goose: ".goose/skills",
  grok: ".grok/skills",
  "hermes-agent": ".hermes/skills",
  "iflow-cli": ".iflow/skills",
  "inference-sh": ".inferencesh/skills",
  jazz: ".jazz/skills",
  junie: ".junie/skills",
  kilo: SKILLS_DIR,
  kimchi: ".kimchi/skills",
  "kimi-code-cli": SKILLS_DIR,
  "kiro-cli": ".kiro/skills",
  kode: ".kode/skills",
  lingma: ".lingma/skills",
  loaf: SKILLS_DIR,
  mcpjam: ".mcpjam/skills",
  "minimax-code": ".minimax/skills",
  "mistral-vibe": ".vibe/skills",
  moxby: ".moxby/skills",
  mux: ".mux/skills",
  neovate: ".neovate/skills",
  ona: ".ona/skills",
  openclaw: "skills",
  opencode: SKILLS_DIR,
  openhands: ".openhands/skills",
  pi: SKILLS_DIR,
  pochi: ".pochi/skills",
  "posit-assistant": ".posit/assistant/skills",
  promptscript: SKILLS_DIR,
  qoder: ".qoder/skills",
  "qoder-cn": ".qoder/skills",
  "qwen-code": ".qwen/skills",
  reasonix: ".reasonix/skills",
  replit: SKILLS_DIR,
  roo: ".roo/skills",
  rovodev: ".rovodev/skills",
  "sarvam-code": SKILLS_DIR,
  "tabnine-cli": ".tabnine/agent/skills",
  terramind: ".terramind/skills",
  tinycloud: ".tinycloud/skills",
  trae: ".trae/skills",
  "trae-cn": ".trae/skills",
  universal: SKILLS_DIR,
  warp: SKILLS_DIR,
  windsurf: ".windsurf/skills",
  zcode: ".zcode/skills",
  zed: SKILLS_DIR,
  zencoder: ".zencoder/skills",
  zenflow: ".zencoder/skills",
};

export async function linkAgentSkills(
  targetDir: string,
  explicitAgents: string[],
  task: ListrTaskWrapper<any, typeof DefaultRenderer, typeof SimpleRenderer>,
) {
  // Claude Code is always wired. When a coding agent invokes create-eth, wire that agent too.
  // `AI_AGENT` can carry a version suffix, e.g. `claude-code_2-1-333_agent`.
  const { agent: callingAgent } = await determineAgent();
  const detectedAgent = callingAgent?.name.toLowerCase().split("_")[0];
  const agents = new Set(["claude-code", detectedAgent, ...explicitAgents]);

  const agentSkillsDirs = new Set<string>();
  const unknownAgents: string[] = [];
  for (const agent of agents) {
    if (!agent) continue;
    if (Object.hasOwn(AGENT_SKILLS_DIRS, agent)) {
      const dir = AGENT_SKILLS_DIRS[agent];
      if (dir !== SKILLS_DIR) agentSkillsDirs.add(dir);
    } else if (explicitAgents.includes(agent)) {
      // Unmapped env-detected agents (e.g. `v0`) have no local project skills dir and are skipped silently.
      unknownAgents.push(agent);
    }
  }

  const skillsDir = path.join(targetDir, SKILLS_DIR);
  const skills = await listSkillDirs(skillsDir);

  for (const agentSkillsDir of agentSkillsDirs) {
    await fs.mkdir(path.join(targetDir, agentSkillsDir), { recursive: true });
    await Promise.all(
      skills.map(name => linkSkill(path.join(skillsDir, name), path.join(targetDir, agentSkillsDir, name))),
    );
  }

  task.title = `🤖 Linked ${skills.length} skills from ${SKILLS_DIR} into ${[...agentSkillsDirs].join(", ")}`;
  if (unknownAgents.length > 0) {
    task.output = chalk.yellow(
      `Unknown agent(s): ${unknownAgents.join(", ")}. Supported IDs match the skills CLI (https://skills.sh).`,
    );
  }
}

// Follow directory symlinks (e.g. from extensions) and require a readable SKILL.md.
async function listSkillDirs(skillsDir: string): Promise<string[]> {
  const entries = await fs.readdir(skillsDir, { withFileTypes: true });
  const results = await Promise.all(
    entries.map(async entry => {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) return null;
      const isSkill = await fs.stat(path.join(skillsDir, entry.name, "SKILL.md")).then(
        stats => stats.isFile(),
        () => false,
      );
      return isSkill ? entry.name : null;
    }),
  );
  return results.filter((name): name is string => name !== null);
}

// Relative symlink on POSIX and Windows (Developer Mode); copy fallback when symlinking isn't allowed.
// Avoids NTFS junctions inside git repositories, where absolute paths or directory traversal can break clones.
async function linkSkill(skillDir: string, linkPath: string) {
  const exists = await fs.lstat(linkPath).then(
    () => true,
    () => false,
  );
  if (exists) return;

  const relativeTarget = path.relative(path.dirname(linkPath), skillDir);
  try {
    await fs.symlink(relativeTarget, linkPath, process.platform === "win32" ? "dir" : undefined);
  } catch {
    await fs.cp(skillDir, linkPath, { recursive: true });
  }
}
