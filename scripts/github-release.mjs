// 统一发行版本、产物名称及更新清单。仅 main 的正式发布步骤访问 GitHub。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const repository = "nvrenshiren/clashNet";
const releasePage = "https://github.com/" + repository + "/releases";
const cfg = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
const cargoManifest = await readFile("src-tauri/Cargo.toml", "utf8");
const cargoLock = await readFile("src-tauri/Cargo.lock", "utf8");
const version = /^version = "(\d+\.\d+\.\d+)"$/m.exec(cargoManifest)?.[1];
if (
  !version ||
  !cargoLock.includes('name = "whzhuke-clash"\nversion = "' + version + '"')
)
  throw Error("Cargo.toml 与 Cargo.lock 的正式版本必须一致");
if (
  cfg.plugins.updater.endpoints?.[0] !==
    releasePage + "/latest/download/latest.json" ||
  !cfg.plugins.updater.pubkey ||
  !cfg.plugins.updater.requireSignedVersion
)
  throw Error("更新源、公钥或签名版本校验配置有误");
const tag = "v" + version;
const prefix = "whzhuke-clash-" + tag;
const targets = {
  "windows-x64": {
    host: ["win32", "x64"],
    files: [
      {
        dir: "nsis",
        suffix: "-setup.exe",
        name: "-setup.exe",
        keys: ["windows-x86_64", "windows-x86_64-nsis"],
      },
    ],
  },
  "macos-arm64": {
    host: ["darwin", "arm64"],
    files: [
      { dir: "dmg", suffix: ".dmg", name: ".dmg" },
      {
        dir: "macos",
        suffix: ".app.tar.gz",
        name: ".app.tar.gz",
        keys: ["darwin-aarch64", "darwin-aarch64-app"],
      },
    ],
  },
  "macos-x64": {
    host: ["darwin", "x64"],
    files: [
      { dir: "dmg", suffix: ".dmg", name: ".dmg" },
      {
        dir: "macos",
        suffix: ".app.tar.gz",
        name: ".app.tar.gz",
        keys: ["darwin-x86_64", "darwin-x86_64-app"],
      },
    ],
  },
  "linux-x64": {
    host: ["linux", "x64"],
    files: [
      { dir: "deb", suffix: ".deb", name: ".deb", keys: ["linux-x86_64-deb"] },
      {
        dir: "appimage",
        suffix: ".AppImage",
        name: ".AppImage",
        keys: ["linux-x86_64", "linux-x86_64-appimage"],
      },
    ],
  },
};
const hash = async (path) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
const assetName = (target, file) => prefix + "-" + target + file.name;
const cargo = () =>
  JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--locked", "--no-deps", "--format-version", "1"],
      {
        cwd: "src-tauri",
        encoding: "utf8",
      },
    ),
  );

async function output(name, value) {
  if (!process.env.GITHUB_OUTPUT) throw Error("缺少 GITHUB_OUTPUT");
  await appendFile(process.env.GITHUB_OUTPUT, name + "=" + value + "\n");
}

function compare(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++)
    if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

async function api(path, optional = false) {
  const base = process.env.GITHUB_API_URL || "https://api.github.com";
  const response = await fetch(base + "/repos/" + repository + path, {
    headers: {
      Authorization: "Bearer " + process.env.GH_TOKEN,
      Accept: "application/vnd.github+json",
    },
    signal: AbortSignal.timeout(30000),
  });
  if (optional && response.status === 404) return null;
  if (!response.ok)
    throw Error("GitHub API 请求失败 " + response.status + " " + path);
  return response.json();
}

async function releasePlan() {
  if (
    process.env.GITHUB_REPOSITORY !== repository ||
    process.env.GITHUB_REF !== "refs/heads/main" ||
    !["push", "workflow_dispatch"].includes(process.env.GITHUB_EVENT_NAME)
  )
    return false;
  if (
    !process.env.GH_TOKEN ||
    !/^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA || "")
  )
    throw Error("缺少 GitHub 发行工作流上下文");

  let selected = null;
  for (let page = 1; ; page++) {
    const releases = await api("/releases?per_page=100&page=" + page);
    for (const item of releases) {
      if (item.tag_name === tag) selected = item;
      if (
        !item.draft &&
        !item.prerelease &&
        /^v\d+\.\d+\.\d+$/.test(item.tag_name) &&
        compare(version, item.tag_name.slice(1)) < 0
      )
        throw Error("当前版本早于已发布的 " + item.tag_name);
    }
    if (releases.length < 100) break;
  }
  if (selected && !selected.draft) {
    console.log(tag + " 已发布。本次仅构建验证，不覆盖发行。");
    return false;
  }
  if (selected && selected.target_commitish !== process.env.GITHUB_SHA)
    throw Error("同版本草稿对应其他提交，请核对草稿和版本号");
  const ref = await api("/git/ref/tags/" + tag, true);
  if (ref) {
    let object = ref.object;
    while (object.type === "tag")
      object = (await api("/git/tags/" + object.sha)).object;
    if (object.type !== "commit" || object.sha !== process.env.GITHUB_SHA)
      throw Error(tag + " 已指向其他提交");
  }
  return { draft: Boolean(selected?.draft) };
}

