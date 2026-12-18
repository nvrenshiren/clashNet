import { execFileSync } from "node:child_process";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, basename } from "node:path";
const cargo = (...args) =>
  execFileSync("cargo", args, {
    cwd: new URL("../src-tauri/", import.meta.url),
    stdio: ["inherit", "pipe", "inherit"],
  });
const info = JSON.parse(
  cargo("metadata", "--locked", "--format-version", "1", "--no-deps"),
);
const { name, version } = info.packages[0];
cargo("build", "--release", "--locked");
const dir = join(info.target_directory, "release");
const ext = process.platform === "win32" ? ".exe" : "";
const out = join(dir, name + "-v" + version + ext);
const src = join(dir, name + ext);
const digest = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
await copyFile(src, out);
const hash = await digest(out);
if (hash !== (await digest(src))) throw Error("产物校验失败");
await writeFile(out + ".sha256", hash + "  " + basename(out) + "\n");
console.log(out, hash);
