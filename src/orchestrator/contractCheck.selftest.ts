/**
 * 契约冲突检测自检（纯函数，免费、确定性）。
 * 跑法：npm run selftest:contract
 */
import { execFileSync } from "child_process";
import * as os from "os";
import * as fs from "fs";
import * as path from "path";
import { listExports, removedExports, referencedSymbols, detectContractConflicts, changedExportSignatures, detectContractImpact, listJavaExports, removedJavaExports, changedJavaSignatures } from "./contractCheck";

let failed = 0;
function assert(cond: boolean, msg: string): void {
  console.log(`${cond ? "  ok  " : "  FAIL"} - ${msg}`);
  if (!cond) failed++;
}

// 1) 导出识别
const base =
  "export function foo(a: number){}\n" +
  "export const bar = 1;\n" +
  "export interface Baz { x: number }\n" +
  "export { Qux, Quux as Corge };\n" +
  "export type Alias = string;\n" +
  "function internal(){}";
const ex = listExports(base);
assert(
  ["foo", "bar", "Baz", "Qux", "Corge", "Alias"].every((n) => ex.has(n)),
  "识别 function/const/interface/export{as}/type 导出"
);
assert(!ex.has("internal"), "非导出的 internal 不计入");

// 2) 移除检测：head 删了 foo 与 Corge
const head = "export const bar = 1;\nexport interface Baz {}\nexport { Qux };\nexport type Alias = string;";
const removed = removedExports(base, head);
assert(removed.includes("foo") && removed.includes("Corge"), `removed 含 foo/Corge (实际 ${removed})`);
assert(!removed.includes("bar") && !removed.includes("Qux"), "未移除的 bar/Qux 不误报");

// 3) 引用检测
const consumer = "import { foo, bar } from './mod';\nexport function use(){ return foo(bar); }";
const refs = referencedSymbols(consumer, removed);
assert(refs.includes("foo"), "consumer 仍引用被删的 foo");
assert(!refs.includes("Corge"), "consumer 未引用 Corge");

// 4) 组合：foo 被删且被引用 => 破坏性变更
const breaking = removed.filter((s) => referencedSymbols(consumer, [s]).length > 0);
assert(breaking.length === 1 && breaking[0] === "foo", `检出破坏性变更 = [foo] (实际 ${JSON.stringify(breaking)})`);

// 5) 安全：仅新增导出、无移除 => 无冲突
assert(removedExports("export function a(){}", "export function a(){}\nexport function b(){}").length === 0, "纯新增导出不算破坏");