async function collect(target, signed) {
  const spec = targets[target];
  if (
    !spec ||
    spec.host[0] !== process.platform ||
    spec.host[1] !== process.arch
  )
    throw Error("构建机与目标架构不一致 " + target);
  const bundle = join(cargo().target_directory, "release", "bundle");
  const dir = join("release-files", target);
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length) throw Error("产物输出目录必须为空 " + dir);
  const checksums = [];
  for (const file of spec.files) {
    if (!signed && file.dir === "macos") continue;
    const folder = join(bundle, file.dir);
    const matches = (await readdir(folder, { withFileTypes: true }))
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith(file.suffix) &&
          (file.dir === "macos" || entry.name.includes("_" + version + "_")),
      )
      .map((entry) => entry.name);
    if (matches.length !== 1)
      throw Error("应有且仅有一个匹配的安装包 " + folder + " " + file.suffix);
    const original = join(folder, matches[0]);
    const name = assetName(target, file);
    const outputPath = join(dir, name);
    await copyFile(original, outputPath);
    checksums.push((await hash(outputPath)) + "  " + name);
    if (signed && file.keys) {
      // 旧版 Tauri bundler 可能不为 DEB 生成签名，新版更新插件支持 DEB 安装。
      if (file.dir === "deb") {
        const hasSignature = await stat(original + ".sig")
          .then((s) => s.isFile())
          .catch((error) => {
            if (error.code !== "ENOENT") throw error;
            return false;
          });
        if (!hasSignature)
          execFileSync(
            process.execPath,
            [
              resolve("node_modules/@tauri-apps/cli/tauri.js"),
              "signer",
              "sign",
              "--app-version",
              version,
              original,
            ],
            { stdio: "inherit" },
          );
      }
      await copyFile(original + ".sig", outputPath + ".sig");
      checksums.push((await hash(outputPath + ".sig")) + "  " + name + ".sig");
    }
  }
  await writeFile(join(dir, "SHA256SUMS.txt"), checksums.join("\n") + "\n");
  console.log("收集完成", target, signed ? "signed" : "unsigned");
}

async function verifySignature(file, signature, workingDir) {
  const decoded = Buffer.from(signature, "base64").toString("utf8");
  const comment = decoded
    .split(/\r?\n/)
    .find((line) => line.startsWith("trusted comment: "));
  if (
    !comment
      ?.slice("trusted comment: ".length)
      .split("\t")
      .includes("version:" + version)
  )
    throw Error("签名未绑定当前发行版本 " + file);
  const pub = join(workingDir, "public.key");
  const sig = join(workingDir, "artifact.minisig");
  await writeFile(pub, Buffer.from(cfg.plugins.updater.pubkey, "base64"));
  await writeFile(sig, decoded);
  execFileSync("minisign", ["-V", "-q", "-m", file, "-p", pub, "-x", sig], {
    stdio: "inherit",
  });
}

