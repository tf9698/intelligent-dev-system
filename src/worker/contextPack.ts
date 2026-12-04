/**
 * 上下文包构建 —— 控成本的核心。
 * 思路：与其让 worker 满仓 Read 探索（上轮 input 37万 tokens 多来自反复往返读文件），
 * 不如由编排引擎**预先把相关切片喂进去**：浅层仓库 outline + scope 内已有文件（带预算截断）。
 * 全程只读、纯本地、不花钱。
 */
import * as fs from "fs";
import * as path from "path";
import { Task } from "../types";

const skipDirs = new Set(["node_modules", ".git", ".worktrees", "dist", "build", ".next"]);
const skipExt = /\.(png|jpe?g|gif|svg|ico|lock|min\.js|min\.css|map)$/i;

export function estimateTokens(chars: number): number {
  return Math.round(chars / 4); // 粗估，足够做预算对照
}

/** 浅层仓库结构（默认 2 层），替代 worker 自己去 ls/遍历。 */
export function repoOutline(root: string, maxDepth = 2, maxLines = 120): string {
  const lines: string[] = [];
  const walk = (dir: string, depth: number, prefix: string): void => {
    if (depth > maxDepth || lines.length >= maxLines) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (lines.length >= maxLines) break;
      if (skipDirs.has(e.name)) continue;
      if (e.isDirectory()) {
        lines.push(`${prefix}${e.name}/`);
        walk(path.join(dir, e.name), depth + 1, prefix + "  ");
      } else {
        lines.push(`${prefix}${e.name}`);
      }
    }
  };
  walk(root, 0, "");
  return lines.join("\n");
}

function collectFiles(dir: string, out: string[]): void {
  let ents: fs.Dirent[];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of ents) {
    if (skipDirs.has(e.name) || skipExt.test(e.name)) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) collectFiles(abs, out);
    else out.push(abs);
  }
}

export interface ContextPack {
  pack: string;
  filesIncluded: string[];
  chars: number;
  estTokens: number;
}

/** 按 task.scope 预取已有文件 + 仓库 outline，拼成预算受控的上下文包。 */
export function buildContextPack(root: string, task: Task, budgetChars: number): ContextPack {
  const files: string[] = [];
  for (const s of task.scope || []) {
    const abs = path.resolve(root, s);
    if (!fs.existsSync(abs)) continue; // 新建目录会不存在，正常
    if (fs.statSync(abs).isDirectory()) collectFiles(abs, files);
    else files.push(abs);
  }
  // 始终把入口类型带上，便于接口对齐
  const core = path.resolve(root, "src/types.ts");
  if (fs.existsSync(core) && !files.includes(core)) files.push(core);

  let pack = `# 仓库结构（浅层 outline，勿再遍历）\n${repoOutline(root)}\n\n# 相关已有文件（已内嵌，勿重复 Read）\n`;
  const included: string[] = [];
  for (const f of files) {
    let content: string;
    try {
      content = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    if (content.length > 4000) content = content.slice(0, 4000) + "\n...(截断)";
    const rel = path.relative(root, f);
    const block = `## ${rel}\n\`\`\`\n${content}\n\`\`\`\n`;
    if (pack.length + block.length > budgetChars) {
      pack += `## ${rel}\n(超预算，未内嵌——如确需再 Read)\n`;
      continue;
    }
    pack += block;
    included.push(rel);
  }
  return { pack, filesIncluded: included, chars: pack.length, estTokens: estimateTokens(pack.length) };
}
