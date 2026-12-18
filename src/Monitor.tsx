import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "@/components/ui/collapsible";
import { Badge } from "@/components/ui/badge";
import { ChevronDown } from "lucide-react";
import { Choice } from "./ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useState, useEffect } from "react";
import {
  ArrowUp,
  Pause,
  Play,
  SlidersHorizontal,
  X,
  Copy,
  ListPlus,
} from "lucide-react";
import {
  useShell,
  SearchBox,
  Segments,
  Modal,
  IconButton,
  Empty,
  Stopped,
  Confirm,
} from "./ui";
import { run, format, type Rule } from "./client";
import { snapshot, forget, type Link } from "./connections";
import { usePref } from "./prefs";
import { Providers } from "./Providers";
import { ImportRules } from "./Interchange";
import { QuickRules } from "./QuickRules";

type Kind = "connections" | "rules" | "logs";
const hints = {
  connections: "搜索域名、进程或节点",
  rules: "搜索规则或策略",
  logs: "搜索日志",
};
const labels = {
  host: "目标",
  process: "进程",
  protocol: "协议",
  target: "目标地址",
  executable: "进程路径",
  source: "来源",
  route: "策略",
  rule: "规则",
  down: "下行速率",
  up: "上行速率",
  download: "下载",
  upload: "上传",
  start: "建立时间",
  end: "结束时间",
};
type Key = keyof typeof labels;
function row(link: Link) {
  const {
    metadata: m,
    chains,
    rule,
    download,
    upload,
    down,
    up,
    start,
    end,
  } = link;
  return {
    host: (m.host || m.destinationIP) + ":" + m.destinationPort,
    process: m.process || m.network,
    protocol: m.network?.toUpperCase() || "—",
    target: [m.destinationIP, m.destinationPort].filter(Boolean).join(":"),
    executable: m.processPath || "—",
    source: [m.sourceIP, m.sourcePort].filter(Boolean).join(":"),
    route: chains?.join(" → ") || "DIRECT",
    rule,
    download,
    upload,
    down,
    up,
    start: Date.parse(start ?? "") || 0,
    end: end ?? 0,
  };
}
function cell(c: Link, k: Key) {
  const v = row(c)[k];
  if (typeof v === "string") return v || "—";
  if (k === "start" || k === "end")
    return v ? new Date(v).toLocaleTimeString() : "—";
  return format(v) + (k === "down" || k === "up" ? "/s" : "");
}
export function Monitor({ kind }: { kind: Kind }) {
  const { s, api, notify } = useShell();
  const [q, set] = useState(""),
    [paused, pause] = useState(false),
    [limit, more] = useState(100),
    [version, reload] = useState(0);
  const [links, read] = useState<Link[]>([]),
    [rules, load] = useState<Rule[]>([]),
    [logs, log] = useState<string[]>([]);
  const [journal, source] = useState(false);
  const [level, filter] = useState(""),
    [reverse, order] = useState(false),
    [tab, select] = useState<"live" | "closed">("live");
  const [preferences] = usePref<{ historySize?: string }>("layout", {});
  const [columns, config] = usePref<Key[]>("connection-columns", [
    "host",
    "process",
    "route",
    "down",
    "up",
    "download",
    "upload",
  ]);
  const [panel, open] = useState(""),
    [detail, view] = useState<Link>(),
    [key, sort] = useState<Key>("start"),
    [desc, toggle] = useState(true);
  const history = tab === "closed",
    con = kind === "connections";
  useEffect(() => {
    if (con && !paused) read(snapshot(history));
  }, [s, con, history, paused, version]);
  useEffect(() => {
    if (con || paused || (!s.running && kind !== "logs")) return;
    let stale = false,
      timer = 0;
    async function pull() {
      try {
        if (kind === "logs") {
          const lines = await run<string[]>(
            journal
              ? { type: "manage", request: { op: "journal", clear: false } }
              : { type: kind },
          );
          if (!stale) log(lines);
        } else {
          const data = await run<{ rules: Rule[] }>({ type: kind });
          if (!stale) load(data.rules ?? []);
        }
      } catch (e) {
        if (!stale) notify(String(e), true);
      }
      if (!stale && kind === "logs") timer = window.setTimeout(pull, 1500);
    }
    pull();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [
    journal,
    kind,
    paused,
    version,
    s.running,
    s.active,
    s.revision,
    notify,
    con,
  ]);
  if (!s.running && kind === "rules") return <Stopped />;
  const matches = (v: string) =>
    v.toLowerCase().includes(q.trim().toLowerCase());
  const list = links
    .filter((c) => !q || matches(JSON.stringify(c)))
    .sort((a, b) => {
      const x = row(a)[key],
        y = row(b)[key];
      return (
        (desc ? -1 : 1) *
        (typeof x === "number" ? x - Number(y) : x.localeCompare(String(y)))
      );
    });
  const rows = rules.filter((r) =>
    matches([r.type, r.payload, r.proxy].join(" ")),
  );
  const lines = logs.filter(
    (l) => matches(l) && (!level || l.includes("level=" + level)),
  );
  if (reverse) lines.reverse();
  const count = con
    ? list.length
    : kind === "logs"
      ? lines.length
      : rows.length;
  async function clear(id?: string) {
    if (history) {
      forget();
      read([]);
      return true;
    }
    const ok = await api(
      kind === "logs"
        ? journal
          ? { type: "manage", request: { op: "journal", clear: true } }
          : { type: "clear" }
        : { type: "disconnect", id },
    );
    if (ok) {
      pause(false);
      reload((n) => n + 1);
    }
    return ok;
  }
  function showRule(c?: Link) {
    view(c);
    open("rules");
  }
  const clearText = con ? (history ? "清除历史" : "断开全部") : "清空日志";
  return (
    <div className="stack">
      <div className="toolbar monitor-tools" data-section={kind}>
        <SearchBox
          hint={hints[kind]}
          value={q}
          change={(v) => {
            set(v);
            more(100);
          }}
        />
        <small>共 {count} 条</small>
        <div className="monitor-actions">
          {con && (
            <>
              <Segments
                label="连接状态"
                value={tab}
                items={[
                  ["live", "活跃"],
                  ["closed", "已关闭"],
                ]}
                change={(v) => {
                  select(v);
                  pause(false);
                }}
              />
              <IconButton label="设置列" onClick={() => open("cols")}>
                <SlidersHorizontal />
              </IconButton>
            </>
          )}
          {kind === "rules" ? (
            <>
              <ImportRules />
              <Providers kind="rules" />
              <Button onClick={() => showRule()}>
                <ListPlus />
                快捷规则
              </Button>
            </>
          ) : (
            <>
              {kind === "logs" && (
                <>
                  <Segments
                    label="日志来源"
                    value={journal ? "app" : "core"}
                    items={[
                      ["core", "内核"],
                      ["app", "应用"],
                    ]}
                    change={(k) => {
                      pause(false);
                      log([]);
                      source(k === "app");
                    }}
                  />
                  <Choice
                    label="过滤级别"
                    value={level || "all"}
                    change={(v) => filter(v === "all" ? "" : v)}
                    items={[
                      ["all", "全部级别"],
                      "debug",
                      "info",
                      "warning",
                      "error",
                      "fatal",
                    ]}
                  />
                  <Button variant="outline" onClick={() => order(!reverse)}>
                    {reverse ? "最早优先" : "最新优先"}
                  </Button>
                  <IconButton
                    label="复制筛选日志"
                    disabled={!lines.length}
                    onClick={() =>
                      navigator.clipboard
                        .writeText(lines.join("\n"))
                        .then(() => notify("已复制日志"))
                        .catch(() => notify("剪贴板不可用", true))
                    }
                  >
                    <Copy />
                  </IconButton>
                </>
              )}
              {!history && (
                <Button variant="outline" onClick={() => pause(!paused)}>
                  {paused ? (
                    <>
                      <Play />
                      继续
                    </>
                  ) : (
                    <>
                      <Pause />
                      暂停
                    </>
                  )}
                </Button>
              )}
              <Confirm
                danger
                title={clearText}
                action={() => clear()}
                button="确定"
                trigger={
                  <Button
                    variant="outline"
                    disabled={!(con ? links : logs).length}
                  >
                    {clearText}
                  </Button>
                }
              >
                {con && !history
                  ? "将断开所有活动连接，包括筛选结果以外的连接。"
                  : journal
                    ? "清除当前和上一份应用日志文件。"
                    : "清除本次会话中的全部记录，包括筛选结果以外的内容。"}
              </Confirm>
            </>
          )}
        </div>
      </div>
      {history && (
        <small>
          保留当前会话最近 {preferences.historySize ?? 300}{" "}
          条采样到的关闭记录，每秒采样可能遗漏短连接。
        </small>
      )}
      <Card className="panel tablewrap">
        {!count ? (
          <Empty text={q ? "没有匹配的记录" : "暂无记录"} />
        ) : con ? (
          <Table className="connections">
            <TableHeader>
              <TableRow>
                {columns.map((k) => (
                  <TableHead
                    key={k}
                    aria-sort={
                      key === k
                        ? desc
                          ? "descending"
                          : "ascending"
                        : undefined
                    }
                  >
                    <Button
                      variant="ghost"
                      onClick={() => {
                        sort(k);
                        toggle(key === k ? !desc : true);
                      }}
                    >
                      {labels[k]} {key === k && (desc ? "↓" : "↑")}
                    </Button>
                  </TableHead>
                ))}
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.slice(0, limit).map((c) => (
                <TableRow key={c.id}>
                  {columns.map((k, i) => (
                    <TableCell key={k} data-column={k} data-label={labels[k]}>
                      {!i ? (
                        <Button
                          variant="link"
                          className="textlink"
                          onClick={() => {
                            view(c);
                            open("detail");
                          }}
                        >
                          {cell(c, k)}
                        </Button>
                      ) : (
                        cell(c, k)
                      )}
                    </TableCell>
                  ))}
                  <TableCell>
                    <div className="row nowrap">
                      <IconButton label="创建规则" onClick={() => showRule(c)}>
                        <ListPlus />
                      </IconButton>
                      {!history && (
                        <IconButton
                          label="断开连接"
                          onClick={() => clear(c.id)}
                        >
                          <X />
                        </IconButton>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : kind === "rules" ? (
          <Table className="rules">
            <TableHeader>
              <TableRow>
                <TableHead>类型</TableHead>
                <TableHead>匹配内容</TableHead>
                <TableHead>策略</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, limit).map((r, i) => (
                <TableRow key={i}>
                  <TableCell>
                    <Badge variant="secondary">{r.type}</Badge>
                  </TableCell>
                  <TableCell>{r.payload || "其余流量"}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="strategy">
                      {r.proxy}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className="logs">
            {lines.slice(0, limit).map((l, i) => (
              <code
                key={i}
                className={/level=(error|fatal)/.test(l) ? "err" : ""}
              >
                {l}
              </code>
            ))}
          </div>
        )}
        {count > limit && (
          <Button
            variant="outline"
            className="load"
            onClick={() => more(limit + 200)}
          >
            加载更多
          </Button>
        )}
      </Card>
      <Modal title="连接详情" open={panel === "detail"} close={() => open("")}>
        <div className="wide stack">
          {detail && (
            <>
              <dl className="details-grid selectable">
                {(
                  [
                    "host",
                    "protocol",
                    "target",
                    "executable",
                    "process",
                    "source",
                    "route",
                    "rule",
                    "start",
                    "download",
                    "upload",
                  ] as const
                ).map((k) => (
                  <div key={k}>
                    <dt>{labels[k]}</dt>
                    <dd>{cell(detail, k)}</dd>
                  </div>
                ))}
              </dl>
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm" className="json-toggle">
                    <ChevronDown />
                    原始连接数据
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <pre className="console">
                    {JSON.stringify(detail, null, 2)}
                  </pre>
                </CollapsibleContent>
              </Collapsible>
            </>
          )}
          <Button onClick={() => showRule(detail)}>创建规则</Button>
        </div>
      </Modal>
      <Modal
        title="列显示与顺序"
        open={panel === "cols"}
        close={() => open("")}
      >
        <div className="stack">
          {Array.from(
            new Set([...columns, ...(Object.keys(labels) as Key[])]),
          ).map((k, i) => (
            <div className="row" key={k}>
              <Label className="checkline">
                <Checkbox
                  checked={columns.includes(k)}
                  disabled={columns.includes(k) && columns.length === 1}
                  onCheckedChange={(e) =>
                    config(
                      e === true
                        ? [...columns, k]
                        : columns.filter((v) => v !== k),
                    )
                  }
                />
                {labels[k]}
              </Label>
              <span className="spacer" />
              {i > 0 && i < columns.length && (
                <IconButton
                  label={"上移" + labels[k]}
                  onClick={() => {
                    const next = columns.slice();
                    next.splice(i - 1, 0, ...next.splice(i, 1));
                    config(next);
                  }}
                >
                  <ArrowUp />
                </IconButton>
              )}
            </div>
          ))}
        </div>
      </Modal>
      {panel === "rules" && (
        <QuickRules
          link={detail}
          close={() => {
            open("");
            reload((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}