async function createManifest(input, outputDir) {
  await mkdir(outputDir, { recursive: true });
  if ((await readdir(outputDir)).length)
    throw Error("发行输出目录必须为空 " + outputDir);
  const platforms = {};
  const checksums = [];
  const work = await mkdtemp(join(tmpdir(), "clash-signature-"));
  try {
    for (const [target, spec] of Object.entries(targets)) {
      const folder = join(input, "desktop-" + target);
      const sums = (await readFile(join(folder, "SHA256SUMS.txt"), "utf8"))
        .trim()
        .split(/\r?\n/);
      for (const file of spec.files) {
        const name = assetName(target, file);
        for (const candidate of [name, ...(file.keys ? [name + ".sig"] : [])]) {
          const source = join(folder, candidate);
          const digest = (await hash(source)) + "  " + candidate;
          if (!sums.includes(digest)) throw Error("产物摘要不符 " + candidate);
          await copyFile(source, join(outputDir, candidate));
          checksums.push(digest);
        }
        if (file.keys) {
          const signature = (
            await readFile(join(outputDir, name + ".sig"), "utf8")
          ).trim();
          await verifySignature(join(outputDir, name), signature, work);
          for (const key of file.keys) {
            if (platforms[key]) throw Error("重复的更新平台 " + key);
            platforms[key] = {
              signature,
              url: releasePage + "/download/" + tag + "/" + name,
            };
          }
        }
      }
    }
    for (const source of [
      "LICENSE",
      "src-tauri/resources/Mihomo-LICENSE.txt",
      "docs/world-atlas-LICENSE.txt",
      "src/design/LICENSE.md",
      "docs/third-party.md",
      "docs/code-signing.md",
      "docs/privacy.md",
    ]) {
      const name =
        source === "src/design/LICENSE.md"
          ? "shadcn-LICENSE.md"
          : basename(source);
      const destination = join(outputDir, name);
      await copyFile(source, destination);
      checksums.push((await hash(destination)) + "  " + name);
    }
    const manifest = {
      version,
      notes:
        "逐科 Clash " +
        tag +
        " · GitHub Releases" +
        (process.env.WINDOWS_SIGNPATH === "true"
          ? " · Windows Authenticode: SignPath Foundation"
          : ""),
      pub_date: new Date().toISOString(),
      platforms,
    };
    const path = join(outputDir, "latest.json");
    await writeFile(path, JSON.stringify(manifest, null, 2) + "\n");
    checksums.push((await hash(path)) + "  latest.json");
    await writeFile(
      join(outputDir, "SHA256SUMS.txt"),
      checksums.join("\n") + "\n",
    );
    console.log("更新清单通过全部平台的摘要和版本签名校验");
  } finally {
    // 此目录仅由本函数创建，内含公开签名材料。
    await rm(work, { recursive: true, force: true });
  }
}

async function publish(input, outputDir) {
  const plan = await releasePlan();
  if (!plan) return;
  await createManifest(input, outputDir);
  const gh = (...args) =>
    execFileSync("gh", [...args, "--repo", repository], { stdio: "inherit" });
  if (!plan.draft) {
    gh(
      "release",
      "create",
      tag,
      "--target",
      process.env.GITHUB_SHA,
      "--draft",
      "--title",
      "逐科 Clash " + tag,
      "--generate-notes",
      "--notes",
      process.env.WINDOWS_SIGNPATH === "true"
        ? "Windows code signing provided by SignPath.io, certificate by SignPath Foundation. See the [Code signing policy](https://github.com/nvrenshiren/clashNet/blob/main/docs/code-signing.md)."
        : "All update packages use version-bound Tauri signatures. SignPath Foundation integration is prepared and pending approval; Windows Authenticode signing is not included in this release. See the [Code signing policy](https://github.com/nvrenshiren/clashNet/blob/main/docs/code-signing.md).",
    );
  }
  const files = (await readdir(outputDir, { withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => join(outputDir, e.name));
  gh("release", "upload", tag, ...files, "--clobber");
  const result = JSON.parse(
    execFileSync(
      "gh",
      [
        "release",
        "view",
        tag,
        "--repo",
        repository,
        "--json",
        "isDraft,assets",
      ],
      { encoding: "utf8" },
    ),
  );
  if (!result.isDraft) throw Error("预期发行版处于草稿状态");
  for (const path of files) {
    const size = (await stat(path)).size;
    if (
      !result.assets.some((a) => a.name === basename(path) && a.size === size)
    )
      throw Error("GitHub 缺少已上传产物 " + basename(path));
  }
  gh("release", "edit", tag, "--draft=false", "--latest");
}

const [command, arg1, arg2] = process.argv.slice(2);
switch (command) {
  case "version":
    console.log(version);
    break;
  case "plan":
    await output("version", version);
    {
      const publish = Boolean(await releasePlan());
      await output("publish", String(publish));
      await output(
        "windows_signpath",
        String(publish && process.env.SIGNPATH_ENABLED === "true"),
      );
    }
    break;
  case "collect":
    await collect(arg1, arg2 === "signed");
    break;
  case "manifest":
    if (!arg1 || !arg2) throw Error("缺少输入及输出目录");
    await createManifest(resolve(arg1), resolve(arg2));
    break;
  case "publish":
    if (!arg1 || !arg2) throw Error("缺少输入及输出目录");
    await publish(resolve(arg1), resolve(arg2));
    break;
  default:
    throw Error(
      "用法：github-release.mjs version|plan|collect|manifest|publish",
    );
}
