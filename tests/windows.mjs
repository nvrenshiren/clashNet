import { chromium, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request as send } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtempSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const host = "127.0.0.1";
const [exeArg, ...options] = process.argv.slice(2);
if (
  process.platform !== "win32" ||
  !exeArg ||
  options.some((option) => !["--full-minute", "--reopen"].includes(option))
) {
  throw Error(
    "用法（Windows）：node tests/windows.mjs <exe> [--full-minute] [--reopen]",
  );
}
const exe = resolve(exeArg);
assert.ok(
  statSync(exe).isFile() && exe.toLowerCase().endsWith(".exe"),
  "需要发行版 exe",
);
const running = execFileSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "(Get-Process -Name 'whzhuke-clash*' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id) -join ','",
  ],
  { encoding: "utf8", windowsHide: true },
).trim();
assert.equal(running, "", "请先从托盘退出已运行的逐科 Clash");
async function checkMixedPort() {
  const probe = createServer();
  probe.listen(17890, host);
  await once(probe, "listening");
  await new Promise((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
}
await checkMixedPort();
const root = mkdtempSync(join(tmpdir(), "whzhuke-webview-"));
let probes = 0,
  ruleDownloads = 0;
const server = createServer((req, res) => {
  if (req.url === "/delay") {
    probes++;
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.url === "/domains.yaml") {
    ruleDownloads++;
    res.setHeader("Content-Type", "text/yaml");
    res.end("payload:\n  - '+.example.org'\n");
    return;
  }
  if (req.url === "/subscription") {
    res.setHeader(
      "subscription-userinfo",
      "upload=1; download=512; total=1024",
    );
    res.end(
      "proxy-groups: [{name: Sample, type: select, proxies: [DIRECT, REJECT]}]\nrules: ['MATCH,Sample']\n",
    );
    return;
  }
  req.on("end", () => res.end(Buffer.alloc(256 * 1024)));
  req.resume();
});
server.listen(0, host);
await once(server, "listening");
const debug = createServer();
debug.listen(0, host);
await once(debug, "listening");
const port = debug.address().port;
await new Promise((resolve, reject) =>
  debug.close((error) => (error ? reject(error) : resolve())),
);
const child = spawn(exe, ["--smoke-test"], {
  windowsHide: true,
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: root,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=" +
      port +
      " --remote-debugging-address=127.0.0.1",
  },
});
child.stderr.on("data", (chunk) => process.stderr.write(chunk));
const exited = once(child, "exit");
let browser,
  page,
  failed = false;
async function attach() {
  const endpoint = "http://" + host + ":" + port;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode != null) throw Error("窗口提前退出 " + child.exitCode);
    // WebView2 重建时调试端口可能先恢复，等新页面注册后再连接。
    const targets = await fetch(endpoint + "/json/list", {
      signal: AbortSignal.timeout(1000),
    })
      .then((r) => r.json())
      .catch(() => []);
    if (
      Array.isArray(targets) &&
      targets.some(
        (t) => t.type === "page" && t.url?.includes("tauri.localhost"),
      )
    )
      break;
    await delay(150);
  }
  browser = await chromium.connectOverCDP(endpoint, {
    timeout: 5000,
    noDefaults: true,
  });
  assert.equal(child.exitCode, null, "测试实例未运行");
  page = browser
    .contexts()
    .flatMap((ctx) => ctx.pages())
    .find((p) => p.url().includes("tauri.localhost"));
  assert.ok(page, "未找到测试实例 WebView");
  page.setDefaultTimeout(12000);
  await page.getByText("内核运行中").waitFor();
}
async function reopen() {
  const second = spawn(exe, ["--smoke-test"], {
    windowsHide: true,
  });
  const code = await Promise.race([
    once(second, "exit").then(([code]) => code),
    delay(5000).then(() => null),
  ]);
  if (code === null) second.kill();
  assert.equal(code, 0, "第二实例未正常转交");
  assert.equal(child.exitCode, null, "原进程没有常驻");
}
try {
  await attach();
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: "切换深色", exact: true }).waitFor();
  await page.locator("nav").getByRole("button", { name: "网络概览" }).click();
  await delay(1200);
  console.log((await page.locator("body").innerText()).slice(0, 430));
  assert.equal(
    await page
      .getByRole("switch", { name: "系统代理" })
      .getAttribute("aria-checked"),
    "false",
  );
  assert.equal(await page.getByText("演示数据").count(), 0);
  const shot = (name) =>
    page.screenshot({
      path: "test-results/windows-" + name + ".png",
      animations: "disabled",
    });
  const contextMenuCancelled = () =>
    page.getByRole("heading", { level: 1 }).evaluate((element) => {
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
      });
      return !element.dispatchEvent(event) && event.defaultPrevented;
    });
  assert.equal(
    await contextMenuCancelled(),
    true,
    "WebView 默认右键菜单仍然启用",
  );
  await shot("default");
  const fullMinute = process.argv.includes("--full-minute");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  if (fullMinute) {
    await btn("代理节点").click();
    await btn("偏好").click();
    await page
      .getByLabel("测速地址")
      .fill("http://" + host + ":" + server.address().port + "/delay");
    await page.getByLabel("自动测试间隔（秒）").fill("30");
    await btn("开启后台测速").click();
    await btn("停止后台测速").waitFor();
    await page.keyboard.press("Escape");
    await btn("网络概览").click();
  }
  const closeButton = page.getByRole("button", {
    name: "关闭窗口",
    exact: true,
  });
  await closeButton.click();
  await delay(600);
  assert.equal(child.exitCode, null, "默认关闭主窗口应保留后台进程");
  await page.getByText("内核运行中").waitFor();
  const probesWhenHidden = probes;
  console.log("Close to tray OK");
  const request = (upload = 0) =>
    new Promise((resolve, reject) => {
      const req = send(
        {
          method: upload ? "POST" : "GET",
          hostname: host,
          port: 17890,
          path: "http://" + host + ":" + server.address().port + "/test",
          headers: { Host: host + ":" + server.address().port },
        },
        (res) => {
          let bytes = 0;
          res.on("data", (data) => (bytes += data.length));
          res.on("end", () =>
            res.statusCode === 200 && bytes === 256 * 1024
              ? resolve()
              : reject(Error("代理传输失败 " + res.statusCode)),
          );
        },
      );
      req.on("error", reject);
      req.setTimeout(3000, () => req.destroy(Error("超时")));
      req.end(upload ? Buffer.alloc(upload) : undefined);
    });
  const traffic = fullMinute
    ? Array.from(
        { length: 64 },
        (_, i) =>
          [2, 3, 5, 6, 4, 2, 3, 5, 9, 7, 4, 2, 1, 3, 6, 4, 3, 2, 4][i % 19],
      )
    : [1, 4, 3, 2, 5, 3, 4, 2, 1];
  const clearFocus = () =>
    page.getByRole("heading", { name: "实时流量" }).click();
  await clearFocus();
  let uploaded = 0,
    downloaded = 0;
  for (const [i, count] of traffic.entries()) {
    const bytes = fullMinute ? [16, 24, 128, 56, 32, 48, 72][i % 7] * 1024 : 0;
    await Promise.all(Array.from({ length: count }, () => request(bytes)));
    uploaded += count * bytes;
    downloaded += count * 256 * 1024;
    await delay(950);
  }
  console.log("Transferred bytes", { downloaded, uploaded });
  await shot("traffic");
  const memory = await page
    .locator(".switchrow")
    .filter({ hasText: "内存占用" })
    .innerText();
  assert.match(memory, /[1-9]\d*(\.\d+)?\s*(KB|MB|GB)/);
  console.log("Mixed port OK", await page.locator(".totals").innerText());
  await page.waitForFunction((expected) => {
    const totalText = document.querySelector(".totals")?.textContent ?? "";
    const total = totalText.match(/累计下载\s*([\d.]+)\s*(KB|MB|GB)/);
    const multiplier = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
    return (
      total &&
      Number(total[1]) * multiplier[total[2]] >= expected - 0.05 * 1024 ** 2
    );
  }, downloaded);
  if (fullMinute) {
    console.log("Background delay probes", probes);
    assert.ok(probes > probesWhenHidden, "离开页面并关闭窗口后未收到测速请求");
  }
  await btn("切换深色").click();
  await clearFocus();
  await delay(250);
  await shot("dark");
  await btn("切换浅色").click();
  await btn("代理节点").click();
  await page.getByText("DIRECT", { exact: true }).first().waitFor();
  await btn("分流规则").click();
  await page.getByText("本地出口", { exact: true }).first().waitFor();
  await btn("网络概览").click();
  await btn("停止内核").click();
  await page.getByText("内核已停止", { exact: true }).first().waitFor();
  await btn("启动内核").click();
  await page.getByText("内核运行中").waitFor();
  await btn("分流规则").click();
  await btn("快捷规则").click();
  await page.getByLabel("匹配内容").fill("work.example");
  await btn("添加规则").click();
  await page.getByText("work.example", { exact: true }).waitFor();
  await btn("应用设置").click();
  await btn("网络与控制端").click();
  await page.getByRole("tab", { name: "内核", exact: true }).click();
  await page.getByRole("combobox", { name: "日志级别" }).click();
  await page.getByRole("option", { name: "warning" }).click();
  await btn("保存并校验").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await btn("备份与恢复").click();
  await btn("立即备份").click();
  await page
    .getByRole("dialog")
    .getByText(/^whzhuke-.*json$/)
    .waitFor();
  await page.keyboard.press("Escape");
  await btn("网络测试").click();
  await btn("添加网站").click();
  await page.getByLabel("网站名称").fill("本地回环");
  await page
    .getByLabel("网址")
    .fill("http://127.0.0.1:" + server.address().port + "/probe");
  await btn("保存网站").click();
  const local = page.locator(".item").filter({ hasText: "本地回环" });
  await local.getByRole("button", { name: "测试", exact: true }).click();
  await local.getByText(/HTTP 200/).waitFor();
  await btn("订阅配置").click();
  await btn("编辑配置").click();
  await page.getByRole("tab", { name: "脚本" }).click();
  await page
    .locator("textarea")
    .fill("function main(c){console.log('probe-ok');return c}");
  await btn("校验与预览").click();
  await page.getByText("probe-ok", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await btn("导入配置").click();
  const uri = "http://127.0.0.1:" + server.address().port + "/subscription";
  await page
    .getByLabel("订阅地址")
    .fill(
      "clash://install-config?url=" + encodeURIComponent(uri) + "&name=Sample",
    );
  assert.equal(await page.getByLabel("配置名称").inputValue(), "Sample");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "导入配置" })
    .click();
  const record = page.locator(".profile").filter({ hasText: "Sample" });
  await record.getByText(/1.00 KB/).waitFor();
  await record.getByRole("button", { name: "使用配置" }).click();
  await record.getByText("使用中").waitFor();
  await record.getByRole("button", { name: "通过内核更新" }).click();
  await page.getByText("已通过内核更新").first().waitFor();
  await btn("运行日志").click();
  await btn("应用").click();
  await page
    .locator(".logs")
    .getByText(/刷新订阅/)
    .first()
    .waitFor();
  await btn("应用设置").click();
  await btn("停止内核").click();
  await btn("启动内核").waitFor();
  await btn("备份与恢复").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "恢复", exact: true })
    .click();
  await page
    .getByRole("alertdialog", { name: "恢复备份" })
    .getByRole("button", { name: "恢复", exact: true })
    .click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await btn("启动内核").click();
  await page.getByRole("button", { name: "停止内核" }).waitFor();
  await btn("订阅配置").click();
  assert.equal(await record.count(), 0);
  await btn("分流规则").click();
  await page.getByText("work.example", { exact: true }).waitFor();
  await btn("导入规则").click();
  await page
    .getByLabel("规则内容")
    .fill("host-suffix,example.net,direct\n192.0.2.1");
  await btn("预览转换").click();
  await page
    .locator(".rule-sample")
    .filter({ hasText: "DOMAIN-SUFFIX,example.net,DIRECT" })
    .waitFor();
  await btn("应用规则").click();
  await btn("确认应用").click();
  await page.getByText("example.net", { exact: true }).waitFor();
  await btn("导入规则").click();
  await page.getByRole("tab", { name: "远程规则集" }).click();
  await page.getByLabel("集合名称").fill("remote-sample");
  await page
    .getByLabel("集合地址")
    .fill("http://127.0.0.1:" + server.address().port + "/domains.yaml");
  await btn("应用规则").click();
  await btn("确认应用").click();
  await page.getByText("remote-sample", { exact: true }).first().waitFor();
  assert.ok(ruleDownloads > 0, "未请求测试规则集");
  console.log("Rule import and remote provider OK");
  await btn("订阅配置").click();
  await btn("导入配置").click();
  await page.getByRole("tab", { name: /粘贴 YAML/ }).click();
  await page.getByLabel("配置名称").fill("Local links");
  await page
    .getByLabel("配置内容")
    .fill(Buffer.from("socks5://192.0.2.1:1080#sample").toString("base64"));
  await page.locator(".format-scan").filter({ hasText: "Base64" }).waitFor();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "导入配置" })
    .click();
  await page.locator(".profile").filter({ hasText: "Local links" }).waitFor();
  await btn("应用设置").click();
  await btn("启动与快捷键").click();
  const resident = page.getByRole("switch", { name: "关闭窗口后后台常驻" });
  assert.equal(await resident.getAttribute("aria-checked"), "true");
  await btn("保存偏好").click();
  await btn("客户端更新").click();
  await page.getByText("GitHub Releases · nvrenshiren/clashNet").waitFor();
  await expect(btn("检查客户端更新")).toBeEnabled();
  await btn("关闭").click();
  await btn("自定义布局").click();
  await page.getByRole("checkbox", { name: "概览显示系统信息" }).click();
  await btn("完成").click();
  await btn("网络概览").click();
  await page.getByRole("heading", { name: /系统信息/ }).waitFor();
  await page.getByRole("progressbar", { name: "物理内存使用率" }).waitFor();
  console.log("Desktop OK");
  if (process.argv.includes("--reopen")) {
    await reopen();
    await page.waitForFunction(() => document.visibilityState === "visible");
    await btn("应用设置").click();
    await btn("进入轻量模式")
      .click()
      .catch(() => {});
    await page.waitForEvent("close", { timeout: 4000 }).catch(() => {});
    assert.ok(page.isClosed(), "轻量模式未释放 WebView");
    await request();
    console.log("WebView destroyed, mixed port OK");
    await reopen();
    console.log("Reopened, attaching");
    await attach();
    await page.waitForFunction(() => document.visibilityState === "visible");
    await page.getByRole("heading", { name: /系统信息/ }).waitFor();
    assert.equal(
      await contextMenuCancelled(),
      true,
      "轻量模式重建后右键菜单仍应禁止",
    );
    await request();
    console.log("Single instance, lightweight mode and restore OK");
    await btn("应用设置").click();
    await btn("启动与快捷键").click();
    await page.getByRole("switch", { name: "关闭窗口后后台常驻" }).click();
    await btn("保存偏好").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await btn("关闭窗口")
      .click()
      .catch(() => {});
    await Promise.race([exited, delay(4000)]);
    assert.equal(child.exitCode, 0, "关闭常驻后未随窗口退出");
    console.log("Resident disabled, closing exits OK");
  }
} catch (e) {
  failed = true;
  console.error(e);
  if (page && !page.isClosed()) {
    console.log(
      await page
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
    await page
      .screenshot({ path: "test-results/windows-failure.png" })
      .catch(() => {});
  }
  throw e;
} finally {
  server.close();
  if (page && !page.isClosed()) {
    await page.keyboard.press("Escape").catch(() => {});
    await page
      .getByRole("button", { name: "运行选项" })
      .click({ timeout: 3000 })
      .catch(() => {});
    await page
      .getByRole("menuitem", { name: "退出并恢复代理" })
      .click({ timeout: 3000 })
      .catch(() => {});
  }
  if (browser) await browser.close().catch(() => {});
  await Promise.race([exited, delay(3000)]);
  const orderly = child.exitCode !== null;
  if (!orderly) {
    child.kill();
    await Promise.race([exited, delay(3000)]);
  }
  // 仅删除本脚本 mkdtemp 创建的 WebView2 测试目录。
  if (child.exitCode !== null)
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 150,
    }).catch((error) => console.warn("测试目录清理失败", error.message));
  if (!failed) {
    assert.ok(orderly && child.exitCode === 0, "窗口未正常退出");
    await checkMixedPort();
    console.log("Exit released mixed port");
  }
}
