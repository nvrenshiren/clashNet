import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
const dir = new URL("../src-tauri/resources/", import.meta.url);
const { version, digests } = JSON.parse(
  await readFile(new URL("core.json", dir)),
);
const platform = process.platform === "win32" ? "windows" : process.platform;
const key =
  platform + "-" + (process.arch === "x64" ? "amd64-v1" : process.arch);
if (!digests[key]) throw Error("不支持该平台 " + key);
const ext = platform === "windows" ? "zip" : "gz";
const target = new URL("mihomo." + ext, dir);
const sha = (data) => createHash("sha256").update(data).digest("hex");
let data = await readFile(target).catch(() => Buffer.alloc(0));
if (sha(data) !== digests[key]) {
  const url = `https://github.com/MetaCubeX/mihomo/releases/download/${version}/mihomo-${key}-${version}.${ext}`;
  data = execFileSync(
    "curl",
    ["-fsSL", "--retry", "3", "--proto", "=https", url],
    { maxBuffer: 100 * 1024 ** 2 },
  );
  if (sha(data) !== digests[key]) throw Error("Mihomo 校验失败");
  await writeFile(target, data);
}
console.log("Mihomo", version, key, "SHA-256 OK");
