/** provider 工厂：按配置选 GitHub（默认）或 Gitee。 */
import { config } from "../config";
import { GithubProvider } from "./github";
import { GiteeProvider } from "./gitee";
import { RepoProvider } from "./provider";

export * from "./provider";

export function createRepoProvider(): RepoProvider {
  return config.provider === "gitee" ? new GiteeProvider() : new GithubProvider();
}
