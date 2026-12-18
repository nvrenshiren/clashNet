import { EnginePanel } from "./EnginePanel";
import { proxyCommands } from "./ProxyMenu";
import { ClientUpdate } from "./ClientUpdate";
import { Uwp } from "./Uwp";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ValidatedForm } from "./ui";
import { Input } from "@/components/ui/input";
import { Updater } from "./Updater";
import { Network } from "./Network";
import { Backups } from "./Backup";
import { DesktopOptions, desktop } from "./Desktop";
import { Layout } from "./Layout";
import { SearchBox, Confirm, Modal } from "./ui";
import { Archive, Keyboard, Terminal } from "lucide-react";
import { useState, useEffect } from "react";
import { MonitorCog, Palette, Info } from "lucide-react";
import { Segments, Toggle, useShell } from "./ui";
export function Settings() {
  const { s, theme, setTheme, busy, api, notify } = useShell();
  const [port, setPort] = useState(String(s.port));
  const [reduced, reduce] = useState(localStorage.motion === "reduced");
  const [q, set] = useState(""),
    [panel, open] = useState("");
  useEffect(() => setPort(String(s.port)), [s.port]);
  const close = () => open("");
  const match = (text: string) =>
    text.toLowerCase().includes(q.trim().toLowerCase());
  const copy = (value: string) =>
    navigator.clipboard
      .writeText(value)
      .then(() => notify("已复制"))
      .catch(() => notify("剪贴板不可用", true));
  const command = (id: string) =>
    desktop(id).catch((e) => notify(String(e), true));
  return (
    <div className="stack prefs">
      <SearchBox hint="搜索设置" value={q} change={set} />
      <Card
        hidden={
          !match(
            "外观 深色 浅色 颜色主题 跟随系统 动效 导航 语言 标题栏 悬浮 配色 CSS 历史 启动页 字体 通知 图表 失去焦点 折叠",
          )
        }
        className="panel"
      >
        <h2>
          <Palette />
          外观
        </h2>
        <div>
          <span>颜色主题</span>
          <Segments
            label="颜色主题"
            value={theme}
            change={setTheme}
            items={[
              ["system", "跟随系统"],
              ["light", "浅色"],
              ["dark", "深色"],
            ]}
          />
        </div>
        <div>
          <span>减少动效</span>
          <Toggle
            label="减少动效"
            on={reduced}
            change={(v) => {
              localStorage.motion = document.documentElement.dataset.motion = v
                ? "reduced"
                : "auto";
              reduce(v);
            }}
          />
        </div>
        <div>
          <span>
            界面与导航<small>启动页、字体、侧栏排序、概览卡片与采样</small>
          </span>
          <Button variant="outline" onClick={() => open("layout")}>
            自定义布局
          </Button>
        </div>
      </Card>
      <Card
        hidden={
          !match(
            "外接引擎 sing-box Xray V2Ray 内核 网络 IPv6 DNS hosts fake ip TUN LAN 系统代理 守卫 PAC 绕过列表 局域网 接口 隧道 混合 HTTP SOCKS 端口 GeoData 缓存 控制端 密钥 CORS 网页面板 日志 统一延迟 代理 环境变量",
          )
        }
        className="panel"
      >
        <h2>
          <MonitorCog />
          内核与端口
        </h2>
        <div>
          <span>
            Mihomo 内核<small>停止内核会断开活动连接，恢复原系统代理。</small>
          </span>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => api({ type: s.running ? "stop" : "start" })}
          >
            {s.running ? "停止内核" : "启动内核"}
          </Button>
        </div>
        <div>
          <span>
            HTTP / SOCKS 混合端口
            <small>
              {s.running ? "停止内核后可修改端口" : "可用范围 1024–65535"} ·{" "}
              <code>127.0.0.1:{s.port}</code>
            </small>
          </span>
          <ValidatedForm
            onSubmit={(e) => {
              e.preventDefault();
              api({ type: "port", port: Number(port) }, "端口已保存");
            }}
          >
            <Input
              type="number"
              aria-label="混合端口"
              required
              min={1024}
              max={65535}
              disabled={s.running}
              value={port}
              onChange={(e) => setPort(e.target.value)}
            />
            <Button
              variant="outline"
              disabled={busy || s.running || Number(port) === s.port}
            >
              保存
            </Button>
          </ValidatedForm>
        </div>
        <div>
          <span>
            高级网络设置
            <small>监听、DNS、TUN、隧道、日志、GeoData 和网页面板</small>
          </span>
          <Button variant="outline" onClick={() => open("network")}>
            网络与控制端
          </Button>
        </div>
        <div>
          <span>
            外接引擎
            <small>
              {s.bridge
                ? "已接入 " + s.bridge
                : "sing-box、Xray、V2Ray · 使用原生 JSON 路由"}
            </small>
          </span>
          <Button variant="outline" onClick={() => open("engines")}>
            外接引擎
          </Button>
        </div>
        <div>
          <span>终端代理环境变量</span>
          <Button variant="outline" onClick={() => open("env")}>
            <Terminal />
            复制命令
          </Button>
        </div>
      </Card>
      <Card
        className="panel"
        hidden={
          !match(
            "开机自启 静默 启动 脚本 全局快捷键 热键 轻量 托盘 重启 桌面 后台 常驻 关闭窗口 UWP 回环 豁免",
          )
        }
      >
        <h2>
          <Keyboard />
          桌面交互
        </h2>
        <div>
          <span>
            开机自启与全局快捷键
            <small>后台常驻、托盘图标、点击动作、静默启动与热键</small>
          </span>
          <Button variant="outline" onClick={() => open("desktop")}>
            启动与快捷键
          </Button>
        </div>
        {s.platform === "windows" && (
          <div>
            <span>
              UWP 应用<small>按包族管理访问本机代理的应用容器</small>
            </span>
            <Button variant="outline" onClick={() => open("uwp")}>
              回环豁免
            </Button>
          </div>
        )}
        <div>
          <span>
            轻量模式
            <small>释放界面内存，从托盘重新打开。未保存的输入将丢失。</small>
          </span>
          <Button variant="outline" onClick={() => command("sleep")}>
            进入轻量模式
          </Button>
        </div>
        <div>
          <span>
            重新启动<small>结束当前连接，恢复系统代理后启动应用</small>
          </span>
          <Confirm
            trigger={<Button variant="outline">重启应用</Button>}
            title="重启应用"
            action={async () => !!(await command("restart"))}
            button="重启"
          >
            未保存的内容会丢失，确认重启？
          </Confirm>
        </div>
      </Card>
      <Card
        className="panel"
        hidden={
          !match(
            "备份与恢复 自动 定时 WebDAV 导入 导出 配置 本地 数据目录 诊断 日志 开发工具",
          )
        }
      >
        <h2>
          <Archive />
          数据管理
        </h2>
        <div>
          <span>
            配置备份<small>本地快照、WebDAV 和定时备份</small>
          </span>
          <Button variant="outline" onClick={() => open("backups")}>
            备份与恢复
          </Button>
        </div>
        <div>
          <span>诊断与日志</span>
          <div className="row">
            <Button variant="outline" onClick={() => command("openLog")}>
              打开应用日志
            </Button>
            {import.meta.env.DEV && (
              <Button variant="outline" onClick={() => command("devtools")}>
                开发工具
              </Button>
            )}
          </div>
        </div>
        <div>
          <span>配置与内核文件</span>
          <Button variant="outline" onClick={() => command("folder")}>
            打开数据目录
          </Button>
        </div>
        <div>
          <span>
            诊断报告
            <small>
              含版本、平台、运行状态和端口，排除日志、订阅与连接明细
            </small>
          </span>
          <Button variant="outline" onClick={() => command("report")}>
            导出诊断
          </Button>
        </div>
      </Card>
      <Card
        hidden={!match("关于 内核 更新 版本 Mihomo 帮助 逐科")}
        className="panel"
      >
        <h2>
          <Info />
          关于
        </h2>
        <div>
          <span>
            逐科 Clash<small>whzhuke · {s.platform}</small>
          </span>
          <div className="row">
            <code>v{s.appVersion}</code>
            <Button variant="outline" onClick={() => open("client")}>
              客户端更新
            </Button>
          </div>
        </div>
        <div>
          <span>
            Mihomo<small>独立代理内核 · GPL-3.0</small>
          </span>
          <div className="row">
            <code>{s.version}</code>
            <Button variant="outline" onClick={() => open("update")}>
              管理内核版本
            </Button>
          </div>
        </div>
        <div>
          <Button
            variant="link"
            className="textlink"
            onClick={() =>
              desktop("open", { url: "https://wiki.metacubex.one/" }).catch(
                (e) => notify(String(e), true),
              )
            }
          >
            Mihomo 使用文档
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              copy(
                "逐科 Clash v" +
                  s.appVersion +
                  " · Mihomo " +
                  s.version +
                  " · " +
                  s.platform,
              )
            }
          >
            复制版本信息
          </Button>
        </div>
      </Card>
      <small className="none">没有匹配的设置</small>
      {panel === "client" && <ClientUpdate close={close} />}
      {panel === "uwp" && <Uwp close={close} />}
      {panel === "update" && <Updater close={close} />}
      {panel === "engines" && <EnginePanel close={close} />}
      {panel === "network" && <Network close={close} />}
      {panel === "backups" && <Backups close={close} />}
      {panel === "desktop" && <DesktopOptions close={close} />}
      {panel === "layout" && <Layout close={close} />}
      <Modal open={panel === "env"} close={close} title="复制代理环境变量">
        <div className="stack">
          {Object.entries(proxyCommands(s.port)).map(([n, cmd]) => (
            <div key={n}>
              <pre className="console">{cmd}</pre>
              <Button variant="outline" onClick={() => copy(cmd)}>
                复制 {n}
              </Button>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
