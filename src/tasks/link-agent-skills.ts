import { promises as fs } from "fs";
import path from "path";
import type { DefaultRenderer, ListrTaskWrapper, SimpleRenderer } from "listr2";

const SKILLS_DIR = ".agents/skills";
const CLAUDE_SKILLS_DIR = ".claude/skills";

// Most coding agents read `.agents/skills/` natively. Claude Code still requires `.claude/skills/`.
export async function linkAgentSkills(
  targetDir: string,
  task: ListrTaskWrapper<any, typeof DefaultRenderer, typeof SimpleRenderer>,
) {
  const skillsDir = path.join(targetDir, SKILLS_DIR);
  const claudeSkillsDir = path.join(targetDir, CLAUDE_SKILLS_DIR);
  const skills = await listSkillDirs(skillsDir);

  await fs.mkdir(claudeSkillsDir, { recursive: true });
  await Promise.all(skills.map(name => linkSkill(path.join(skillsDir, name), path.join(claudeSkillsDir, name))));

  task.title = `🤖 Linked ${skills.length} skills from ${SKILLS_DIR} into ${CLAUDE_SKILLS_DIR}`;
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
