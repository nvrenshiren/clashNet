import { desktop as desktopCommand } from "./Desktop";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { ProxyMenu } from "./ProxyMenu";
import { Button } from "@/components/ui/button";
import { useState, useCallback, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  LayoutGrid,
  Waypoints,
  RadioTower,
  Layers3,
  Cable,
  ListFilter,
  ScrollText,
  Settings2,
  PanelLeft,
  Moon,
  Sun,
  Minus,
  Square,
  X,
  Copy,
  ShieldCheck,
  AlertCircle,
  ChevronDown,
  Box,
} from "lucide-react";
import { Context, IconButton, type Theme } from "./ui";
import {
  run,
  empty,
  native,
  type Sample,
  type Action,
  type Status,
  type Page,
  type Proxies,
} from "./client";
import { track } from "./connections";
import { Tests } from "./Tests";
import { Home } from "./Home";
import { IncomingProfile, Profiles } from "./Profiles";
import { Nodes } from "./Nodes";
import { Monitor } from "./Monitor";
import { Settings } from "./Settings";
import colorMark from "./design/mark.png";
import whiteMark from "./design/white.png";
import "./design/theme.css";
import { ThemeProvider } from "@/scope";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TooltipProvider,
} from "@/components/ui/tooltip";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription } from "@/components/ui/alert";
import "./style.css";
import "./advanced.css";
import { usePref, preference } from "./prefs";
import { layout, navLabel, useProductTheme } from "./Layout";
import { listen } from "@tauri-apps/api/event";

