import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("内核运行中")).toBeVisible();
});
test("概览、明暗主题、窄窗口和页面导航", async ({ page }, testInfo) => {
  await expect(page).toHaveTitle("逐科流光");
  await expect(page.locator(".brand b")).toHaveText("逐科流光");
  await expect(page.locator(".brand img")).toHaveJSProperty("naturalWidth", 128);
  const shot = async (name: string) =>
    page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath(name + ".png"),
    });
  await shot("light");
  await page.getByRole("button", { name: "切换深色" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-shadcn-theme",
    "dark",
  );
  await shot("dark");
  await page.getByRole("button", { name: "切换浅色" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-shadcn-theme",
    "light",
  );
  for (const [width, height] of [
    [1440, 900],
    [960, 680],
    [740, 570],
    [390, 780],
  ]) {
    await page.setViewportSize({ width, height });
    if (width === 740) {
      await shot("narrow");
      expect(
        await page
          .locator("main")
          .evaluate((e) => e.scrollHeight - e.clientHeight),
      ).toBeLessThanOrEqual(1);
    }
    for (const name of [
      "代理节点",
      "订阅配置",
      "活动连接",
      "分流规则",
      "运行日志",
      "网络测试",
      "应用设置",
      "网络概览",
    ]) {
      await page.locator("nav").getByRole("button", { name }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      expect(
        await page
          .locator("main")
          .evaluate((e) => e.scrollWidth - e.clientWidth),
        name + " " + width,
      ).toBeLessThanOrEqual(1);
      if (width === 960) await shot(name);
    }
  }
});
test("普通权限 Windows 开启 TUN 前说明授权，取消保留原状态", async ({ page }) => {
  const tun = page.getByRole("switch", { name: "虚拟网卡" });
  await tun.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Windows 授权窗口");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(tun).not.toBeChecked();
  await tun.click();
  await dialog.getByRole("button", { name: "授权并开启" }).click();
  await expect(tun).toBeChecked();
  await tun.click();
  await expect(tun).not.toBeChecked();
  await expect(dialog).toHaveCount(0);
});
test("节点选择、系统代理、确认停止和修改端口", async ({ page }) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("代理节点").click();
  await page.getByRole("button", { name: /^东京 03/ }).click();
  await btn("网络概览").click();
  await expect(page.getByText("东京 03", { exact: true })).toBeVisible();
  await page.getByRole("switch", { name: "系统代理" }).click();
  await btn("停止内核").click();
  await page
    .getByRole("alertdialog")
    .getByText("停止", { exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "内核已停止" })).toBeVisible();
  await btn("应用设置").click();
  await page.getByRole("spinbutton").fill("17891");
  await btn("保存").click();
  await btn("启动内核").click();
  await btn("网络概览").click();
  await expect(page.getByText("17891", { exact: true })).toBeVisible();
});
test("配置导入、切换、删除和键盘关闭", async ({ page }) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("导入配置").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await btn("导入配置").click();
  await page.getByRole("tab", { name: "粘贴 YAML" }).click();
  await page.getByLabel("配置名称").fill("本地测试");
  await page.getByLabel("配置内容").fill('rules: ["MATCH,DIRECT"]');
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "导入配置" })
    .click();
  const row = page.locator(".profile").filter({ hasText: "本地测试" });
  await row.getByText("使用配置").click();
  await expect(row.getByText("使用中")).toBeVisible();
  await page
    .locator(".profile")
    .filter({ hasText: "本地直连" })
    .getByText("使用配置")
    .click();
  await row.getByRole("button", { name: "删除配置" }).click();
  await btn("删除").click();
  await expect(row).toHaveCount(0);
});
