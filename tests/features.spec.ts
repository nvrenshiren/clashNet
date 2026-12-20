import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("内核运行中")).toBeVisible();
});
test("DNS 内联规则显示随配置更新，集合更新仅提供远程规则入口", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("分流规则").click();
  await btn("规则集合").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("flux-dns-1")).toBeVisible();
  await expect(dialog.getByText(/内联 · 随配置更新/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "更新", exact: true }),
  ).toHaveCount(1);
  await dialog.getByRole("button", { name: "更新全部" }).click();
  await expect(page.getByText("集合已刷新")).toBeVisible();
});
test("订阅信息、二维码、字段覆写和备份", async ({ page }) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("订阅配置").click();
  await btn("编辑配置").first().click();
  await page.getByRole("tab", { name: "二维码", exact: true }).click();
  await expect(page.locator(".qr svg")).toBeVisible();
  await page.getByRole("tab", { name: "覆写", exact: true }).click();
  await page.locator("textarea").fill("+rules: ['DOMAIN,test.example,DIRECT']");
  await btn("保存配置").click();
  await btn("编辑配置").first().click();
  await page.getByRole("tab", { name: "覆写", exact: true }).click();
  await expect(page.locator("textarea")).toHaveValue(/test.example/);
  await page.keyboard.press("Escape");
  await btn("应用设置").click();
  await page.getByLabel("搜索设置").fill("WebDAV");
  await btn("备份与恢复").click();
  await btn("立即备份").click();
  await expect(btn("恢复")).toBeDisabled();
  await expect(page.locator(".file")).toHaveCount(1);
  await btn("删除备份").click();
  await btn("删除").click();
  await expect(page.locator(".file")).toHaveCount(0);
});
test("连接列设置、快捷规则和单条断开历史", async ({ page }) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("活动连接").click();
  await btn("设置列").click();
  await page.getByRole("checkbox", { name: "建立时间" }).check();
  await page.keyboard.press("Escape");
  await expect(
    page.locator("th").filter({ hasText: "建立时间" }),
  ).toBeVisible();
  await btn("创建规则").first().click();
  await expect(page.getByLabel("匹配内容")).toHaveValue(/example/);
  await btn("添加规则").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("活动连接");
  const row = page.locator("tbody tr").filter({ hasText: "video.example:443" });
  await row.getByRole("button", { name: "断开连接", exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await btn("已关闭").click();
  await expect(row).toHaveCount(1);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await btn("分流规则").click();
  await btn("快捷规则").click();
  await expect(
    page.getByRole("dialog").getByText(/DOMAIN,.*example,DIRECT/),
  ).toBeVisible();
});
test("自定义网站、查询结果、DNS 覆写和窄窗口弹窗", async ({ page }) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("网络测试").click();
  await btn("添加网站").click();
  await page.getByLabel("网站名称").fill("示例测试");
  await page.getByLabel("网址").fill("https://example.org");
  await btn("保存网站").click();
  await btn("测试全部").click();
  await expect(
    page.locator(".item").filter({ hasText: "示例测试" }),
  ).toContainText("HTTP 200");
  await btn("查询出口").click();
  await expect(page.getByText("192.0.2.1")).toBeVisible();
  await btn("应用设置").click();
  await page.setViewportSize({ width: 740, height: 570 });
  await btn("网络与控制端").click();
  for (const name of ["外部控制", "隧道", "TUN", "内核", "系统代理", "DNS"]) {
    await page
      .getByRole("dialog")
      .getByRole("tab", { name, exact: true })
      .click();
    expect(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await btn("填入示例").click();
  await btn("保存并校验").click();
  await btn("网络与控制端").click();
  await page.getByRole("tab", { name: "DNS", exact: true }).click();
  await expect(page.locator("textarea")).toHaveValue(/fake-ip-filter/);
});
test("导入链接只预填，检查桌面、更新渠道和网络选项", async ({ page }) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("导入配置").click();
  const input = page.getByLabel("订阅地址");
  for (const scheme of ["clash", "whzhuke-clash", "flux-desktop"]) {
    await input.fill(
      scheme + "://install-config?url=https%3A%2F%2Fexample.org%2Fprofile&name=Demo",
    );
    await expect(page.getByLabel("配置名称")).toHaveValue("Demo");
    await expect(input).toHaveValue("https://example.org/profile");
  }
  await page.keyboard.press("Escape");
  await btn("订阅配置").click();
  await expect(page.locator(".profile")).toHaveCount(2);
  await btn("应用设置").click();
  await btn("启动与快捷键").click();
  await page.getByLabel("显示或隐藏窗口").fill("Ctrl+Shift+K");
  await btn("保存偏好").click();
  await btn("管理内核版本").click();
  await btn("预览版").click();
  await btn("检查版本").click();
  await expect(btn("下载并切换")).toBeDisabled();
  await page.keyboard.press("Escape");
  await btn("网络与控制端").click();
  await page.getByRole("tab", { name: "系统代理", exact: true }).click();
  await page.getByLabel(/使用本机自动代理/).check();
  await page.getByLabel(/绕过列表/).fill("*.example.org");
  await btn("保存并校验").click();
  await btn("网络与控制端").click();
  await page.getByRole("tab", { name: "系统代理", exact: true }).click();
  await expect(page.getByLabel(/绕过列表/)).toHaveValue("*.example.org");
});
