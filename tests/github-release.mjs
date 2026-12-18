import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const version = execFileSync(
  process.execPath,
  ["scripts/github-release.mjs", "version"],
  { encoding: "utf8" },
).trim();
const commit = "a".repeat(40);
const tag = "v" + version;

async function checkPlan({
  ref = "refs/heads/main",
  event = "push",
  releases = [],
  tagRef = null,
  signpath = false,
  expected,
  error,
}) {
  let requests = 0;
  const api = createServer((req, res) => {
    requests++;
    res.setHeader("Content-Type", "application/json");
    if (req.url.startsWith("/repos/nvrenshiren/clashNet/releases?")) {
      res.end(JSON.stringify(releases));
    } else if (
      req.url === "/repos/nvrenshiren/clashNet/git/ref/tags/" + tag &&
      tagRef
    ) {
      res.end(JSON.stringify({ object: tagRef }));
    } else {
      res.writeHead(404);
      res.end("{}");
    }
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const root = await mkdtemp(join(tmpdir(), "clash-release-plan-"));
  const output = join(root, "output");
  try {
    const child = spawn(
      process.execPath,
      ["scripts/github-release.mjs", "plan"],
      {
        env: {
          ...process.env,
          GITHUB_REPOSITORY: "nvrenshiren/clashNet",
          GITHUB_REF: ref,
          GITHUB_EVENT_NAME: event,
          GITHUB_SHA: commit,
          GITHUB_OUTPUT: output,
          GITHUB_API_URL: "http://127.0.0.1:" + api.address().port,
          GH_TOKEN: "test-token",
          SIGNPATH_ENABLED: String(signpath),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (data) => {
      stderr += data;
    });
    child.stdout.resume();
    const [code] = await once(child, "close");
    if (error) {
      assert.notEqual(code, 0);
      assert.match(stderr, error);
    } else {
      assert.equal(code, 0, stderr);
      const planned = await readFile(output, "utf8");
      assert.match(planned, new RegExp("publish=" + expected + "\\n"));
      assert.match(
        planned,
        new RegExp("windows_signpath=" + Boolean(expected && signpath) + "\\n"),
      );
    }
    if (ref !== "refs/heads/main" || event === "pull_request")
      assert.equal(requests, 0, "开发分支和 PR 不应请求发行接口");
  } finally {
    api.closeAllConnections();
    await new Promise((resolve) => api.close(resolve));
    // 仅删除本测试创建的临时输出目录。
    await rm(root, { recursive: true, force: true });
  }
}

test("开发分支与 PR 仅构建验证", async () => {
  await checkPlan({
    ref: "refs/heads/develop",
    signpath: true,
    expected: false,
  });
  await checkPlan({ event: "pull_request", expected: false });
});
test("main 新版本自动发行，已发布版本不重复发行", async () => {
  await checkPlan({ expected: true });
  await checkPlan({ signpath: true, expected: true });
  await checkPlan({
    releases: [{ tag_name: tag, draft: false, prerelease: false }],
    expected: false,
  });
});
test("同提交草稿可重试，旧版本和冲突标签被拒绝", async () => {
  await checkPlan({
    releases: [{ tag_name: tag, draft: true, target_commitish: commit }],
    expected: true,
  });
  await checkPlan({
    releases: [
      { tag_name: tag, draft: true, target_commitish: "b".repeat(40) },
    ],
    error: /草稿对应其他提交/,
  });
  const higher = version.split(".").map(Number);
  higher[2]++;
  await checkPlan({
    releases: [
      { tag_name: "v" + higher.join("."), draft: false, prerelease: false },
    ],
    error: /早于已发布/,
  });
  await checkPlan({
    tagRef: { type: "commit", sha: "b".repeat(40) },
    error: /已指向其他提交/,
  });
});
