import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { ImportInfo, pickText } from "./Interchange";
import { Button } from "@/components/ui/button";
import { ValidatedForm } from "./ui";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type ReactNode } from "react";
import {
  Check,
  FileText,
  CloudDownload,
  Plus,
  RefreshCw,
  Trash2,
  FolderOpen,
} from "lucide-react";
import { Confirm, IconButton, Modal, Panels, useShell } from "./ui";
import { native, defaults, format, manage, type Download } from "./client";
import { DownloadFields, ProfileEditor, PreviewContent } from "./ProfileEditor";
import {
  ArrowUp,
  ArrowDown,
  Pencil,
  CodeXml,
  Settings2,
  CloudCog,
} from "lucide-react";

function SubscriptionUsage({ percent }: { percent: number }) {
  const amount = Math.min(100, Math.max(0, percent));
  return (
    <Progress
      className="usage"
      value={amount}
      aria-valuenow={amount}
      aria-label="订阅用量"
    />
  );
}
type Source = "url" | "file" | "text";
export function installLink(value: string) {
  try {
    const u = new URL(value.trim());
    if (
      !["clash:", "clash-verge:", "flux-desktop:", "whzhuke-clash:"].includes(u.protocol) ||
      u.hostname !== "install-config"
    )
      return;
    const url = u.searchParams.get("url") ?? "";
    const target = new URL(url);
    if (!["https:", "http:"].includes(target.protocol)) return;
    return {
      url,
      name: (u.searchParams.get("name") || target.hostname).slice(0, 64),
    };
  } catch {
    return;
  }
}
export function IncomingProfile() {
  const { notify } = useShell();
  const [pending, set] = useState<ReturnType<typeof installLink>>();
  useEffect(() => {
    if (!native) return;
    async function check() {
      const value = await invoke<string | null>("desktop", {
        cmd: { op: "incoming" },
      });
      if (value) {
        const result = installLink(value);
        if (result) set(result);
        else notify("无效的配置导入链接", true);
      }
    }
    const unlisten = listen("incoming-profile", check);
    void check().catch((e) => notify(String(e), true));
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [notify]);
  return pending ? (
    <ImportButton initial={pending} dismiss={() => set(undefined)} />
  ) : null;
}
export function ImportButton({
  children,
  initial,
  dismiss,
}: {
  children?: ReactNode;
  initial?: { name: string; url: string };
  dismiss?: () => void;
}) {
  const { api, busy, go, notify } = useShell();
  const [open, show] = useState(!!initial);
  const [options, setOptions] = useState<Download>(defaults);
  const [source, set] = useState<Source>("url");
  const [name, title] = useState(initial?.name ?? ""),
    [url, address] = useState(initial?.url ?? ""),
    [yaml, edit] = useState("");
  const [filename, file] = useState("");
  const [only, extract] = useState(false);
  const [fileContent, read] = useState("");
  function close() {
    dismiss?.();
    show(false);
    title("");
    address("");
    edit("");
    setOptions(defaults);
    file("");
    read("");
    extract(false);
    set("url");
  }
  return (
    <>
      {!initial && <Button onClick={() => show(true)}>{children}</Button>}
      <Modal
        title="导入配置"
        open={open}
        close={() => {
          if (!busy) close();
        }}
      >
        <ValidatedForm
          className="profile-import"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await api(
              {
                type: "import",
                options: {
                  ...(source === "url" ? options : defaults),
                  nodesOnly: only,
                },
                name: name.trim(),
                url: source === "url" ? url.trim() : undefined,
                yaml:
                  source === "text"
                    ? yaml
                    : source === "file"
                      ? fileContent
                      : undefined,
              },
              "导入成功，请选择要使用的配置",
            );
            if (ok) {
              close();
              go("profiles");
            }
          }}
        >
          <Panels
            label="导入方式"
            items={[
              ["url", "订阅链接"],
              ["file", "本地文件"],
              ["text", "粘贴 YAML / 节点"],
            ]}
            value={source}
            change={set}
          >
            <Label>
              配置名称
              <Input
                required
                data-initial-focus
                placeholder="例如，工作网络"
                maxLength={64}
                value={name}
                onChange={(e) => title(e.target.value)}
              />
            </Label>
            {source === "url" ? (
              <Label>
                订阅地址
                <Input
                  type="url"
                  required
                  autoComplete="off"
                  placeholder="https://"
                  value={url}
                  onChange={(e) => {
                    const text = e.target.value;
                    if (
                      /^(ssr?|vmess|vless|trojan|hy2?|hysteria2?|tuic|anytls|socks5?):\/\//i.test(
                        text.trim(),
                      )
                    ) {
                      set("text");
                      edit(text);
                      if (!name) title("分享节点");
                      return;
                    }
                    const result = installLink(text);
                    address(result?.url ?? text);
                    if (result && !name) title(result.name);
                  }}
                />
              </Label>
            ) : source === "text" ? (
              <Label>
                配置内容
                <Textarea
                  rows={5}
                  spellCheck={false}
                  required
                  value={yaml}
                  placeholder="粘贴配置、Base64 订阅或节点分享链接，每行一个"
                  onChange={(e) => edit(e.target.value)}
                />
              </Label>
            ) : (
              <div className="row">
                <Button
                  variant="outline"
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await pickText(false);
                      if (r) {
                        file(r.name);
                        read(r.text);
                        if (!name || name === filename)
                          title(r.name.slice(0, 64));
                      }
                    } catch (e) {
                      notify(String(e), true);
                    }
                  }}
                >
                  <FolderOpen />
                  选择文件
                </Button>
                <small>{filename || "UTF-8 文本 · 最大 8 MiB"}</small>
              </div>
            )}
            {source !== "file" && (
              <div className="row">
                <Button
                  variant="link"
                  type="button"
                  className="textlink"
                  onClick={async () => {
                    try {
                      const text = (
                        await navigator.clipboard.readText()
                      ).trim();
                      const result = installLink(text);
                      if (
                        result ||
                        (/^https?:\/\//i.test(text) &&
                          !/[\r\n]/.test(text) &&
                          !/^https?:\/\/[^/]*@/i.test(text))
                      ) {
                        set("url");
                        address(result?.url ?? text);
                        if (!name)
                          title(result?.name ?? new URL(text).hostname);
                      } else {
                        set("text");
                        edit(text);
                        if (!name) title("导入配置");
                      }
                    } catch {
                      notify("无法读取剪贴板，请在输入框中粘贴", true);
                    }
                  }}
                >
                  从剪贴板填入
                </Button>
                {source === "text" && (
                  <Button
                    variant="link"
                    type="button"
                    disabled={!!yaml}
                    className="textlink"
                    onClick={() => edit("rules:\n  - MATCH,DIRECT\n")}
                  >
                    新建直连模板
                  </Button>
                )}
              </div>
            )}
            <ImportInfo
              text={
                source === "text" ? yaml : source === "file" ? fileContent : ""
              }
              only={only}
              extract={extract}
            />
            {source === "url" && (
              <Accordion type="single" collapsible>
                <AccordionItem value="download">
                  <AccordionTrigger>下载与自动更新</AccordionTrigger>
                  <AccordionContent>
                    <DownloadFields value={options} change={setOptions} />
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            )}
          </Panels>
          <small>
            {native
              ? "请只使用可信来源。订阅地址与配置保存在本机，导入后需手动启用。"
              : "浏览器演示不会读取文件或访问订阅，请勿填写真实凭据。"}
          </small>
          <footer>
            <Button
              variant="outline"
              type="button"
              disabled={busy}
              onClick={close}
            >
              取消
            </Button>
            <Button
              disabled={
                busy || !name.trim() || (source === "file" && !fileContent)
              }
            >
              {busy ? "正在校验…" : "导入配置"}
            </Button>
          </footer>
        </ValidatedForm>
      </Modal>
    </>
  );
}
export function Profiles() {
  const { s, busy, api, notify } = useShell();
  const [editing, setEdit] = useState(""),
    [batch, setBatch] = useState(false),
    [checked, select] = useState<string[]>([]);
  const [view, setView] = useState<{ yaml: string; logs: string[] }>();
  const enabled = s.profiles.filter(
    (p) => p.id !== "local" && p.id !== s.active,
  );
  const move = (i: number, to: number) => {
    const ids = s.profiles.map((p) => p.id);
    ids.splice(to, 0, ...ids.splice(i, 1));
    api({ type: "manage", request: { op: "reorder", ids } });
  };
  const open = async () => {
    try {
      setView(await manage({ op: "preview" }));
    } catch (e) {
      notify(String(e), true);
    }
  };
  return (
    <Card className="panel collection">
      <header>
        <h2>
          配置文件 <Badge variant="secondary">{s.profiles.length}</Badge>
        </h2>
        <div className="collection-tools">
          <IconButton label="查看运行配置" onClick={open}>
            <CodeXml />
          </IconButton>
          <IconButton label="全局扩展" onClick={() => setEdit("global")}>
            <Settings2 />
          </IconButton>
        </div>
        <div className="collection-actions">
          <Button
            variant="outline"
            disabled={busy || !s.profiles.some((p) => p.remote)}
            onClick={() =>
              api(
                { type: "manage", request: { op: "refreshAll" } },
                "订阅更新完成",
              )
            }
          >
            <RefreshCw />
            更新全部
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setBatch(!batch);
              select([]);
            }}
          >
            {batch ? "完成" : "批量操作"}
          </Button>
          <ImportButton>
            <Plus />
            导入配置
          </ImportButton>
        </div>
      </header>
      {editing && <ProfileEditor id={editing} close={() => setEdit("")} />}
      {view && (
        <Modal title="运行配置" open close={() => setView(undefined)}>
          <PreviewContent data={view} />
        </Modal>
      )}
      {batch && (
        <Alert className="notice">
          <Button
            variant="outline"
            onClick={() =>
              select(
                checked.length === enabled.length
                  ? []
                  : enabled.map((p) => p.id),
              )
            }
          >
            {checked.length === enabled.length ? "取消全选" : "全选"}
          </Button>
          已选择 {checked.length} 项
          <Confirm
            title="批量删除"
            danger
            button="删除"
            trigger={
              <Button variant="destructive" disabled={!checked.length || busy}>
                删除选中
              </Button>
            }
            action={async () => {
              const ok = await api({
                type: "manage",
                request: { op: "remove", ids: checked },
              });
              if (ok) select([]);
              return ok;
            }}
          >
            将从本机删除选中的 {checked.length} 份配置。
          </Confirm>
        </Alert>
      )}
      {s.profiles.map((p, index) => (
        <div
          key={p.id}
          className="profile"
          data-active={p.id === s.active}
          data-kind={p.remote ? "remote" : "local"}
        >
          {batch ? (
            <div className="sort-profile">
              <Checkbox
                aria-label={"选择 " + p.name}
                disabled={!enabled.includes(p)}
                checked={checked.includes(p.id)}
                onCheckedChange={() =>
                  select(
                    checked.includes(p.id)
                      ? checked.filter((v) => v !== p.id)
                      : [...checked, p.id],
                  )
                }
              />
              <IconButton
                label="上移"
                disabled={index === 0 || busy}
                onClick={() => move(index, index - 1)}
              >
                <ArrowUp />
              </IconButton>
              <IconButton
                label="下移"
                disabled={index === s.profiles.length - 1 || busy}
                onClick={() => move(index, index + 1)}
              >
                <ArrowDown />
              </IconButton>
            </div>
          ) : null}
          <div className="profile-info">
            <i>{p.remote ? <CloudDownload /> : <FileText />}</i>
            <div className="spacer">
              <b>{p.name}</b>
              {p.id === "local" ? (
                <small>内置配置 · 流量直接连接，不含远程节点</small>
              ) : (
                <small className="profile-meta">
                  <span>
                    {p.remote ? "远程订阅" : "本地配置"}
                    {p.format && " · " + p.format}
                  </span>
                  <span>
                    更新于{" "}
                    {new Date(p.updated * 1000).toLocaleString("zh-CN", {
                      hour12: false,
                    })}
                  </span>
                </small>
              )}
              {p.remote && p.usage && p.usage.total > 0 && (
                <SubscriptionUsage
                  percent={
                    (100 * (p.usage.download + p.usage.upload)) / p.usage.total
                  }
                />
              )}
              {p.remote &&
                p.usage &&
                (p.usage.total > 0 ||
                  p.usage.expire > 0 ||
                  p.usage.download > 0) && (
                  <small>
                    {format(p.usage.download + p.usage.upload)} /{" "}
                    {p.usage.total ? format(p.usage.total) : "未提供上限"}
                    {p.usage.expire > 0
                      ? " · " +
                        new Date(p.usage.expire * 1000).toLocaleDateString() +
                        " 到期"
                      : ""}
                  </small>
                )}
              {p.remote && (
                <small>
                  {p.next
                    ? "下次更新 " + new Date(p.next * 1000).toLocaleString()
                    : "自动更新已关闭"}
                </small>
              )}
              {p.failure && <small className="err">{p.failure}</small>}
            </div>
          </div>
          <div className="profile-actions">
            {s.active === p.id ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    aria-label="重新激活"
                    className="selected"
                    disabled={busy}
                    onClick={() =>
                      api({ type: "activate", id: p.id }, "已重新激活")
                    }
                  >
                    <Check />
                    使用中
                  </Button>
                </TooltipTrigger>
                <TooltipContent>重新激活</TooltipContent>
              </Tooltip>
            ) : (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  api({ type: "activate", id: p.id }, "已切换配置")
                }
              >
                使用配置
              </Button>
            )}
            {p.remote && (
              <IconButton
                label="更新订阅"
                disabled={busy}
                onClick={() => api({ type: "refresh", id: p.id }, "订阅已更新")}
              >
                <RefreshCw />
              </IconButton>
            )}
            {p.remote && (
              <IconButton
                label="通过内核更新"
                disabled={busy || !s.running}
                onClick={() =>
                  api(
                    { type: "refresh", id: p.id, route: "core" },
                    "已通过内核更新",
                  )
                }
              >
                <CloudCog />
              </IconButton>
            )}
            <IconButton
              label="编辑配置"
              disabled={busy}
              onClick={() => setEdit(p.id)}
            >
              <Pencil />
            </IconButton>
            {p.id !== "local" && (
              <Confirm
                title="删除配置"
                action={() => api({ type: "delete", id: p.id }, "配置已删除")}
                button="删除"
                danger
                trigger={
                  <IconButton
                    label={
                      s.active === p.id ? "请先切换配置再删除" : "删除配置"
                    }
                    disabled={busy || p.id === s.active}
                  >
                    <Trash2 />
                  </IconButton>
                }
              >
                将从本机删除「{p.name}」及其配置内容。
              </Confirm>
            )}
          </div>
        </div>
      ))}
    </Card>
  );
}
