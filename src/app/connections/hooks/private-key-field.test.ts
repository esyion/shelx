/**
 * 私钥候选过滤与路径拼接回归测试(AGENTS.md §9)。
 * 覆盖 ~/.ssh 下非私钥文件(脚本、配置、known_hosts、公钥、备份、隐藏文件)误入候选列表,
 * 以及 Windows 路径分隔符混用问题。
 */
import { describe, expect, it } from "vitest";
import { isPrivateKeyCandidate, joinKeyPath } from "./private-key-field";

describe("isPrivateKeyCandidate", () => {
  it("过滤非私钥文件", () => {
    const excluded = [
      "askpass_songena.sh",
      "config",
      "config.bak",
      "known_hosts",
      "known_hosts.old",
      "authorized_keys",
      "authorized_keys2",
      "id_ed25519.pub",
      "id_rsa-cert.pub",
      "helper.ps1",
      "notes.txt",
      ".DS_Store",
      "README.md",
      "env.bak",
    ];
    for (const name of excluded) {
      expect(isPrivateKeyCandidate(name), name).toBe(false);
    }
  });

  it("保留常见与自定义命名的私钥文件", () => {
    const included = [
      "github_ed25519",
      "id_ed25519",
      "id_ed25519_ls_154",
      "id_rsa_jzkplwyi_119_28_32_129",
      "id_rsa_ls_156",
      "prod_server.pem",
      "bastion.key",
    ];
    for (const name of included) {
      expect(isPrivateKeyCandidate(name), name).toBe(true);
    }
  });
});

describe("joinKeyPath", () => {
  it("Windows 目录沿用反斜杠，不产生混合分隔符", () => {
    const sshDir = joinKeyPath("C:\\Users\\49615", ".ssh");
    expect(sshDir).toBe("C:\\Users\\49615\\.ssh");
    expect(joinKeyPath(sshDir, "id_ed25519")).toBe(
      "C:\\Users\\49615\\.ssh\\id_ed25519",
    );
  });

  it("Unix 目录沿用正斜杠并去除多余尾斜杠", () => {
    const sshDir = joinKeyPath("/Users/alice/", ".ssh");
    expect(sshDir).toBe("/Users/alice/.ssh");
    expect(joinKeyPath(sshDir, "id_ed25519")).toBe(
      "/Users/alice/.ssh/id_ed25519",
    );
  });
});