const nav = [
  ["home", "网络概览", LayoutGrid],
  ["nodes", "代理节点", Waypoints],
  ["profiles", "订阅配置", Layers3],
  ["connections", "活动连接", Cable],
  ["rules", "分流规则", ListFilter],
  ["logs", "运行日志", ScrollText],
  ["tests", "网络测试", RadioTower],
  ["settings", "应用设置", Settings2],
] as const;
// 禁用 WebView 默认菜单。事件先经过业务控件，显式的右键交互仍可正常处理。
window.addEventListener("contextmenu", (event) => event.preventDefault());
const desktop = native ? getCurrentWindow() : undefined;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
document.documentElement.dataset.motion = localStorage.motion ?? "auto";
function App() {
  const [settings] = usePref("layout", layout);
  const [page, go] = useState<Page>(settings.first as Page),
    [collapsed, collapse] = useState(settings.compact),
    [maximized, maximize] = useState(false);
  const [theme, setTheme] = useState<Theme>(
    localStorage.appearance ?? "system",
  );
  const [dark, setDark] = useState(systemDark.matches);
  const isDark = theme === "system" ? dark : theme === "dark";
  useProductTheme(settings, isDark);
  document.documentElement.dataset.shadcnTheme = isDark ? "dark" : "light";
  const [s, setStatus] = useState(empty),
    [proxies, nodes] = useState<Proxies>({});
  const [samples, history] = useState<Sample[]>([]);
  const last = useRef<{
    time: number;
    download: number;
    upload: number;
  } | null>(null);
  const [busy, pending] = useState(true),
    [failure, fail] = useState("");
  const changing = useRef(true),
    revision = useRef(0);
  const notify = useCallback((text: string, error = false) => {
    const message = error ? toast.error : toast.success;
    message(text, { duration: error ? 7500 : 2800, id: text });
  }, []);
  const refresh = useCallback(async () => {
    try {
      nodes((await run<{ proxies: Proxies }>({ type: "nodes" })).proxies);
    } catch (e) {
      notify(String(e), true);
    }
  }, [notify]);
  const update = useCallback((data: Status, sample = false) => {
    if (sample || !data.running) track(data.connections ?? []);
    setStatus(data);
    fail("");
    if (!data.running) {
      last.current = null;
      history([]);
      nodes({});
      return;
    }
    if (!sample) return;
    const time = Date.now(),
      prev = last.current;
    last.current = { time, download: data.download, upload: data.upload };
    if (prev) {
      const seconds = (time - prev.time) / 1000;
      const point = {
        time,
        down: Math.max(0, (data.download - prev.download) / seconds),
        up: Math.max(0, (data.upload - prev.upload) / seconds),
      };
      if (seconds > 0)
        history((all) => [...all.filter((p) => p.time > time - 300000), point]);
    }
  }, []);
  const api = useCallback(
    async (action: Action, message?: string) => {
      if (changing.current) return false;
      changing.current = true;
      revision.current++;
      pending(true);
      try {
        const result = await run<Status | null>(action);
        if (
          result === null &&
          (action.type === "import" || action.type === "manage")
        )
          return false;
        if (result?.profiles) update(result);
        if (
          (action.type === "select" || result?.running) &&
          !["system", "mode", "delete"].includes(action.type)
        )
          await refresh();
        if (message) notify(message);
        return true;
      } catch (e) {
        notify(String(e), true);
        return false;
      } finally {
        changing.current = false;
        pending(false);
      }
    },
    [notify, refresh, update],
  );
  useEffect(() => {
    localStorage.appearance = theme;
  }, [theme]);
  useEffect(() => {
    const navigate = native
      ? listen<Page>("desktop-page", (e) => go(e.payload))
      : undefined;
    const selected = native
      ? listen("desktop-nodes", () => refresh())
      : undefined;
    const error = native
      ? listen<string>("desktop-error", (e) => notify(e.payload, true))
      : undefined;
    const onTheme = () => setDark(systemDark.matches);
    systemDark.addEventListener("change", onTheme);
    const unsubscribe = desktop?.onResized(async () =>
      maximize(await desktop.isMaximized()),
    );
    const keys = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        (e.ctrlKey || e.metaKey) &&
        /^[1-8]$/.test(e.key) &&
        !document.querySelector("[role=dialog],[role=alertdialog]") &&
        !el.closest("input,textarea,[contenteditable]")
      ) {
        const v = preference("layout", layout);
        const dest = v.order.filter((k: string) => !v.hidden.includes(k))[
          Number(e.key) - 1
        ];
        if (dest) {
          e.preventDefault();
          go(dest as Page);
        }
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "a" &&
        !el.closest(
          "input,textarea,code,.logs,table,.toast,[contenteditable]",
        ) &&
        !window
          .getSelection()
          ?.anchorNode?.parentElement?.closest("code,table,.toast,.logs")
      )
        e.preventDefault();
    };
    window.addEventListener("keydown", keys);
    let polling = false,
      previous: number | undefined;
    async function poll() {
      if (
        changing.current ||
        polling ||
        (preference("layout", layout).pause && !document.hasFocus())
      )
        return;
      polling = true;
      const version = revision.current;
      try {
        const data = await run<Status>({ type: "status" });
        if (version === revision.current) {
          update(data, true);
          if (!data.running) previous = undefined;
          if (data.running && previous !== data.revision) {
            previous = data.revision;
            await refresh();
          }
        }
      } catch (err) {
        fail(String(err));
      } finally {
        polling = false;
      }
    }
    async function boot() {
      try {
        if (import.meta.env.DEV && !native)
          history((await import("./preview")).history());
        const data = await run<Status>({ type: "boot" });
        update(data, true);
        await refresh();
      } catch (e) {
        notify(String(e), true);
      } finally {
        changing.current = false;
        pending(false);
        await poll();
      }
    }
    boot();
    const id = window.setInterval(poll, 1000);
    return () => {
      navigate?.then((fn) => fn());
      selected?.then((fn) => fn());
      error?.then((fn) => fn());
      clearInterval(id);
      systemDark.removeEventListener("change", onTheme);
      window.removeEventListener("keydown", keys);
      unsubscribe?.then((fn) => fn());
    };
  }, [notify, refresh, update]);
  const title = navLabel(page, settings.navLocale);
  return (
    <Context.Provider
      value={{ s, api, busy, go, notify, proxies, refresh, theme, setTheme }}
    >
      <ThemeProvider value={isDark ? "dark" : "light"}>
        <TooltipProvider delayDuration={350}>
          <div
            data-floating={!!settings.floating}
            data-left={!!settings.leftControls}
            className={"shell " + (collapsed ? "collapsed" : "")}
          >
            <aside>
              <div data-tauri-drag-region className="brand">
                <div>
                  <img src={isDark ? whiteMark : colorMark} alt="" />
                </div>
                <b>whzhuke</b>
              </div>
              <nav
                aria-label="主导航"
                className={
                  settings.order.join() === layout.order.join()
                    ? "standard"
                    : ""
                }
              >
                {nav
                  .filter(([k]) => !settings.hidden.includes(k))
                  .sort(
                    (a, b) =>
                      settings.order.indexOf(a[0]) -
                      settings.order.indexOf(b[0]),
                  )
                  .map(
                    ([key, , Icon]) =>
                      [key, navLabel(key, settings.navLocale), Icon] as const,
                  )
                  .map(([key, label, Icon]) => (
                    <Tooltip key={key}>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          aria-label={label}
                          data-page={key}
                          aria-current={page === key ? "page" : undefined}
                          onClick={() => go(key)}
                        >
                          <Icon />
                          <span>{label}</span>
                          {key === "connections" && s.count > 0 && (
                            <Badge variant="secondary">{s.count}</Badge>
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="right" sideOffset={8}>
                        {label}
                      </TooltipContent>
                    </Tooltip>
                  ))}
              </nav>
              <div className="identity">
                <div>
                  <Box />
                  <span>逐科 Clash</span>
                </div>
                <small>v{s.appVersion || "…"}</small>
              </div>
            </aside>
            <div className="workspace">
              <header className="titlebar" data-tauri-drag-region>
                <IconButton
                  label={collapsed ? "展开导航" : "收起导航"}
                  onClick={() => collapse(!collapsed)}
                >
                  <PanelLeft />
                </IconButton>
                <Separator className="divider" orientation="vertical" />
                <h1 data-tauri-drag-region>{title}</h1>
                <div className="spacer" data-tauri-drag-region />
                {!native && (
                  <Badge className="demo" variant="outline">
                    演示数据
                  </Badge>
                )}
                <ProxyMenu />
                <IconButton
                  label={isDark ? "切换浅色" : "切换深色"}
                  onClick={() => setTheme(isDark ? "light" : "dark")}
                >
                  {isDark ? <Sun /> : <Moon />}
                </IconButton>
                {desktop && (
                  <>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="运行选项"
                        >
                          <ChevronDown />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void desktop.hide()}>
                          隐藏到托盘
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => go("settings")}>
                          桌面设置
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onSelect={() =>
                            void desktopCommand("quit").catch((e) =>
                              notify(String(e), true),
                            )
                          }
                        >
                          退出并恢复代理
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Separator className="divider" orientation="vertical" />
                    <div className="win">
                      <IconButton
                        label="最小化"
                        onClick={() => desktop.minimize()}
                      >
                        <Minus />
                      </IconButton>
                      <IconButton
                        label={maximized ? "还原" : "最大化"}
                        onClick={() => desktop.toggleMaximize()}
                      >
                        {maximized ? <Copy /> : <Square />}
                      </IconButton>
                      <IconButton
                        label="关闭窗口"
                        onClick={() => desktop.close()}
                      >
                        <X />
                      </IconButton>
                    </div>
                  </>
                )}
              </header>
              <main key={page}>
                {s.bridge && (
                  <Alert className="notice">
                    <ShieldCheck />
                    <AlertDescription>
                      当前由 {s.bridge} 处理出站和路由
                    </AlertDescription>
                    <Button
                      disabled={busy}
                      variant="outline"
                      onClick={() =>
                        api(
                          {
                            type: "manage",
                            request: { op: "disconnectEngine" },
                          },
                          "已恢复原配置",
                        )
                      }
                    >
                      断开并恢复
                    </Button>
                  </Alert>
                )}
                {(failure || s.issue) && (
                  <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{failure || s.issue}</AlertDescription>
                  </Alert>
                )}
                {page === "home" ? (
                  <Home samples={samples} />
                ) : page === "profiles" ? (
                  <Profiles />
                ) : page === "nodes" ? (
                  <Nodes />
                ) : page === "settings" ? (
                  <Settings />
                ) : page === "tests" ? (
                  <Tests />
                ) : (
                  <Monitor kind={page} />
                )}
              </main>
              <footer className="statusbar">
                <span className={s.running ? "led active" : "led"} />
                Mihomo {s.version}
                <span className="spacer" />
                <ShieldCheck className={s.system ? "enabled" : ""} />
                <span>系统代理 {s.system ? "已开启" : "未开启"}</span>
                <Separator className="divider" orientation="vertical" />
                TUN {s.tun ? "已开启" : "未开启"}
              </footer>
            </div>
          </div>
          <IncomingProfile />
          <Toaster
            position={settings.top ? "top-center" : "bottom-center"}
            closeButton
            visibleToasts={2}
            toastOptions={{ className: "toast" }}
          />
        </TooltipProvider>
      </ThemeProvider>
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
