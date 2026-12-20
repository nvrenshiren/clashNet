import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { CardHeader, CardTitle, CardAction } from "@/components/ui/card";
import { Choice } from "./ui";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Clock3,
  Copy,
  FolderOpen,
  Globe2,
  Network,
  Power,
  SlidersHorizontal,
  Cable,
  Waypoints,
  Layers3,
  Settings2,
  Plus,
  MemoryStick,
} from "lucide-react";
import {
  bytes,
  format,
  duration,
  groupsOf,
  modes,
  type Sample,
} from "./client";
import { Confirm, IconButton, Segments, Toggle, useShell } from "./ui";
import { ImportButton } from "./Profiles";
import { SystemCard, ProfileCard } from "./Machine";
import { layout, cardOrder } from "./Layout";
import { usePref } from "./prefs";
import { type Result } from "./Tests";
import globe from "./globe.svg";

function Traffic({ samples }: { samples: Sample[] }) {
  const { s } = useShell();
  const [period, setPeriod] = useState(60);
  const [hover, setHover] = useState<number>();
  const last = samples.at(-1);
  const end = last?.time ?? Date.now();
  const [prefs] = usePref("layout", layout);
  const raw = samples.filter((p) => p.time >= end - period * 1000);
  const points = prefs.smooth
    ? raw.map((p, i) => {
        const part = raw.slice(Math.max(0, i - 1), i + 2);
        return {
          ...p,
          down: part.reduce((sum, v) => sum + v.down, 0) / part.length,
          up: part.reduce((sum, v) => sum + v.up, 0) / part.length,
        };
      })
    : raw;
  const max = Math.max(1024, ...points.flatMap((p) => [p.down, p.up]));
  const scale = Math.pow(1024, Math.floor(Math.log2(max) / 10));
  const top = Math.ceil((max / scale) * 1.08) * scale;
  const x = (p: Sample) => 1000 * (1 - (end - p.time) / period / 1000);
  const y = (n: number) => 100 - (n / top) * 100;
  const paths = ["down", "up"] as const;
  const focus =
    hover == null
      ? undefined
      : points.reduce<Sample | undefined>(
          (a, p) =>
            !a || Math.abs(x(p) - hover) < Math.abs(x(a) - hover) ? p : a,
          undefined,
        );
  return (
    <Card className="panel traffic">
      <CardHeader className="panel-head">
        <CardTitle>
          <h2>
            <Activity />
            实时流量
          </h2>
        </CardTitle>
        <CardAction>
          <Choice
            compact
            label="时间范围"
            value={String(period)}
            change={(v) => setPeriod(Number(v))}
            items={[
              ["60", "近 1 分钟"],
              ["180", "近 3 分钟"],
              ["300", "近 5 分钟"],
            ]}
          />
        </CardAction>
      </CardHeader>
      <div className="speeds">
        {paths.map((dir, i) => {
          const [value, unit] = bytes(last?.[dir] ?? 0);
          return (
            <div key={dir} className={dir}>
              <div className="label">
                {i ? <ArrowUp /> : <ArrowDown />}
                {i ? "上传" : "下载"}速度
              </div>
              <strong>{value}</strong> <span>{unit}/s</span>
            </div>
          );
        })}
      </div>
      <div className="chart">
        <div
          className="plot"
          onPointerLeave={() => setHover(undefined)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setHover((1000 * (e.clientX - r.x)) / r.width);
          }}
        >
          {[1, 0.5, 0].map((i) => (
            <div
              key={i}
              className="gridline"
              style={{ top: (1 - i) * 100 + "%" }}
            >
              <span>{i ? (i * top) / scale + " " + bytes(scale)[1] : "0"}</span>
            </div>
          ))}
          <svg
            viewBox="0 0 1000 100"
            preserveAspectRatio="none"
            aria-label="上传与下载速度曲线"
          >
            {paths.map((dir) => {
              if (points.length < 2) return null;
              const first = x(points[0]);
              const d = points
                .map(
                  (p, i) =>
                    (i ? "L" : "M") +
                    x(p).toFixed(2) +
                    " " +
                    y(p[dir]).toFixed(2),
                )
                .join(" ");
              return (
                <g className={dir} key={dir}>
                  <defs>
                    <linearGradient id={dir} x1="0" x2="0" y1="0" y2="1">
                      <stop stopColor="currentColor" stopOpacity=".31" />
                      <stop
                        offset="1"
                        stopColor="currentColor"
                        stopOpacity=".02"
                      />
                    </linearGradient>
                  </defs>
                  <path
                    d={d + " L1000 100 L" + first + " 100 Z"}
                    fill={"url(#" + dir + ")"}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })}
          </svg>
          {!points.some((p) => p.down || p.up) && (
            <div className="quiet">
              <Badge variant="secondary">
                {s.running ? "暂无流量" : "内核已停止"}
              </Badge>
            </div>
          )}
          {focus && points.some((p) => p.down || p.up) && (
            <Tooltip open disableHoverableContent>
              <TooltipTrigger asChild>
                <div
                  className="crosshair"
                  aria-hidden
                  style={{ left: x(focus) / 10 + "%" }}
                />
              </TooltipTrigger>
              <TooltipContent
                className="sample-tip"
                side={x(focus) > 580 ? "left" : "right"}
                sideOffset={8}
                updatePositionStrategy="always"
              >
                {new Date(focus.time).toLocaleTimeString("zh-CN")}
                <br />
                下载 {format(focus.down)}/s
                <br />
                上传 {format(focus.up)}/s
              </TooltipContent>
            </Tooltip>
          )}
          <div className="ticks">
            {[1, 0.75, 0.5, 0.25, 0].map((i) => (
              <span key={i}>{i ? "-" + period * i + "s" : "现在"}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="totals">
        <div>
          <ArrowDown />
          累计下载 <b>{format(s.download)}</b>
        </div>
        <div>
          <ArrowUp />
          累计上传 <b>{format(s.upload)}</b>
        </div>
      </div>
    </Card>
  );
}
function Quick() {
  const { s, api, busy, notify, go } = useShell();
  const [ask, setAsk] = useState(false);
  return (
    <Card className="panel quick">
      <CardHeader className="panel-head">
        <CardTitle>
          <h2>
            <SlidersHorizontal />
            快捷控制
          </h2>
        </CardTitle>
        <CardAction>
          <IconButton label="前往应用设置" onClick={() => go("settings")}>
            <Settings2 />
          </IconButton>
        </CardAction>
      </CardHeader>
      <div className="switchrow">
        <Globe2 />
        系统代理
        <Toggle
          label="系统代理"
          on={s.system}
          disabled={busy || !s.running}
          change={(on) =>
            api(
              { type: "system", on },
              on ? "系统代理已开启" : "已恢复原系统代理",
            )
          }
        />
      </div>
      <div className="switchrow">
        <Network />
        虚拟网卡 <Badge variant="secondary">TUN</Badge>
        <Toggle
          label="虚拟网卡"
          on={s.tun}
          disabled={busy || !s.running}
          change={(on) => (on ? setAsk(true) : api({ type: "tun", on: false }))}
        />
      </div>
      {ask && <TunConfirm close={() => setAsk(false)} />}
      <div className="switchrow">
        <Waypoints />
        混合端口 <span className="spacer" />
        <code>{s.port}</code>
        <IconButton
          label="复制代理地址"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText("127.0.0.1:" + s.port);
              notify("已复制代理地址");
            } catch {
              notify("复制失败，请在设置中手动复制", true);
            }
          }}
        >
          <Copy />
        </IconButton>
      </div>
      <Button
        variant="ghost"
        className="switchrow linkrow"
        onClick={() => go("connections")}
      >
        <Cable />
        活动连接<b>{s.count}</b>
        <ChevronRight />
      </Button>
      <div className="switchrow">
        <MemoryStick />
        内存占用
        {s.memory ? (
          <b>{format(s.memory)}</b>
        ) : s.running ? (
          <Skeleton className="sampling" aria-label="采样中" />
        ) : (
          <b>—</b>
        )}
      </div>
    </Card>
  );
}
import { Modal } from "./ui";
function TunConfirm({ close }: { close: () => void }) {
  const { api, busy, s } = useShell();
  return (
    <Modal title="开启虚拟网卡" open close={() => !busy && close()}>
      <p>TUN 会更改系统路由，接管不遵循系统代理的应用流量。</p>
      {s.tunNeedsApproval ? (
        <p>
          请在 Windows 授权窗口中允许逐科流光启动内置内核。主窗口仍使用普通权限。
          开启和关闭 TUN 时连接会短暂中断，取消授权不影响当前连接。
        </p>
      ) : (
        <p>需要网络管理权限和可用的虚拟网卡驱动。</p>
      )}
      <footer>
        <Button variant="outline" disabled={busy} onClick={close}>
          取消
        </Button>
        <Button
          disabled={busy}
          onClick={async () => {
            if (await api({ type: "tun", on: true })) close();
          }}
        >
          {busy ? "正在开启…" : s.tunNeedsApproval ? "授权并开启" : "确认开启"}
        </Button>
      </footer>
    </Modal>
  );
}
export function Home({ samples }: { samples: Sample[] }) {
  const { s, proxies, go, api, busy } = useShell();
  const [prefs] = usePref("layout", layout),
    [ip] = usePref<Result | null>("test-ip", null),
    [tests] = usePref<Record<string, Result>>("test-results", {});
  const order = cardOrder(prefs);
  const position = (key: string) => ({ order: order.indexOf(key) });
  const last = Object.values(tests).sort((a, b) => b.at - a.at)[0];
  const group = groupsOf(proxies, s.mode)[0];
  const profile = s.profiles.find((p) => p.id === s.active);
  const power = (
    <Button
      variant="ghost"
      className="power"
      aria-label={s.running ? "停止内核" : "启动内核"}
      disabled={busy}
      onClick={
        s.running && (s.system || s.tun)
          ? undefined
          : () => api({ type: s.running ? "stop" : "start" })
      }
    >
      {busy ? <Spinner /> : <Power />}
    </Button>
  );
  return (
    <div
      className={
        "dashboard" +
        (prefs.profile || prefs.machine || prefs.tests ? " extended" : "")
      }
    >
      <Card
        style={position("banner")}
        className={"banner " + (s.running ? "" : "off")}
      >
        <div className="orbit">
          <img className="globe" src={globe} alt="" />
        </div>
        <div className="statusBlock">
          {s.running && (s.system || s.tun) ? (
            <Confirm
              title="停止内核"
              action={() => api({ type: "stop" })}
              button="停止"
              trigger={power}
            >
              当前连接会断开，逐科流光将恢复系统代理设置。
            </Confirm>
          ) : (
            power
          )}
          <div>
            <h2>
              {s.running ? "内核运行中" : busy ? "正在启动" : "内核已停止"}
            </h2>
            <span>
              <Clock3 />
              {s.running ? "已运行 " + duration(s.uptime) : "点击电源按钮启动"}
            </span>
          </div>
        </div>
        <div className="mode">
          <span>代理模式</span>
          <Segments
            label="代理模式"
            value={s.mode}
            items={modes}
            disabled={busy}
            change={(mode) => api({ type: "mode", mode })}
          />
        </div>
      </Card>
      {(prefs.charts || prefs.quick) && (
        <div
          className="monitor"
          style={{
            ...position("monitor"),
            ...(prefs.charts && prefs.quick
              ? {}
              : { gridTemplateColumns: "1fr" }),
          }}
        >
          {prefs.charts && <Traffic samples={samples} />}
          {prefs.quick && <Quick />}
        </div>
      )}
      {prefs.route && (
        <Card className="panel route" style={position("route")}>
          <Button variant="ghost" onClick={() => go("profiles")}>
            <i>
              <FolderOpen />
            </i>
            <div>
              <small>当前配置</small>
              <b>{profile?.name || "未选择"}</b>
            </div>
            <ChevronRight />
          </Button>
          <Separator orientation="vertical" className="routeLine" />
          <Button variant="ghost" onClick={() => go("nodes")}>
            <i>
              <Layers3 />
            </i>
            <div>
              <small>
                {s.mode === "direct" ? "代理模式" : group?.name || "当前节点"}
              </small>
              <b>
                {s.running
                  ? s.mode === "direct"
                    ? "全部直连"
                    : group?.now || "暂无节点"
                  : "内核未启动"}
              </b>
            </div>
            <ChevronRight />
          </Button>
          <ImportButton>
            <Plus />
            导入配置
          </ImportButton>
        </Card>
      )}
      {prefs.machine && (
        <div style={position("machine")}>
          <SystemCard />
        </div>
      )}
      {prefs.profile && (
        <div style={position("profile")}>
          <ProfileCard profile={profile} />
        </div>
      )}
      {prefs.tests && (
        <Button
          variant="ghost"
          style={position("tests")}
          className="row panel sheet test-summary"
          onClick={() => go("tests")}
        >
          <Globe2 />
          <span>出口 · {ip?.location?.ip ?? "未查询"}</span>
          <span>
            {last
              ? last.site + " · " + (last.code ? last.ms + " ms" : "连接失败")
              : "网络测试"}
          </span>
          <ChevronRight />
        </Button>
      )}
    </div>
  );
}
