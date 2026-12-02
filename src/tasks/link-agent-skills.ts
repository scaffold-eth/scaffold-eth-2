import { promises as fs } from "fs";
import path from "path";
import type { DefaultRenderer, ListrTaskWrapper, SimpleRenderer } from "listr2";

const SKILLS_DIR = ".agents/skills";
const CLAUDE_SKILLS_DIR = ".claude/skills";

type LinkResult = "linked" | "copied" | "skipped";

// Most coding agents read `.agents/skills/` natively. Claude Code still requires `.claude/skills/`.
export async function linkAgentSkills(
  targetDir: string,
  task: ListrTaskWrapper<any, typeof DefaultRenderer, typeof SimpleRenderer>,
) {
  const skillsDir = path.join(targetDir, SKILLS_DIR);
  const claudeSkillsDir = path.join(targetDir, CLAUDE_SKILLS_DIR);
  const skills = await listSkillDirs(skillsDir);

  await fs.mkdir(claudeSkillsDir, { recursive: true });
  const results = await Promise.all(
    skills.map(name => linkSkill(path.join(skillsDir, name), path.join(claudeSkillsDir, name))),
  );

  const linked = results.filter(r => r === "linked").length;
  const copied = results.filter(r => r === "copied").length;
  const skipped = results.filter(r => r === "skipped").length;

  task.title = formatTaskTitle(linked, copied, skipped);
}

function formatTaskTitle(linked: number, copied: number, skipped: number): string {
  if (linked > 0 && copied === 0 && skipped === 0) {
    return `🤖 Linked ${linked} skills from ${SKILLS_DIR} into ${CLAUDE_SKILLS_DIR}`;
  }
  if (copied > 0 && linked === 0 && skipped === 0) {
    return `🤖 Copied ${copied} skills from ${SKILLS_DIR} into ${CLAUDE_SKILLS_DIR} (symlinks unavailable; re-copy after \`yarn skills update\`)`;
  }
  const parts: string[] = [];
  if (linked > 0) parts.push(`linked ${linked}`);
  if (copied > 0) parts.push(`copied ${copied} (symlinks unavailable; re-copy after \`yarn skills update\`)`);
  if (skipped > 0) parts.push(`skipped ${skipped} existing`);
  if (parts.length === 0) return `🤖 No skills found in ${SKILLS_DIR}`;
  return `🤖 Agent skills (${SKILLS_DIR} -> ${CLAUDE_SKILLS_DIR}): ${parts.join(", ")}`;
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

// Relative symlink on POSIX and Windows (Developer Mode); copy fallback only on Windows EPERM.
// Avoids NTFS junctions inside git repositories, where absolute paths or directory traversal can break clones.
async function linkSkill(skillDir: string, linkPath: string): Promise<LinkResult> {
  const exists = await fs.lstat(linkPath).then(
    () => true,
    () => false,
  );
  if (exists) return "skipped";

  const relativeTarget = path.relative(path.dirname(linkPath), skillDir);
  try {
    await fs.symlink(relativeTarget, linkPath, process.platform === "win32" ? "dir" : undefined);
    return "linked";
  } catch (err) {
    if (process.platform === "win32" && isErrnoException(err) && err.code === "EPERM") {
      await fs.cp(skillDir, linkPath, { recursive: true });
      return "copied";
    }
    throw err;
  }
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === "object" && err !== null && "code" in err;
}
