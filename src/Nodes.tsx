import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { FieldGroup } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert } from "@/components/ui/alert";
import { useState, useEffect, useEffectEvent } from "react";
import {
  Check,
  Gauge,
  ArrowDownWideNarrow,
  Network,
  Layers,
  Plus,
} from "lucide-react";
import { Providers } from "./Providers";
import { ProfileEditor } from "./ProfileEditor";
import { usePref } from "./prefs";
import { modes } from "./client";
import { SlidersHorizontal, Link2 } from "lucide-react";
import { Modal, Segments, Empty, SearchBox, Stopped, useShell } from "./ui";
import { groupsOf, run } from "./client";
import { ImportButton } from "./Profiles";
export function Nodes() {
  const { s, api, proxies, busy, notify, refresh } = useShell();
  const [q, set] = useState(""),
    [chosen, choose] = useState(""),
    [sorted, sort] = useState(false),
    [testing, test] = useState("");
  const [options, config] = usePref("node-options", {
    url: "https://www.gstatic.com/generate_204",
    timeout: 5000,
    interval: 0,
    columns: 0,
    disconnect: false,
    linked: false,
  });
  const [panel, open] = useState("");
  const groups = groupsOf(proxies, s.mode);
  const group = groups.find((g) => g.name === chosen) ?? groups[0];
  const auto = useEffectEvent(() => {
    if (group && !testing && s.running) void measure(group.name, true);
  });
  useEffect(() => {
    if (!s.delayPlan && options.interval >= 30) {
      const timer = setInterval(auto, options.interval * 1000);
      return () => clearInterval(timer);
    }
  }, [options.interval, group?.name, !!s.delayPlan]);
  if (!s.running) return <Stopped />;
  if (!group)
    return (
      <Card className="panel">
        <Empty text="当前配置没有策略组">
          <ImportButton>
            <Plus />
            导入配置
          </ImportButton>
        </Empty>
      </Card>
    );
  const latency = (name: string) => proxies[name]?.history?.at(-1)?.delay ?? 0;
  const list = (group.all ?? []).filter((n) =>
    n.toLowerCase().includes(q.toLowerCase()),
  );
  if (sorted)
    list.sort((a, b) => (latency(a) || Infinity) - (latency(b) || Infinity));
  async function measure(name: string, all: boolean) {
    test(name);
    try {
      const result = await run<{ delay?: number }>({
        type: "delay",
        group: all,
        url: options.url,
        timeout: options.timeout,
        name,
      });
      notify(all ? "策略组延迟测试完成" : name + " · " + result.delay + " ms");
    } catch {
      notify("测试超时或当前节点不可用", true);
    } finally {
      test("");
      await refresh();
    }
  }
  return (
    <div className="stack nodes-page">
      <Card className="panel node-tools">
        <div className="toolbar">
          <SearchBox value={q} change={set} hint="搜索节点" />
          <span className="spacer" />
          <Button
            variant="outline"
            aria-pressed={sorted}
            onClick={() => sort(!sorted)}
          >
            <ArrowDownWideNarrow />
            {sorted ? "恢复原序" : "按延迟排序"}
          </Button>
          <Button
            disabled={!!testing}
            onClick={() => measure(group.name, true)}
          >
            {testing ? <Spinner /> : <Gauge />}
            {testing ? "测试中…" : "测试延迟"}
          </Button>
        </div>
        <div className="row">
          <Segments
            label="代理模式"
            items={modes}
            value={s.mode}
            disabled={busy}
            change={(mode) => api({ type: "mode", mode })}
          />
          <span className="spacer" />
          <Providers kind="proxies" />
          <Button variant="outline" onClick={() => open("chain")}>
            <Link2 />
            {s.profiles.find((p) => p.id === s.active)?.chain
              ? "代理链 · 已接通"
              : "代理链"}
          </Button>
          <Button variant="outline" onClick={() => open("settings")}>
            <SlidersHorizontal />
            偏好
          </Button>
        </div>
      </Card>
      {panel === "chain" && (
        <ProfileEditor id={s.active} initial="chain" close={() => open("")} />
      )}
      <Modal
        title="节点偏好"
        open={panel === "settings"}
        close={() => open("")}
      >
        <div className="stack">
          <Label>
            测速地址
            <Input
              type="url"
              value={options.url}
              onChange={(e) => config({ ...options, url: e.target.value })}
            />
          </Label>
          <FieldGroup className="formgrid">
            {(
              [
                ["timeout", "超时（毫秒）"],
                ["interval", "自动测试间隔（秒）"],
                ["columns", "每行节点数"],
              ] as const
            ).map(([k, title]) => (
              <Label key={k}>
                {title}
                <Input
                  type="number"
                  min={0}
                  max={k === "columns" ? 6 : 30000}
                  value={options[k]}
                  onChange={(e) =>
                    config({
                      ...options,
                      [k]: Math.max(
                        0,
                        Math.min(+e.target.max, +e.target.value),
                      ),
                    })
                  }
                />
              </Label>
            ))}
          </FieldGroup>
          <small>
            超时 500–30000 毫秒。间隔至少 30 秒，0 关闭页面测速。列数 0 自动。
          </small>
          <div className="row">
            <div className="grow">
              <strong>后台定时测速</strong>
              <p className="muted">
                {s.delayPlan
                  ? s.delayPlan.group + " · 每 " + s.delayPlan.seconds + " 秒"
                  : "当前策略组 · " + group.name}
              </p>
            </div>
            <span className="spacer" />
            <Button
              variant="outline"
              disabled={
                busy ||
                (!s.delayPlan &&
                  (options.interval < 30 ||
                    options.timeout < 500 ||
                    !options.url.trim()))
              }
              onClick={() =>
                api(
                  {
                    type: "manage",
                    request: {
                      op: "scheduleDelay",
                      group: group.name,
                      url: options.url,
                      timeout: options.timeout,
                      seconds: s.delayPlan ? 0 : options.interval,
                    },
                  },
                  s.delayPlan ? "后台测速已停止" : "后台测速已开启",
                )
              }
            >
              {s.delayPlan ? "停止后台测速" : "开启后台测速"}
            </Button>
          </div>
          <small>
            默认只在本页测速。开启后台测速后，按开启时的参数测试所选组，离开页面或关闭窗口后仍生效。停止内核、切换配置或退出应用会结束任务。
          </small>
          <Label className="checkline">
            <Checkbox
              checked={options.disconnect}
              onCheckedChange={(e) =>
                config({ ...options, disconnect: e === true })
              }
            />
            切换节点后断开全部连接
          </Label>
          <Label className="checkline">
            <Checkbox
              checked={options.linked}
              onCheckedChange={(e) =>
                config({ ...options, linked: e === true })
              }
            />
            联动所有包含同名节点的手动选择组
          </Label>
        </div>
      </Modal>
      <Tabs
        value={group.name}
        onValueChange={(v) => {
          choose(v);
          set("");
        }}
      >
        <TabsList className="groupTabs" aria-label="策略组">
          {groups.map((g) => (
            <TabsTrigger key={g.name} value={g.name}>
              <span className="group-name">{g.name}</span>
              <Badge variant="secondary">{g.all?.length}</Badge>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={group.name} className="stack groupBody">
          {s.active === "local" ? (
            <Alert className="notice">
              <Network />
              内置配置仅提供直连，导入订阅后可选择远程节点。
              <ImportButton>
                <Plus />
                导入配置
              </ImportButton>
            </Alert>
          ) : s.mode === "direct" ? (
            <Alert className="notice">
              当前为直连模式，所选节点会在切换模式后生效。
            </Alert>
          ) : null}
          {group.type !== "Selector" && (
            <div className="row">
              <small>
                自动策略组 · {group.type}{" "}
                {group.fixed && "· 已固定 " + group.fixed}
              </small>
              {["URLTest", "Fallback"].includes(group.type) && (
                <Button
                  variant="outline"
                  onClick={() =>
                    api(
                      {
                        type: "manage",
                        request: { op: "unfix", group: group.name },
                      },
                      "已恢复自动选择",
                    )
                  }
                >
                  取消固定
                </Button>
              )}
            </div>
          )}
          <div
            className="nodeGrid"
            style={
              options.columns
                ? {
                    gridTemplateColumns:
                      "repeat(auto-fit,minmax(min(100%, max(185px, calc((100% + 12px) / " +
                      options.columns +
                      " - 12px))),1fr))",
                  }
                : undefined
            }
          >
            {list.map((n) => {
              const node = proxies[n],
                ms = latency(n),
                selected = group.now === n;
              return (
                <Card
                  className={"node panel " + (selected ? "current" : "")}
                  key={n}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        className="pick"
                        disabled={
                          busy ||
                          !["Selector", "URLTest", "Fallback"].includes(
                            group.type,
                          )
                        }
                        aria-pressed={selected}
                        onClick={async () => {
                          if (
                            !(await api(
                              { type: "select", group: group.name, name: n },
                              "已选择 " + n,
                            ))
                          )
                            return;
                          if (options.linked)
                            for (const g of groups)
                              if (
                                g !== group &&
                                g.type === "Selector" &&
                                g.all?.includes(n) &&
                                g.now !== n
                              )
                                await api({
                                  type: "select",
                                  group: g.name,
                                  name: n,
                                });
                          if (options.disconnect)
                            await api({ type: "disconnect" });
                        }}
                      >
                        <span className="nodeGlyph">
                          {node?.all ? <Layers /> : <Network />}
                        </span>
                        <b>{n}</b>
                        <small>{node?.type ?? "内置"}</small>
                        {selected && (
                          <Badge className="nodeCheck" aria-label="已选">
                            <Check />
                          </Badge>
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent sideOffset={4}>
                      {n} · {node?.type ?? "内置"}
                    </TooltipContent>
                  </Tooltip>
                  <Button
                    variant="ghost"
                    className="latency"
                    data-speed={
                      ms
                        ? ms < 100
                          ? "fast"
                          : ms < 250
                            ? "moderate"
                            : "slow"
                        : "unknown"
                    }
                    size="xs"
                    aria-label={"测试延迟 · " + n}
                    disabled={!!testing}
                    onClick={() => measure(n, false)}
                  >
                    {ms > 0 && (
                      <span className="bars" aria-hidden>
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>
                    )}
                    {testing === n
                      ? "测试中"
                      : ms
                        ? ms + " ms"
                        : node?.alive === false
                          ? "超时"
                          : "测速"}
                  </Button>
                </Card>
              );
            })}
          </div>
          {!list.length && <Empty text="没有匹配的节点" />}
        </TabsContent>
      </Tabs>
    </div>
  );
}
