import { FieldGroup } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { native } from "./client";
import { Modal, useShell, Toggle, Choice, Confirm } from "./ui";
type Desktop = {
  script?: string;
  auto: boolean;
  silent: boolean;
  shortcuts: string[];
  resident: boolean;
  click: string;
  icon: string;
  speed: boolean;
};
let mock: Desktop = {
  auto: false,
  silent: false,
  resident: true,
  click: "open",
  icon: "brand",
  speed: true,
  shortcuts: Array(8).fill(""),
};
export async function desktop(op: string, extra: object = {}) {
  if (native) return invoke<Desktop>("desktop", { cmd: { op, ...extra } });
  if (import.meta.env.DEV) {
    if (op === "save") mock = { ...mock, ...extra };
    if (op === "auto") mock.auto = !mock.auto;
    if (op === "setScript")
      mock.script =
        "selection" in extra && extra.selection ? "example.ps1" : undefined;
    return mock;
  }
  throw Error("请从桌面客户端使用");
}
type Picked = { id: string; path: string; digest: string };
function StartupScript({
  active,
  changed,
}: {
  active?: string;
  changed: (path?: string) => void;
}) {
  const { notify, s } = useShell();
  const [candidate, pick] = useState<Picked | null>(null);
  const [busy, setBusy] = useState(false);
  async function choose() {
    setBusy(true);
    try {
      const file = native
        ? await invoke<Picked | null>("desktop", { cmd: { op: "pickScript" } })
        : import.meta.env.DEV
          ? { id: "example", path: "example.ps1", digest: "演示文件" }
          : null;
      if (file) pick(file);
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy(false);
    }
  }
  async function update(selection?: string) {
    try {
      const next = await desktop("setScript", { selection: selection ?? null });
      changed(next.script);
      pick(null);
      notify(selection ? "下次启动应用时运行所选脚本" : "已停用启动脚本");
      return true;
    } catch (e) {
      notify(String(e), true);
      return false;
    }
  }
  return (
    <div className="stack">
      <div className="row">
        <div className="grow">
          启动脚本
          <small>
            {active ??
              "未启用 · 本机 " +
                (s.platform === "windows" ? ".ps1" : ".sh") +
                " 文件"}
          </small>
        </div>
        <span className="spacer" />
        {active && (
          <Button variant="outline" disabled={busy} onClick={() => update()}>
            停用脚本
          </Button>
        )}
        <Button variant="outline" disabled={busy} onClick={choose}>
          选择脚本
        </Button>
      </div>
      {candidate && (
        <>
          <small className="selectable">
            {candidate.path} · SHA-256 {candidate.digest}
          </small>
          <div className="row">
            <Button variant="ghost" onClick={() => pick(null)}>
              放弃选择
            </Button>
            <Confirm
              title="允许每次启动时运行此脚本？"
              button="确认启用"
              trigger={<Button variant="outline">启用脚本</Button>}
              action={() => update(candidate.id)}
            >
              {candidate.path}{" "}
              将以当前用户权限运行，可以读取和修改文件。只启用已审阅的脚本。文件变化后将暂停运行。确认后立即保存。
            </Confirm>
          </div>
        </>
      )}
    </div>
  );
}
export function DesktopOptions({ close }: { close: () => void }) {
  const { notify, s } = useShell();
  const [value, set] = useState<Desktop>(),
    [working, wait] = useState(false);
  useEffect(() => {
    desktop("get")
      .then(set)
      .catch((e) => notify(String(e), true));
  }, [notify]);
  async function apply(op: string, extra: object) {
    wait(true);
    try {
      set(await desktop(op, extra));
      notify("桌面设置已保存");
      if (op === "save") close();
    } catch (e) {
      notify(String(e), true);
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="启动与全局快捷键" open close={close}>
      {value && (
        <div className="wide stack">
          <div className="row">
            开机自动启动
            <span className="spacer" />
            <Toggle
              label="开机自动启动"
              on={value.auto}
              disabled={working}
              change={async (on) => {
                const saved = value;
                try {
                  const res = await desktop("auto", { on });
                  set({ ...saved, auto: res.auto });
                } catch (e) {
                  notify(String(e), true);
                }
              }}
            />
          </div>
          <div className="row">
            开机时静默启动
            <span className="spacer" />
            <Toggle
              label="开机时静默启动"
              on={value.silent}
              change={(silent) => set({ ...value, silent })}
            />
          </div>
          <div className="row">
            <span className="grow">
              关闭窗口后后台常驻
              <small>
                保留当前连接、定时更新和未保存内容。从托盘或再次启动恢复窗口。
              </small>
            </span>
            <Toggle
              label="关闭窗口后后台常驻"
              on={value.resident}
              change={(resident) => set({ ...value, resident })}
            />
          </div>
          <div className="row">
            托盘显示实时速率
            <span className="spacer" />
            <Toggle
              label="托盘显示实时速率"
              on={value.speed}
              change={(speed) => set({ ...value, speed })}
            />
          </div>
          <FieldGroup className="formgrid">
            <Label>
              托盘左键
              <Choice
                label="托盘左键"
                items={[
                  ["open", "打开窗口"],
                  ["toggle", "显示或隐藏"],
                  ["cycle", "切换代理模式"],
                  ["menu", "打开菜单"],
                ]}
                value={value.click}
                change={(click) => set({ ...value, click })}
              />
            </Label>
            <Label>
              托盘图标
              <Choice
                label="托盘图标"
                items={[
                  ...(s.platform === "macos"
                    ? [["system", "跟随系统"] as const]
                    : []),
                  ["brand", "流光原色"],
                  ["white", "白色"],
                  ["dark", "深色"],
                ]}
                value={value.icon}
                change={(icon) => set({ ...value, icon })}
              />
            </Label>
          </FieldGroup>
          <small>
            部分 Linux 桌面仅支持托盘菜单。后台常驻与开机自启分别设置。
          </small>
          <StartupScript
            active={value.script}
            changed={(script) => set({ ...value, script })}
          />
          <FieldGroup className="formgrid">
            {[
              "显示或隐藏窗口",
              "切换系统代理",
              "切换 TUN",
              "循环切换模式",
              "启动或停止内核",
              "打开代理节点",
              "打开网络测试",
              "切换规则模式",
            ].map((n, i) => (
              <Label key={n}>
                {n}
                <Input
                  placeholder="例如 Ctrl+Shift+K"
                  value={value.shortcuts[i]}
                  onChange={(e) => {
                    const shortcuts = value.shortcuts.slice();
                    shortcuts[i] = e.target.value;
                    set({ ...value, shortcuts });
                  }}
                />
              </Label>
            ))}
          </FieldGroup>
          <small>
            快捷键全局生效，留空即解除。系统代理和 TUN
            快捷键会立即更改网络状态。开机自启开关即时生效。
          </small>
          <footer>
            <Button disabled={working} onClick={() => apply("save", value)}>
              保存偏好
            </Button>
          </footer>
        </div>
      )}
    </Modal>
  );
}
