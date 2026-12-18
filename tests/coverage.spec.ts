import { test, expect, type Page } from "@playwright/test";
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const tab = (p: Page, name: string) =>
  p.getByRole("tab", { name, exact: true });
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("内核运行中")).toBeVisible();
});
test("后台测速需要主动开启，可跨页面查看与停止", async ({ page }) => {
  await btn(page, "代理节点").click();
  await btn(page, "偏好").click();
  await expect(btn(page, "开启后台测速")).toBeDisabled();
  await page.getByLabel("自动测试间隔（秒）").fill("30");
  await btn(page, "开启后台测速").click();
  await expect(btn(page, "停止后台测速")).toBeEnabled();
  await page.keyboard.press("Escape");
  await btn(page, "网络概览").click();
  await btn(page, "代理节点").click();
  await btn(page, "偏好").click();
  await expect(page.getByText(/每 30 秒/)).toBeVisible();
  await btn(page, "停止后台测速").click();
  await expect(btn(page, "开启后台测速")).toBeEnabled();
});
test("启动脚本由用户选择，确认后才启用且可单独停用", async ({ page }) => {
  await btn(page, "应用设置").click();
  await btn(page, "启动与快捷键").click();
  await btn(page, "选择脚本").click();
  await btn(page, "启用脚本").click();
  await btn(page, "取消").click();
  await expect(btn(page, "停用脚本")).toHaveCount(0);
  await btn(page, "启用脚本").click();
  await btn(page, "确认启用").click();
  await btn(page, "停用脚本").click();
  await expect(btn(page, "停用脚本")).toHaveCount(0);
});
test("常驻默认值、托盘动作与八组快捷键", async ({ page }) => {
  await btn(page, "应用设置").click();
  await btn(page, "启动与快捷键").click();
  const stay = page.getByRole("switch", { name: "关闭窗口后后台常驻" });
  await expect(stay).toBeChecked();
  await stay.click();
  await page.getByRole("combobox", { name: "托盘左键" }).click();
  await page.getByRole("option", { name: "显示或隐藏" }).click();
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveCount(8);
  await btn(page, "保存偏好").click();
  await btn(page, "启动与快捷键").click();
  await expect(stay).not.toBeChecked();
  await expect(page.getByRole("combobox", { name: "托盘左键" })).toHaveText(
    "显示或隐藏",
  );
});
test("系统信息和订阅卡片排序在页面重新加载后保留", async ({ page }, info) => {
  await btn(page, "应用设置").click();
  await btn(page, "自定义布局").click();
  await page.getByRole("checkbox", { name: "概览显示订阅详情" }).click();
  await page.getByRole("checkbox", { name: "概览显示系统信息" }).click();
  await btn(page, "上移系统信息").click();
  await btn(page, "上移系统信息").click();
  await btn(page, "完成").click();
  await page.reload();
  await expect(page.getByRole("heading", { name: /系统信息/ })).toBeVisible();
  await expect(
    page.getByRole("progressbar", { name: "当前订阅用量" }),
  ).toHaveAttribute("aria-valuenow", "37");
  const y = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((e) => e.getBoundingClientRect().top);
  expect(await y(".machine")).toBeLessThan(await y(".route"));
  await page.screenshot({
    path: info.outputPath("home.png"),
    animations: "disabled",
  });
});
test("字段修改保留 DNS 自定义项、TUN 校验和隧道增删", async ({
  page,
}, info) => {
  await btn(page, "应用设置").click();
  await btn(page, "网络与控制端").click();
  await tab(page, "DNS").click();
  await page
    .getByLabel("YAML 配置")
    .fill("custom: keep\n# local\nenable: true\n");
  await btn(page, "按字段编辑").click();
  await page.getByLabel("主 DNS", { exact: true }).fill("1.1.1.1\n8.8.8.8");
  await page.getByLabel("Hosts 映射").fill("lan.test = 127.0.0.1");
  await page.getByLabel("回退网段").fill("10.0.0.0/8");
  await btn(page, "应用到 YAML").click();
  await expect(page.getByLabel("YAML 配置")).toHaveValue(
    /custom: keep[\s\S]*nameserver[\s\S]*ipcidr[\s\S]*lan.test/,
  );
  await tab(page, "TUN").click();
  await btn(page, "按字段编辑").click();
  await page.getByLabel("MTU").fill("100");
  await btn(page, "应用到 YAML").click();
  await expect(page.getByText(/MTU 范围/)).toBeVisible();
  await page.getByLabel("MTU").fill("1460");
  await page.getByLabel("排除网段").fill("192.168.0.0/16");
  await page.screenshot({
    path: info.outputPath("tun.png"),
    animations: "disabled",
  });
  await btn(page, "应用到 YAML").click();
  await expect(page.getByLabel("YAML 配置")).toHaveValue(/mtu: 1460/);
  await tab(page, "隧道").click();
  await btn(page, "按字段编辑").click();
  await btn(page, "添加隧道").click();
  await page.getByLabel("监听地址").fill("127.0.0.1:5001");
  await page.getByLabel("转发目标").fill("example.org:443");
  await btn(page, "应用到 YAML").click();
  await expect(page.getByLabel("YAML 配置")).toHaveValue(/example.org:443/);
  await btn(page, "按字段编辑").click();
  await btn(page, "删除隧道 1").click();
  await btn(page, "应用到 YAML").click();
  await expect(page.getByLabel("YAML 配置")).toHaveValue("");
  await btn(page, "保存并校验").click();
  await btn(page, "网络与控制端").click();
  await tab(page, "TUN").click();
  await expect(page.getByLabel("YAML 配置")).toHaveValue(/192.168.0.0/);
});
test("13 项服务按检测对象分别保存", async ({ page }) => {
  await btn(page, "网络测试").click();
  await btn(page, "媒体与服务").click();
  await expect(page.locator(".site")).toHaveCount(13);
  await btn(page, "测试全部").click();
  await expect(page.getByText("样本接口可用")).toHaveCount(2);
  await expect(page.getByText("已测 13 / 13")).toBeVisible();
  await page.reload();
  await btn(page, "网络测试").click();
  await btn(page, "媒体与服务").click();
  await expect(page.getByText("已测 13 / 13")).toBeVisible();
  await expect(page.getByText("样本接口可用")).toHaveCount(2);
});
test("演示环境的 Windows 应用豁免确认及 GitHub 更新入口", async ({ page }) => {
  await btn(page, "应用设置").click();
  await btn(page, "回环豁免").click();
  await btn(page, "添加").click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await btn(page, "取消").click();
  await expect(page.getByText("已豁免", { exact: true })).toHaveCount(0);
  await btn(page, "添加").click();
  await btn(page, "确认更改").click();
  await expect(page.getByText("已豁免")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await btn(page, "关闭").click();
  await btn(page, "客户端更新").click();
  await expect(
    page.getByText("GitHub Releases · nvrenshiren/clashNet"),
  ).toBeVisible();
  await expect(btn(page, "检查客户端更新")).toBeDisabled();
  await expect(btn(page, "查看发行版本")).toBeDisabled();
});
test("列表助手生成结构化节点，远程自动备份可撤销", async ({ page }) => {
  await btn(page, "订阅配置").click();
  await btn(page, "编辑配置").first().click();
  await tab(page, "规则与节点").click();
  await page.getByRole("combobox", { name: "编辑对象" }).click();
  await page.getByRole("option", { name: "代理节点" }).click();
  await btn(page, "按字段创建节点").click();
  await page.getByLabel("节点名称").fill("Local HTTP");
  await page.getByLabel("服务器", { exact: true }).fill("127.0.0.1");
  await page.getByLabel("节点端口").fill("8080");
  await btn(page, "填入下方 YAML").click();
  await btn(page, "加入覆写草稿").click();
  await expect(page.locator("textarea")).toHaveValue(/Local HTTP/);
  await btn(page, "取消").click();
  await btn(page, "应用设置").click();
  await btn(page, "备份与恢复").click();
  await tab(page, "WebDAV").click();
  await page.getByLabel("WebDAV 文件夹").fill("https://example.org/dav/");
  await btn(page, "启用远程定时备份").click();
  await btn(page, "确认上传计划").click();
  await expect(btn(page, "停止远程定时备份")).toBeVisible();
  await btn(page, "停止远程定时备份").click();
  await expect(btn(page, "启用远程定时备份")).toBeVisible();
});
test("悬浮导航、标题语言和主题变量支持恢复默认", async ({ page }) => {
  const original = await page
    .locator("html")
    .evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--primary").trim(),
    );
  await btn(page, "应用设置").click();
  await btn(page, "自定义布局").click();
  await page.getByRole("checkbox", { name: "悬浮导航栏" }).click();
  await page.getByRole("combobox", { name: "导航与标题语言" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await page.getByLabel("CSS 颜色变量").fill("--primary: #006653;");
  await expect(page.locator("html")).toHaveCSS("--primary", "#006653");
  await page
    .getByLabel("CSS 颜色变量")
    .fill("background:url(https://example.org)");
  await expect(page.getByText(/颜色变量无效/)).toBeVisible();
  await btn(page, "完成").click();
  await btn(page, "Overview").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
  await page.keyboard.press("Control+8");
  await btn(page, "自定义布局").click();
  await btn(page, "恢复默认").click();
  await btn(page, "完成").click();
  await expect(btn(page, "网络概览")).toBeVisible();
  await expect(page.locator("html")).toHaveCSS("--primary", original);
});