// 6) 集成：临时 git 仓库里真删一个被引用的导出 → detectContractConflicts 必须抓到
try {
  const dir = path.join(os.tmpdir(), "ids-cc-" + Date.now().toString(36));
  fs.mkdirSync(dir, { recursive: true });
  const g = (args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  g(["init", "-q"]);
  g(["config", "user.email", "t@t"]); g(["config", "user.name", "t"]);
  fs.writeFileSync(path.join(dir, "mod.ts"), "export function foo(){}\nexport function bar(){}\n");
  fs.writeFileSync(path.join(dir, "consumer.ts"), "import { foo } from './mod';\nfoo();\n");
  g(["add", "-A"]); g(["commit", "-q", "-m", "base"]);
  const baseRef = g(["rev-parse", "HEAD"]).trim();
  // 破坏性改动：删掉 foo，但 consumer 仍引用
  fs.writeFileSync(path.join(dir, "mod.ts"), "export function bar(){}\n");
  const conflicts = detectContractConflicts(dir, baseRef, ["mod.ts"]);
  assert(
    conflicts.length === 1 && conflicts[0].file === "mod.ts" && conflicts[0].removed.includes("foo"),
    `集成检出: mod.ts 删除 foo 且 consumer 仍引用 → conflict (实际 ${JSON.stringify(conflicts)})`
  );
  // 安全改动：删掉没人用的 bar → 不算破坏
  fs.writeFileSync(path.join(dir, "mod.ts"), "export function foo(){}\n"); // 删 bar
  const safe = detectContractConflicts(dir, baseRef, ["mod.ts"]);
  assert(safe.length === 0, `删除未被引用的 bar 不误报 (实际 ${JSON.stringify(safe)})`);
} catch (e) {
  assert(false, `集成测试异常: ${String((e as any)?.message || e).slice(0, 120)}`);
}

// 7) 签名变更检测（纯函数）
assert(
  changedExportSignatures("export function foo(a: number){}", "export function foo(a: number, b: string){}").includes("foo"),
  "foo 参数增加 → 检出签名变更"
);
assert(changedExportSignatures("export function foo(a: number){}", "export function foo(a: number){}").length === 0, "签名未变 → 不误报");

// 8) detectContractImpact 集成：改签名且被引用 → notable（非 breaking）
try {
  const dir2 = path.join(os.tmpdir(), "ids-ci-" + Date.now().toString(36));
  fs.mkdirSync(dir2, { recursive: true });
  const g2 = (args: string[]) => execFileSync("git", args, { cwd: dir2, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  g2(["init", "-q"]); g2(["config", "user.email", "t@t"]); g2(["config", "user.name", "t"]);
  fs.writeFileSync(path.join(dir2, "mod.ts"), "export function foo(a: number){ return a; }\n");
  fs.writeFileSync(path.join(dir2, "consumer.ts"), "import { foo } from './mod';\nfoo(1);\n");
  g2(["add", "-A"]); g2(["commit", "-q", "-m", "base"]);
  const base2 = g2(["rev-parse", "HEAD"]).trim();
  fs.writeFileSync(path.join(dir2, "mod.ts"), "export function foo(a: number, b: number){ return a + b; }\n"); // 改签名，未删
  const imp = detectContractImpact(dir2, base2, ["mod.ts"]);
  assert(imp.breaking.length === 0, "未删导出 → breaking 为空");
  assert(imp.notable.length === 1 && imp.notable[0].symbols.includes("foo"), `改签名且被引用 → notable=[foo] (实际 ${JSON.stringify(imp.notable)})`);
} catch (e) {
  assert(false, `impact 集成异常: ${String((e as any)?.message || e).slice(0, 120)}`);
}

// 9) Java 纯函数：public 类型/方法识别 + 移除 + 签名变更
const jbase = "public class Foo {\n  public void bar(){}\n  private void hidden(){}\n}\n";
const jex = listJavaExports(jbase);
assert(jex.has("Foo") && jex.has("bar"), "Java 识别 public class Foo + public method bar");
assert(!jex.has("hidden"), "Java private 方法不计入");
assert(removedJavaExports(jbase, "public class Foo {\n}\n").includes("bar"), "删除 public bar → removedJava 含 bar");
assert(
  changedJavaSignatures(jbase, "public class Foo {\n  public void bar(int x){}\n}\n").includes("bar"),
  "bar 参数增加 → changedJavaSignatures 含 bar"
);

// 10) Java 语言感知集成：删仍被引用的 public 类 → breaking；mode=off → 空
try {
  const dirJ = path.join(os.tmpdir(), "ids-java-" + Date.now().toString(36));
  fs.mkdirSync(dirJ, { recursive: true });
  const gJ = (args: string[]) => execFileSync("git", args, { cwd: dirJ, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  gJ(["init", "-q"]); gJ(["config", "user.email", "t@t"]); gJ(["config", "user.name", "t"]);
  fs.writeFileSync(path.join(dirJ, "Foo.java"), "public class Foo {\n  public void bar(){}\n}\n");
  fs.writeFileSync(path.join(dirJ, "Consumer.java"), "class Consumer {\n  void c(){ new Foo().bar(); }\n}\n");
  gJ(["add", "-A"]); gJ(["commit", "-q", "-m", "base"]);
  const baseJ = gJ(["rev-parse", "HEAD"]).trim();
  fs.writeFileSync(path.join(dirJ, "Foo.java"), "public class Baz {\n}\n"); // 删了 Foo/bar，Consumer 仍引用
  const impJ = detectContractImpact(dirJ, baseJ, ["Foo.java"]);
  assert(impJ.breaking.length === 1 && impJ.breaking[0].symbols.includes("Foo"), `Java 删被引用类 → breaking 含 Foo (实际 ${JSON.stringify(impJ.breaking)})`);
  const off = detectContractImpact(dirJ, baseJ, ["Foo.java"], "off");
  assert(off.breaking.length === 0 && off.notable.length === 0, "mode=off → 不检测");
} catch (e) {
  assert(false, `Java 集成异常: ${String((e as any)?.message || e).slice(0, 120)}`);
}

// 11) Java 签名变更且被引用 → notable（非 breaking）
try {
  const dirS = path.join(os.tmpdir(), "ids-javasi-" + Date.now().toString(36));
  fs.mkdirSync(dirS, { recursive: true });
  const gS = (args: string[]) => execFileSync("git", args, { cwd: dirS, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  gS(["init", "-q"]); gS(["config", "user.email", "t@t"]); gS(["config", "user.name", "t"]);
  fs.writeFileSync(path.join(dirS, "Foo.java"), "public class Foo {\n  public int calc(int a){ return a; }\n}\n");
  fs.writeFileSync(path.join(dirS, "Consumer.java"), "class Consumer {\n  void c(){ new Foo().calc(1); }\n}\n");
  gS(["add", "-A"]); gS(["commit", "-q", "-m", "base"]);
  const baseS = gS(["rev-parse", "HEAD"]).trim();
  fs.writeFileSync(path.join(dirS, "Foo.java"), "public class Foo {\n  public int calc(int a, int b){ return a + b; }\n}\n");
  const impS = detectContractImpact(dirS, baseS, ["Foo.java"]);
  assert(impS.breaking.length === 0, "Java 未删公开符号 → breaking 空");
  assert(impS.notable.length === 1 && impS.notable[0].symbols.includes("calc"), `Java 改签名且被引用 → notable=[calc] (实际 ${JSON.stringify(impS.notable)})`);
} catch (e) {
  assert(false, `Java 签名集成异常: ${String((e as any)?.message || e).slice(0, 120)}`);
}

console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
