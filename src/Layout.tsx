import { FieldGroup } from "@/components/ui/field";
import { Choice } from "./ui";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLayoutEffect, useState } from "react";
import { ArrowDown, GripVertical, ArrowUp } from "lucide-react";
import { usePref } from "./prefs";
import { IconButton, Modal } from "./ui";
export const titles = {
  home: "网络概览",
  nodes: "代理节点",
  profiles: "订阅配置",
  connections: "活动连接",
  rules: "分流规则",
  logs: "运行日志",
  tests: "网络测试",
  settings: "应用设置",
};
export const cards = {
  banner: "内核与模式",
  monitor: "实时流量和快捷控制",
  route: "节点与配置",
  profile: "订阅详情",
  machine: "系统信息",
  tests: "网络测试",
};
export function cardOrder(settings: typeof layout) {
  const raw =
    settings.cards ?? (settings.reverse ? ["banner", "route", "monitor"] : []);
  return [...new Set([...raw, ...Object.keys(cards)])].filter((k) =>
    Object.hasOwn(cards, k),
  );
}
const en: Record<string, string> = {
  home: "Overview",
  nodes: "Proxies",
  profiles: "Profiles",
  connections: "Connections",
  rules: "Rules",
  logs: "Logs",
  tests: "Network tests",
  settings: "Settings",
};
export function navLabel(key: string, locale?: string) {
  return locale === "en" ? en[key] : titles[key as keyof typeof titles];
}
const tokenNames = [
  "primary",
  "primary-hover",
  "primary-active",
  "primary-foreground",
  "accent",
  "accent-foreground",
  "foreground",
  "background",
  "card",
  "card-foreground",
  "sidebar",
  "sidebar-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "ring",
  "border",
  "muted",
  "muted-foreground",
];
function parseTheme(value: string) {
  const rules = new Map<string, string>();
  for (const rule of value.split(";")) {
    if (!rule.trim()) continue;
    const [, name, color] =
      rule.trim().match(/^--([a-z0-9-]+)\s*:\s*(#[a-f0-9]{6})$/i) ?? [];
    if (!tokenNames.includes(name)) return;
    rules.set("--" + name, color);
  }
  return rules;
}
export function useProductTheme(p: typeof layout, dark: boolean) {
  // Select、菜单、Dialog 和通知渲染在 body，字体与主窗口共享。
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    const family = p.font?.trim();
    if (family) root.setProperty("--product-font", family);
    return () => {
      root.removeProperty("--product-font");
    };
  }, [p.font]);
  const css = dark ? p.darkTokens : p.lightTokens;
  useLayoutEffect(() => {
    const doc = document.documentElement.style;
    const rules = parseTheme(css || "");
    rules?.forEach((v, k) => doc.setProperty(k, v));
    return () => rules?.forEach((_, k) => doc.removeProperty(k));
  }, [css]);
}
export const layout = {
  navLocale: "zh",
  floating: false,
  leftControls: false,
  historySize: "300",
  lightTokens: "",
  darkTokens: "",
  cards: undefined as string[] | undefined,
  profile: false,
  machine: false,
  order: Object.keys(titles),
  hidden: [] as string[],
  first: "home",
  pause: false,
  smooth: false,
  charts: true,
  quick: true,
  route: true,
  tests: false,
  top: false,
  font: "",
  compact: false,
  reverse: false,
};
export function Layout({ close }: { close: () => void }) {
  const [v, save] = usePref("layout", layout);
  const [palette, mode] = useState<"darkTokens" | "lightTokens">("lightTokens");
  const [moving, drag] = useState<number>();
  const ordered = cardOrder(v);
  const move = (from: number, to: number) => {
    const next = ordered.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    patch({ cards: next });
    drag(undefined);
  };
  function patch(change: Partial<typeof layout>) {
    save({ ...v, ...change });
  }
  return (
    <Modal title="界面与导航" open close={close}>
      <div className="wide">
        <FieldGroup className="formgrid">
          <div>
            <Label>
              默认启动页
              <Choice
                label="默认启动页"
                value={v.first}
                change={(first) => patch({ first })}
                items={v.order
                  .filter((k) => !v.hidden.includes(k))
                  .map((k) => [k, titles[k as keyof typeof titles]] as const)}
              />
            </Label>
            <Label>
              界面字体
              <Input
                value={v.font}
                placeholder="使用系统字体"
                onChange={(e) => patch({ font: e.target.value })}
              />
            </Label>
            {(
              [
                ["floating", "悬浮导航栏"],
                ["leftControls", "窗口控制按钮靠左"],
                ["pause", "失去焦点暂停采样"],
                ["smooth", "流量曲线三点平均"],
                ["compact", "默认折叠导航"],
                ["top", "顶部显示提示"],
                ["charts", "概览显示流量"],
                ["quick", "概览显示快捷控制"],
                ["route", "概览显示节点与配置"],
                ["tests", "概览显示网络测试"],
                ["profile", "概览显示订阅详情"],
                ["machine", "概览显示系统信息"],
              ] as const
            ).map(([k, label]) => (
              <Label className="checkline" key={k}>
                <Checkbox
                  checked={v[k]}
                  onCheckedChange={(e) => patch({ [k]: e === true })}
                />
                {label}
              </Label>
            ))}
          </div>
          <div>
            <p>导航显示和顺序</p>
            {v.order.map((k, i) => (
              <div className="row" key={k}>
                <Label className="checkline">
                  <Checkbox
                    checked={!v.hidden.includes(k)}
                    disabled={k === "home" || k === "settings" || k === v.first}
                    onCheckedChange={(e) =>
                      patch({
                        hidden:
                          e === true
                            ? v.hidden.filter((n) => n !== k)
                            : [...v.hidden, k],
                      })
                    }
                  />
                  {titles[k as keyof typeof titles]}
                </Label>
                <span className="spacer" />
                <IconButton
                  label={"上移" + titles[k as keyof typeof titles]}
                  disabled={!i}
                  onClick={() => {
                    const order = v.order.slice();
                    order.splice(i - 1, 0, ...order.splice(i, 1));
                    patch({ order });
                  }}
                >
                  <ArrowUp />
                </IconButton>
              </div>
            ))}
          </div>
        </FieldGroup>
        <FieldGroup className="formgrid">
          <Label>
            导航与标题语言
            <Choice
              label="导航与标题语言"
              value={v.navLocale ?? "zh"}
              items={[
                ["zh", "简体中文"],
                ["en", "English"],
              ]}
              change={(navLocale) => patch({ navLocale })}
            />
          </Label>
          <Label>
            已关闭连接保留条数
            <Choice
              label="已关闭连接保留条数"
              value={v.historySize ?? "300"}
              items={["100", "300", "1000", "3000"]}
              change={(historySize) => patch({ historySize })}
            />
          </Label>
        </FieldGroup>
        <h2>概览卡片顺序</h2>
        <small>拖动整行或使用箭头调整位置，隐藏的卡片会保留位置。</small>
        {ordered.map((key, i) => (
          <div
            className="row arrange"
            key={key}
            draggable
            onDragStart={(e) => {
              drag(i);
              e.dataTransfer.setData("text/plain", key);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (moving !== undefined) move(moving, i);
            }}
            onDragEnd={() => drag(undefined)}
          >
            <GripVertical />
            {cards[key as keyof typeof cards]}
            <span className="spacer" />
            <IconButton
              label={"上移" + cards[key as keyof typeof cards]}
              disabled={!i}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp />
            </IconButton>
            <IconButton
              label={"下移" + cards[key as keyof typeof cards]}
              disabled={i === ordered.length - 1}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown />
            </IconButton>
          </div>
        ))}
        <h2>自定义主题</h2>
        <Label>
          配色方案
          <Choice
            label="配色方案"
            value={palette}
            items={[
              ["lightTokens", "浅色"],
              ["darkTokens", "深色"],
            ]}
            change={(v) => mode(v as typeof palette)}
          />
        </Label>
        <Label>
          CSS 颜色变量
          <Textarea
            rows={3}
            placeholder="--primary: #007957; --ring: #007957;"
            value={v[palette] ?? ""}
            onChange={(e) => patch({ [palette]: e.target.value })}
          />
        </Label>
        {parseTheme(v[palette] ?? "") ? (
          <small>
            仅接受逐科语义颜色变量与六位十六进制色值，留空恢复默认。支持{" "}
            {tokenNames.join("、")}。
          </small>
        ) : (
          <small className="err">颜色变量无效，已回到默认主题。</small>
        )}
        <footer>
          <Button variant="outline" onClick={() => save(layout)}>
            恢复默认
          </Button>
          <Button onClick={close}>完成</Button>
        </footer>
      </div>
    </Modal>
  );
}
