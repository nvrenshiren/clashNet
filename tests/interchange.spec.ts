import { test, expect, type Page } from "@playwright/test";
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("内核运行中")).toBeVisible();
});
test("粘贴链接自动识别并展示格式说明", async ({ page }, info) => {
  await button(page, "导入配置").click();
  await page.getByRole("tab", { name: /粘贴 YAML/ }).click();
  await page.getByLabel("配置内容").fill("socks5://192.0.2.1:1080#sample");
  await expect(page.locator(".format-scan")).toContainText("节点链接");
  await page.getByText("支持的格式与转换范围").click();
  await expect(page.getByText("Shadowsocks · WireGuard")).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("formats.png"),
  });
});
test("批量规则预览、修改失效和远程 MRS 格式", async ({ page }, info) => {
  await button(page, "分流规则").click();
  await button(page, "导入规则").click();
  const input = page.getByLabel("规则内容");
  await page.getByLabel("插入写法示例").click();
  await page.getByRole("option", { name: "Clash / Mihomo" }).click();
  await expect(input).toHaveValue(/DOMAIN-SUFFIX/);
  await input.fill("DOMAIN,example.org\nMATCH,DIRECT");
  await button(page, "预览转换").click();
  await expect(page.getByText(/MATCH 会截获/)).toBeVisible();
  await expect(page.locator(".rule-sample")).toContainText(
    "DOMAIN,example.org,REJECT",
  );
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("rules-import.png"),
  });
  await input.fill("example.org");
  await expect(button(page, "应用规则")).toHaveCount(0);
  await page.getByRole("tab", { name: "远程规则集" }).click();
  await page.getByLabel("集合名称").fill("example");
  await page.getByLabel("集合地址").fill("https://example.org/sample.mrs");
  await expect(page.getByLabel("文件格式").first()).toContainText("mrs");
  await button(page, "应用规则").click();
  await button(page, "确认应用").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("外接引擎下载、确认接入与恢复的演示交互", async ({ page }, info) => {
  await button(page, "应用设置").click();
  await button(page, "外接引擎").click();
  await button(page, "下载 sing-box").click();
  await page
    .getByLabel("出站与路由")
    .fill('{"outbounds":[{"type":"direct","tag":"direct"}]}');
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("engine.png"),
  });
  await button(page, "接入引擎").click();
  await button(page, "确认接入").click();
  await expect(page.getByText(/当前由 sing-box/)).toBeVisible();
  await button(page, "断开并恢复").click();
  await expect(page.getByText(/当前由 sing-box/)).toHaveCount(0);
});
