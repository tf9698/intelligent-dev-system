/**
 * 联调契约冲突检测。
 * 目标：捕获"破坏性契约变更"——某任务删掉了仍被其它代码引用的导出符号。
 * 纯静态、本地、不花钱。判定保守：只认"移除的导出 + 仍被引用"，避免误报。
 */
import { execFileSync } from "child_process";

const EXPORT_RE = [
  /export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/g,
  /export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)/g,
  /export\s+(?:class|interface|type|enum)\s+([A-Za-z0-9_$]+)/g,
];
const EXPORT_BRACE_RE = /export\s*\{([^}]*)\}/g;

/** 列出源文件里的导出符号名。 */
export function listExports(src: string): Set<string> {
  const out = new Set<string>();
  for (const re of EXPORT_RE) {
    let m: RegExpExecArray | null;
    const r = new RegExp(re.source, "g");
    while ((m = r.exec(src))) out.add(m[1]);
  }
  let m: RegExpExecArray | null;
  const rb = new RegExp(EXPORT_BRACE_RE.source, "g");
  while ((m = rb.exec(src))) {
    m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((tok) => {
        const name = tok.split(/\s+as\s+/).pop()!.trim();
        if (name && name !== "default") out.add(name);
      });
  }
  return out;
}

/** base 有、head 没有的导出 = 被移除的导出。 */
export function removedExports(baseSrc: string, headSrc: string): string[] {
  const b = listExports(baseSrc);
  const h = listExports(headSrc);
  return [...b].filter((n) => !h.has(n));
}

