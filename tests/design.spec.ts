import { test, expect, type Page } from "@playwright/test";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("内核运行中")).toBeVisible();
});

test("逐科下拉选择、菜单与提示支持键盘及焦点返回", async ({ page }, info) => {
  await expect(page.locator(".banner")).toHaveAttribute("data-slot", "card");
  await expect(page.getByRole("switch", { name: "系统代理" })).toHaveAttribute(
    "data-slot",
    "switch",
  );
  const range = page.getByRole("combobox", { name: "时间范围" });
  await expect(range).toHaveAttribute("data-slot", "select-trigger");
  await range.press("Space");
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect(page.getByRole("option", { name: "近 1 分钟" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "近 3 分钟" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(range).toHaveText("近 3 分钟");
  await expect(range).toBeFocused();
  await page.locator(".plot").hover({ position: { x: 20, y: 40 } });
  await expect(page.getByRole("tooltip")).toContainText("下载");
  const menu = button(page, "复制代理信息");
  await menu.hover();
  await expect(page.getByRole("tooltip")).toHaveText("复制代理信息");
  await menu.press("Enter");
  await expect(
    page.getByRole("menuitem", { name: "PowerShell" }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("menu.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
});

test("导入配置使用逐科表单校验、折叠项和选项卡", async ({ page }, info) => {
  const trigger = button(page, "导入配置");
  await trigger.press("Enter");
  const modal = page.getByRole("dialog");
  await expect(modal.getByLabel("配置名称")).toBeFocused();
  await modal.getByLabel("配置名称").fill("测试");
  await modal.getByRole("button", { name: "导入配置" }).click();
  await expect(modal.locator("[data-slot=field-error]")).toBeVisible();
  const input = modal.getByLabel("订阅地址");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await input.fill("https://example.org/profile");
  await expect(modal.locator("[data-slot=field-error]")).toHaveCount(0);
  await button(page, "下载与自动更新").click();
  await expect(modal.locator("[data-slot=field-group]").first()).toBeVisible();
  await page.screenshot({
    path: info.outputPath("import.png"),
    animations: "disabled",
  });
  await page.getByRole("tab", { name: "订阅链接" }).press("End");
  await expect(modal.locator("[data-slot=textarea]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("窄窗口与深色弹层无原生可见控件、横向溢出或丢失焦点", async ({
  page,
}, info) => {
  await button(page, "切换深色").click();
  await button(page, "应用设置").click();
  await page.getByRole("switch", { name: "减少动效" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
  const trigger = button(page, "网络与控制端");
  await trigger.click();
  const modal = page.getByRole("dialog");
  await modal.getByRole("tab", { name: "内核", exact: true }).click();
  const select = page.getByRole("combobox", { name: "日志级别" });
  await select.click();
  await page.screenshot({
    path: info.outputPath("network.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(select).toBeFocused();
  await page.setViewportSize({ width: 390, height: 710 });
  for (const name of [
    "监听端口",
    "外部控制",
    "隧道",
    "TUN",
    "内核",
    "系统代理",
    "DNS",
  ]) {
    await modal.getByRole("tab", { name, exact: true }).click();
    expect(
      await modal.evaluate((el) => el.scrollWidth - el.clientWidth),
      name,
    ).toBeLessThanOrEqual(1);
    await expect(
      modal.locator(
        "select:visible:not([aria-hidden=true]),input:visible:not([data-slot],[aria-hidden=true]),textarea:visible:not([data-slot])",
      ),
    ).toHaveCount(0);
  }
  await page.screenshot({
    path: info.outputPath("compact.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("订阅用量、数据表格和连接原始数据按需展开", async ({ page }, info) => {
  await button(page, "订阅配置").click();
  await expect(
    page.getByRole("progressbar", { name: "订阅用量" }),
  ).toHaveAttribute("aria-valuenow", "37");
  await button(page, "活动连接").click();
  await expect(page.getByRole("table")).toHaveAttribute("data-slot", "table");
  await button(page, "video.example:443").click();
  const toggle = button(page, "原始连接数据");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(page.getByRole("dialog").locator("pre")).toContainText(
    "destinationPort",
  );
  await page.screenshot({
    path: info.outputPath("detail.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(button(page, "video.example:443")).toBeFocused();
});
test("自定义字体同步到主窗口、对话框和下拉菜单，清空后恢复默认字体", async ({
  page,
}) => {
  const heading = page.locator("h1");
  const original = await heading.evaluate(
    (el) => getComputedStyle(el).fontFamily,
  );
  await button(page, "应用设置").click();
  await button(page, "自定义布局").click();
  const input = page.getByPlaceholder("使用系统字体");
  await input.fill("Arial");
  for (const element of [heading, page.getByRole("dialog"), input]) {
    await expect(element).toHaveCSS("font-family", /^Arial,/);
  }
  await page.getByRole("combobox", { name: "默认启动页" }).click();
  await expect(page.getByRole("listbox")).toHaveCSS("font-family", /^Arial,/);
  await page.keyboard.press("Escape");
  await input.clear();
  await expect(heading).toHaveCSS("font-family", original);
});

test("窄窗口保留长名称、连接排序和整组网站操作", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const longText = "生产环境 · 东京 02 / " + "A9".repeat(64);
  for (const [title, selector] of [
    ["代理节点", ".pick b"],
    ["订阅配置", ".profile-info b"],
    ["活动连接", ".connections .textlink"],
    ["网络测试", ".site .grow b"],
  ]) {
    await button(page, title).click();
    // 仅更改演示页面的文字节点，模拟用户输入的连续长名称。
    const item = page.locator(selector).first();
    await item.evaluate((e, text) => {
      e.textContent = text;
    }, longText);
    expect(
      await item.evaluate((el) => el.scrollWidth - el.clientWidth),
      title,
    ).toBeLessThanOrEqual(1);
    expect(
      await page
        .locator("main")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      title,
    ).toBeLessThanOrEqual(1);
    if (title === "活动连接") {
      await button(page, "下行速率").click();
      const sorted = page.locator("th[aria-sort] button");
      await expect(sorted).toContainText("下行速率");
      expect(
        await sorted.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    }
  }
  const controls = page.locator(".site").first().getByRole("button");
  await expect(controls).toHaveCount(3);
  const centers = await controls.evaluateAll((lst) =>
    lst.map((el) => {
      const { top, height } = el.getBoundingClientRect();
      return top + height / 2;
    }),
  );
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
});
test("右键菜单默认禁止，保留右键事件与键盘编辑", async ({ page }) => {
  const heading = page.getByRole("heading", { level: 1 });
  async function verifyContextMenu(target: import("@playwright/test").Locator) {
    await target.evaluate((element) => {
      element.addEventListener(
        "contextmenu",
        (event) => {
          // 业务控件可以先处理右键，再由窗口取消浏览器默认菜单。
          const handledBeforeDefault = !event.defaultPrevented;
          setTimeout(() => {
            element.setAttribute(
              "data-context-menu",
              String(handledBeforeDefault && event.defaultPrevented),
            );
          });
        },
        { once: true },
      );
    });
    await target.click({ button: "right" });
    await expect(target).toHaveAttribute("data-context-menu", "true");
  }
  await verifyContextMenu(heading);
  await button(page, "导入配置").click();
  const input = page.getByLabel("配置名称");
  await input.fill("旧名称");
  await verifyContextMenu(input);
  await input.press("ControlOrMeta+a");
  await input.pressSequentially("sample");
  await expect(input).toHaveValue("sample");
  await page.getByRole("tab", { name: /粘贴 YAML/ }).click();
  await verifyContextMenu(page.getByLabel("配置内容"));
  await page.keyboard.press("Escape");
  await button(page, "复制代理信息").click();
  await expect(
    page.getByRole("menuitem", { name: "PowerShell" }),
  ).toBeVisible();
});
