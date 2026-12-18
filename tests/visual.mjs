// 仅使用浏览器演示数据。按真实操作路径打开各功能和标签，保留布局数据与截图供复查。
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
const output = process.env.UI_REPORT || "artifacts/ui-audit";
await mkdir(output, { recursive: true });
const dir = await mkdtemp(join(output, "run-"));
console.log("报告目录", dir);
const server = await createServer({
  server: { host: "127.0.0.1", port: 1451, strictPort: true },
  logLevel: "error",
});
let browser;
const reports = [];
const targetWidths = [
  [1120, 756],
  [740, 570],
  [390, 780],
  [1440, 900],
];
const pages = [
  "网络概览",
  "代理节点",
  "订阅配置",
  "活动连接",
  "分流规则",
  "运行日志",
  "网络测试",
  "应用设置",
];
const paths = [
  ["虚拟网卡", "导入配置"],
  ["偏好", "代理集合", "代理链"],
  ["查看运行配置", "全局扩展", "编辑配置"],
  ["设置列", "video.example:443", "创建规则", "断开全部"],
  ["导入规则", "规则集合", "快捷规则"],
  ["清空日志"],
  ["添加网站", "编辑github.com", "删除github.com"],
  [
    "自定义布局",
    "网络与控制端",
    "外接引擎",
    "复制命令",
    "启动与快捷键",
    "回环豁免",
    "重启应用",
    "备份与恢复",
    "客户端更新",
    "管理内核版本",
  ],
];
function metrics(root) {
  const shown = (e) =>
    e.getClientRects().length > 0 &&
    getComputedStyle(e).visibility !== "hidden";
  const scope = root.matches("main") ? root.closest(".shell") : root;
  const all = (q) => [...scope.querySelectorAll(q)].filter(shown);
  const errors = [];
  const box = (e) => e.getBoundingClientRect();
  const label = (e) =>
    (
      e.getAttribute("aria-label") ||
      e.innerText ||
      e.getAttribute("data-slot") ||
      e.tagName
    )
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 26);
  const add = (type, e, n) => errors.push([type, label(e), n]);
  const controls = all(
    "button,input,textarea,select,summary,progress,table,details,dialog",
  ).filter((el) => !el.closest('[aria-hidden="true"]'));
  const textNodes = all(
    "h1,h2,label,small,code,button,input,textarea,td,th,p,[data-slot=badge],.profile b,.node b",
  );
  const styles = {};
  if (root.scrollWidth > root.clientWidth + 1)
    add("外层溢出", root, root.scrollWidth - root.clientWidth);
  for (const el of controls) {
    if (!el.hasAttribute("data-slot")) add("控件来源", el, el.tagName);
    if (
      el.matches(
        "[data-slot=button][data-size=default]:is([data-variant=default],[data-variant=outline],[data-variant=destructive])",
      )
    ) {
      const css = getComputedStyle(el);
      if (
        parseFloat(css.fontSize) !== 14 ||
        parseFloat(css.lineHeight) !== 20 ||
        Math.abs(box(el).height - 36) > 1
      )
        add("常规按钮规格", el, [css.fontSize, css.lineHeight, box(el).height]);
    }
    if (
      el.matches(
        "input[data-slot=input], [data-slot=input-group-control], textarea",
      )
    ) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size !== (innerWidth < 768 ? 16 : 14)) add("输入字号", el, size);
      if (el.dataset.slot === "input" && Math.abs(box(el).height - 36) > 1)
        add("输入高度", el, box(el).height);
    }
    if (
      el.matches("button") &&
      el.scrollWidth > el.clientWidth + 2 &&
      !el.querySelector(".group-name,.pick") &&
      !el.closest(".tablewrap") &&
      !el.matches(".power,.pick")
    )
      add("按钮溢出", el, el.scrollWidth - el.clientWidth);
  }
  for (const el of textNodes) {
    const d = getComputedStyle(el);
    const size = parseFloat(d.fontSize),
      lh = parseFloat(d.lineHeight);
    const kind = el.dataset.slot || el.tagName.toLowerCase();
    const key = [
      size,
      d.fontWeight,
      Math.round(lh * 10) / 10,
      d.fontFamily.split(",")[0],
    ].join("/");
    (styles[kind] ??= {})[key] = (styles[kind]?.[key] ?? 0) + 1;
    if (
      el.matches(
        '[data-slot="tabs-trigger"],[data-slot="select-trigger"],label,nav [data-page],td,th',
      ) &&
      size !== 14
    )
      add("控件字号", el, key);
    if (el.matches("h1") && (size !== 20 || lh !== 28))
      add("页面标题规格", el, key);
    if (size < 12 || (lh < size * 1.1 && !el.matches("[data-slot=badge]")))
      add("字号或行高", el, key);
    if (
      el.matches("small,p,label,h1,h2") &&
      el.scrollWidth > el.clientWidth + 2 &&
      el.clientWidth &&
      !el.closest("[data-slot=table-container]")
    )
      add("文字溢出", el, el.scrollWidth - el.clientWidth);
  }
  for (const row of all(
    ".row,.formgrid,.toolbar,.site-actions,footer,.panel-tabs,.groupTabs,.profile-actions,.monitor-actions,.segments,.collection-actions,.switchrow,.prefs .panel>div",
  )) {
    const nodes = [...row.children].filter(
      (e) =>
        shown(e) &&
        !e.matches(".spacer,[aria-hidden=true],svg") &&
        box(e).width > 2,
    );
    for (let i = 0; i < nodes.length; i++)
      for (const other of nodes.slice(i + 1)) {
        const a = box(nodes[i]),
          b = box(other);
        const dx = Math.max(a.left, b.left) - Math.min(a.right, b.right),
          dy = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
        if (dx < -1 && dy < -1) add("控件重叠", nodes[i], label(other));
        if (
          dx < -1 &&
          dy >= 0 &&
          dy < 3 &&
          row.matches(".row,.formgrid,.toolbar,footer,.panel-tabs,.groupTabs")
        )
          add("行距过小", nodes[i], label(other));
      }
  }
  const distances = {};
  for (const el of all(
    ".panel-content,.formgrid,.profile-info,.modal .stack,.panel-tabs,.segments,.prefs,.toolbar,.dashboard,.monitor,.nodeGrid",
  )) {
    const d = getComputedStyle(el);
    const key = el.classList.item(el.classList.length - 1);
    if (d.display === "grid" || d.display === "flex") {
      const pair = [d.rowGap, d.columnGap];
      const gaps = (distances[key] ??= []);
      if (!gaps.some((gap) => gap[0] === pair[0] && gap[1] === pair[1]))
        gaps.push(pair);
    }
  }
  for (const el of all(
    ".panel-content > *, .modal .stack > *, .formgrid > div > .checkline",
  )) {
    const next = el.nextElementSibling;
    if (
      !next ||
      !shown(next) ||
      next.matches("footer") ||
      el.matches('[role="tooltip"]')
    )
      continue;
    const space = box(next).top - box(el).bottom;
    if (
      space < 5 &&
      box(next).left < box(el).right &&
      box(el).left < box(next).right
    )
      add("相邻块间距", el, [label(next), Math.round(space)]);
  }
  for (const row of all(".site-actions, .profile-actions")) {
    const centers = [...row.querySelectorAll("button")]
      .filter(shown)
      .map((el) => box(el).top + box(el).height / 2);
    if (Math.max(...centers) - Math.min(...centers) > 1)
      add("操作组换行", row, centers);
  }
  for (const el of all("td,th,th button")) {
    if (el.scrollWidth > el.clientWidth + 2)
      add("表格裁切", el, el.scrollWidth - el.clientWidth);
  }
  return {
    errors,
    styles,
    distances,
    controls: controls.length,
    vertical: root.scrollHeight - root.clientHeight,
  };
}
async function review(width, height, mode, allDialogs) {
  const p = await browser.newPage({
    viewport: { width, height },
    locale: "zh-CN",
    colorScheme: mode,
    reducedMotion: "reduce",
  });
  const prefix = mode + "-" + width;
  p.setDefaultTimeout(3200);
  const button = (name) => p.getByRole("button", { name, exact: true }).first();
  const dialogs = p.locator("[role=dialog]:visible,[role=alertdialog]:visible");
  const top = dialogs.last();
  let index = 0;
  const record = async (label, root) => {
    await p.evaluate(async () => {
      await document.fonts.ready;
      // 等待布局完成，避免在折叠区开合和滚动条尺寸更新的中间状态测量。
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
    const result = await root.evaluate(metrics);
    index++;
    const file =
      process.env.UI_METRICS_ONLY !== "1" || result.errors.length
        ? prefix + "-" + String(index).padStart(2, "0") + ".png"
        : null;
    if (file)
      await p.screenshot({ animations: "disabled", path: join(dir, file) });
    reports.push({ file, mode, width, height, label, ...result });
  };
  try {
    await p.goto(server.resolvedUrls.local[0]);
    await p.getByText("内核运行中").waitFor();
    await p.getByText("演示数据", { exact: true }).waitFor();
    for (const [i, title] of pages.entries()) {
      await p.locator("nav").getByRole("button", { name: title }).click();
      await p.waitForTimeout(110);
      await record(title, p.locator("main"));
      if (i === 7) {
        await p.locator("main").evaluate((e) => {
          e.scrollTop = e.scrollHeight;
        });
        await record("设置底部", p.locator("main"));
      }
      if (!allDialogs) continue;
      for (const action of paths[i]) {
        try {
          if (action === "虚拟网卡")
            await p.getByRole("switch", { name: action }).click();
          else await button(action).click();
          await top.waitFor();
          await p.waitForTimeout(65);
          const tabs = top.getByRole("tab");
          const names = await tabs.allTextContents();
          const group = [title, action].join("/");
          for (const [pos, tab] of (names.length ? names : [""]).entries()) {
            if (tab) await tabs.nth(pos).click();
            await top.evaluate((el) => {
              el.scrollTop = 0;
            });
            const key = group + (tab ? "/" + tab : "");
            await record(key, top);
            if (
              action === "网络与控制端" &&
              (await top.getByRole("button", { name: "按字段编辑" }).count())
            ) {
              await button("按字段编辑").click();
              await p.waitForFunction(
                () => document.querySelectorAll("[role=dialog]").length > 1,
              );
              if (tab === "隧道")
                await top
                  .getByRole("button", { name: /添加隧道|新增隧道/ })
                  .first()
                  .click();
              await record(key + "/字段", top);
              await p.keyboard.press("Escape");
              await p.waitForTimeout(60);
            }
            if (tab.startsWith("粘贴 YAML")) {
              await top
                .getByLabel("配置内容")
                .fill("socks5://192.0.2.1:1080#sample");
              await top
                .locator(".format-scan")
                .getByText("节点链接", { exact: false })
                .first()
                .waitFor();
              await top.getByText("支持的格式与转换范围").click();
              await record(key + "/转换说明", top);
            }
            if (action === "导入规则" && tab === "文本或文件") {
              await top
                .getByLabel("规则内容")
                .fill("DOMAIN,example.org\nMATCH,DIRECT");
              await button("预览转换").click();
              await top.locator(".rule-sample").waitFor();
              await record(key + "/转换结果", top);
            }
            if (tab === "订阅链接") {
              for (const name of ["支持的格式与转换范围", "下载与自动更新"]) {
                const trigger = top.getByRole("button", { name });
                await trigger.click();
                await record(key + "/" + name, top);
                await trigger.click();
              }
            }
            if (action === "编辑配置" && tab === "规则与节点") {
              for (const [item, caption] of [
                ["代理节点", "按字段创建节点"],
                ["代理组", "按字段创建代理组"],
              ]) {
                await top.getByRole("combobox", { name: "编辑对象" }).click();
                await p
                  .getByRole("option", { name: item, exact: true })
                  .click();
                await top.getByRole("button", { name: caption }).click();
                await record(key + "/" + caption, top);
              }
            }
            if (action === "外接引擎") {
              await button("下载 sing-box").click();
              await top.getByLabel("出站与路由").waitFor();
              await record(key + "/配置", top);
            }
          }
          if (await top.evaluate((e) => e.scrollHeight > e.clientHeight + 30)) {
            await top.evaluate((e) => {
              e.scrollTop = e.scrollHeight;
            });
            await record(group + "/底部", top);
          }
        } catch (e) {
          reports.push({
            width,
            height,
            mode,
            label: title + "/" + action,
            errors: [["打开失败", String(e)]],
          });
        } finally {
          for (let j = 0; j < 3 && (await dialogs.count()); j++) {
            await p.keyboard.press("Escape");
            await p.waitForTimeout(55);
          }
        }
      }
      if (i === 2) {
        await button("批量操作").click();
        await record("订阅配置/批量", p.locator("main"));
        await button("完成").click();
      }
      if (i === 3) {
        await button("已关闭").click();
        await record("活动连接/已关闭", p.locator("main"));
      }
      if (i === 5) {
        await button("应用").click();
        await record("运行日志/应用", p.locator("main"));
      }
      if (i === 6) {
        await button("测试全部").click();
        await p
          .locator(".site")
          .first()
          .getByText(/HTTP 200/)
          .waitFor();
        await button("查询出口").click();
        await p.getByText("192.0.2.1").waitFor();
        await record("网络测试/返回结果", p.locator("main"));
        await button("媒体与服务").click();
        await record("网络测试/媒体", p.locator("main"));
        await button("测试全部").click();
        await p.locator(".site").first().getByText(/HTTP/).waitFor();
        await record("网络测试/媒体结果", p.locator("main"));
      }
    }
    if (allDialogs) {
      await button("自定义布局").click();
      for (const name of [
        "概览显示系统信息",
        "概览显示网络测试",
        "概览显示订阅详情",
      ])
        await top.getByRole("checkbox", { name }).click();
      await button("完成").click();
      await button("网络概览").click();
      await p.getByRole("heading", { name: /系统信息/ }).waitFor();
      const main = p.locator("main");
      for (const progress of [0, 0.5, 1]) {
        await main.evaluate((el, ratio) => {
          el.scrollTop = (el.scrollHeight - el.clientHeight) * ratio;
        }, progress);
        await record("网络概览/全部卡片/" + progress, main);
      }
      // 只在模拟客户端启用系统代理，显示有活动代理时的停止确认框。
      await p.getByRole("switch", { name: "系统代理", exact: true }).click();
      await p
        .getByRole("switch", { name: "系统代理", exact: true, checked: true })
        .waitFor();
      await button("停止内核").click();
      await record("网络概览/停止确认", top);
      await top.getByText("停止", { exact: true }).click();
      await p.getByText("内核已停止", { exact: true }).first().waitFor();
      await record("网络概览/已停止", main);
    }
  } finally {
    await p.close();
  }
}
try {
  await server.listen();
  browser = await chromium.launch();
  for (const mode of ["light", "dark"]) {
    if (process.env.UI_LIGHT_ONLY === "1" && mode === "dark") continue;
    for (const [w, h] of targetWidths) {
      try {
        await review(w, h, mode, w !== 1440);
      } catch (error) {
        reports.push({
          width: w,
          height: h,
          mode,
          label: "页面遍历",
          errors: [["执行失败", String(error)]],
        });
      }
      console.log(mode, w, reports.length);
      await writeFile(
        join(dir, "report.json"),
        JSON.stringify(reports, null, 2),
      );
    }
  }
} finally {
  try {
    await browser?.close();
  } finally {
    await server.close();
  }
}
const issues = reports.flatMap((r) =>
  r.errors.map((e) => [r.file, r.label, ...e]),
);
console.log(
  "views",
  reports.length,
  "errors",
  issues.length,
  issues.slice(0, 10),
);
if (issues.length) process.exitCode = 1;