/** 取某导出符号的"声明行"文本(用于签名变化启发式比较)。 */
function exportDeclLine(src: string, name: string): string {
  for (const line of src.split(/\r?\n/)) {
    if (new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|var|class|interface|type|enum)\\s+${name.replace(/[$]/g, "\\$")}\\b`).test(line)) return line.trim();
  }
  return "";
}

/** base 与 head 都有、但声明行不同 = 签名/定义发生变化的导出。 */
export function changedExportSignatures(baseSrc: string, headSrc: string): string[] {
  const both = [...listExports(baseSrc)].filter((n) => listExports(headSrc).has(n));
  return both.filter((n) => exportDeclLine(baseSrc, n) !== exportDeclLine(headSrc, n));
}

/** 给定符号集合，返回在 src 中"引用"了它们(按标识符出现)的符号。 */
export function referencedSymbols(src: string, symbols: string[]): string[] {
  return symbols.filter((s) => new RegExp(`\\b${s.replace(/[$]/g, "\\$")}\\b`).test(src));
}

function gitShow(repoDir: string, ref: string, file: string): string {
  try {
    return execFileSync("git", ["show", `${ref}:${file}`], { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return ""; // 新增文件在 base 不存在
  }
}

export interface ContractConflict {
  file: string;
  removed: string[]; // 被删且仍被引用的导出
}

function trackedTsFiles(repoDir: string): string[] {
  return trackedFiles(repoDir, ["*.ts", "*.tsx"]);
}

/** git ls-files 指定 glob（用于按语言取消费者文件）。 */
function trackedFiles(repoDir: string, patterns: string[]): string[] {
  try {
    const args = ["ls-files", "--", ...patterns];
    return execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      .split(/\r?\n/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

// ---- Java 分析器（Phase 2：让契约检测在 Java 仓真正生效，而非静默空跑）----
// 公开 API 面 = public 类型(class/interface/enum/record/@interface) + public 方法名。
const JAVA_TYPE_RE = /\bpublic\s+(?:final\s+|abstract\s+|static\s+)*(?:class|interface|enum|record|@interface)\s+([A-Za-z_]\w*)/g;
const JAVA_METHOD_RE = /\bpublic\s+(?:static\s+|final\s+|synchronized\s+|abstract\s+|default\s+)*(?:[\w$<>\[\],.\s?]+?)\s+([A-Za-z_$]\w*)\s*\(/g;

export function listJavaExports(src: string): Set<string> {
  const out = new Set<string>();
  for (const re of [JAVA_TYPE_RE, JAVA_METHOD_RE]) {
    let m: RegExpExecArray | null;
    const r = new RegExp(re.source, "g");
    while ((m = r.exec(src))) out.add(m[1]);
  }
  return out;
}

export function removedJavaExports(baseSrc: string, headSrc: string): string[] {
  const b = listJavaExports(baseSrc);
  const h = listJavaExports(headSrc);
  return [...b].filter((n) => !h.has(n));
}

function javaDeclLine(src: string, name: string): string {
  const esc = name.replace(/[$]/g, "\\$");
  for (const line of src.split(/\r?\n/)) {
    if (new RegExp(`\\bpublic\\s+[^;{]*\\b${esc}\\b\\s*[({]`).test(line)) return line.trim();
  }
  return "";
}

export function changedJavaSignatures(baseSrc: string, headSrc: string): string[] {
  const both = [...listJavaExports(baseSrc)].filter((n) => listJavaExports(headSrc).has(n));
  return both.filter((n) => javaDeclLine(baseSrc, n) !== javaDeclLine(headSrc, n));
}

/** 按扩展名判定语言；用于 dispatch。 */
function langOf(file: string): "ts" | "java" | "none" {
  if (/\.(ts|tsx)$/.test(file)) return "ts";
  if (/\.java$/.test(file)) return "java";
  return "none";
}


/**
 * 对一次任务改动做契约检查（自包含、按需扫描，纯新增/无移除时几乎零成本）：
 * 1) 每个"修改"文件比较 base↔head 的导出，取被移除的；
 * 2) 仅当确有移除时，才扫描仓库内其它 .ts 文件，找仍引用被删符号者 → 破坏性变更。
 */
export function detectContractConflicts(
  repoDir: string,
  baseRef: string,
  filesChanged: string[]
): ContractConflict[] {
  const fs = require("fs");
  const removedByFile = new Map<string, string[]>();
  for (const file of filesChanged) {
    const baseSrc = gitShow(repoDir, baseRef, file);
    if (!baseSrc) continue; // 新增文件，无"移除"可言
    let headSrc = "";
    try {
      headSrc = fs.readFileSync(`${repoDir}/${file}`, "utf8");
    } catch {
      continue;
    }
    const removed = removedExports(baseSrc, headSrc);
    if (removed.length) removedByFile.set(file, removed);
  }
  if (!removedByFile.size) return []; // 无移除 → 不扫消费者（省成本）

  const consumers = trackedTsFiles(repoDir)
    .filter((p) => !removedByFile.has(p))
    .map((p) => {
      try {
        return { p, src: fs.readFileSync(`${repoDir}/${p}`, "utf8") as string };
      } catch {
        return { p, src: "" };
      }
    });

  const conflicts: ContractConflict[] = [];
  for (const [file, removed] of removedByFile) {
    const still = new Set<string>();
    for (const c of consumers) for (const s of referencedSymbols(c.src, removed)) still.add(s);
    if (still.size) conflicts.push({ file, removed: [...still] });
  }
  return conflicts;
}

export interface ContractImpact {
  breaking: { file: string; symbols: string[] }[]; // 删除且仍被引用 → 应 BLOCKED
  notable: { file: string; symbols: string[] }[]; // 签名变更且被引用 → PR 上提醒
}

/**
 * 契约影响分级（语言感知，Phase 2）：
 * breaking = 删了仍被引用的公开符号；notable = 改了签名且被引用的公开符号。
 * 按文件扩展名选分析器（.ts/.tsx→TS，.java→Java），其它语言跳过。
 * mode: "off" 整体跳过；"auto"/"on" 语言感知。仅在确有移除/签名变化时才扫消费者（省成本）。
 */
export function detectContractImpact(
  repoDir: string,
  baseRef: string,
  filesChanged: string[],
  mode: "auto" | "on" | "off" = "auto"
): ContractImpact {
  const impact: ContractImpact = { breaking: [], notable: [] };
  if (mode === "off") return impact;

  const fs = require("fs");
  const removedByFile = new Map<string, string[]>();
  const changedByFile = new Map<string, string[]>();
  for (const file of filesChanged) {
    const lang = langOf(file);
    if (lang === "none") continue; // 未知语言不臆断
    const baseSrc = gitShow(repoDir, baseRef, file);
    if (!baseSrc) continue; // 新增文件
    let headSrc = "";
    try {
      headSrc = fs.readFileSync(`${repoDir}/${file}`, "utf8");
    } catch {
      continue;
    }
    const removed = lang === "java" ? removedJavaExports(baseSrc, headSrc) : removedExports(baseSrc, headSrc);
    const changed = lang === "java" ? changedJavaSignatures(baseSrc, headSrc) : changedExportSignatures(baseSrc, headSrc);
    if (removed.length) removedByFile.set(file, removed);
    if (changed.length) changedByFile.set(file, changed);
  }
  if (!removedByFile.size && !changedByFile.size) return impact;

  const consumers = trackedFiles(repoDir, ["*.ts", "*.tsx", "*.java"])
    .filter((p) => !removedByFile.has(p) && !changedByFile.has(p))
    .map((p) => {
      try {
        return { p, src: fs.readFileSync(`${repoDir}/${p}`, "utf8") as string };
      } catch {
        return { p, src: "" };
      }
    });
  const referencedBy = (syms: string[]) => {
    const s = new Set<string>();
    for (const c of consumers) for (const x of referencedSymbols(c.src, syms)) s.add(x);
    return [...s];
  };
  for (const [file, removed] of removedByFile) {
    const still = referencedBy(removed);
    if (still.length) impact.breaking.push({ file, symbols: still });
  }
  for (const [file, changed] of changedByFile) {
    const still = referencedBy(changed);
    if (still.length) impact.notable.push({ file, symbols: still });
  }
  return impact;
}
