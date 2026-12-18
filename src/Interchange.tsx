import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldGroup } from "@/components/ui/field";
import {
  Accordion,
  AccordionContent,
  AccordionTrigger,
  AccordionItem,
} from "@/components/ui/accordion";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  FileInput,
  FolderOpen,
  FileCheck2,
  BookOpen,
  ShieldAlert,
} from "lucide-react";
import { Modal, Choice, Panels, Confirm, useShell } from "./ui";
import { manage, groupsOf, type Editable } from "./client";
export const pickText = (rules: boolean) =>
  manage<{ name: string; text: string } | null>({ op: "readImport", rules });
type Summary = {
  format: string;
  nodes: number;
  groups: number;
  rules: number;
  providers: number;
};
const types = [
  [
    "Clash / Mihomo",
    "YAML · YML · JSON",
    "完整配置、节点列表、远程代理集合与规则集",
  ],
  [
    "通用订阅",
    "TXT · SUB · B64 · URI",
    "Base64、Base64URL、逐行链接。支持 SS、SSR、VMess、VLESS、Trojan、Hysteria、TUIC、AnyTLS、HTTP 和 SOCKS5",
  ],
  [
    "sing-box · Xray · V2Ray",
    "JSON · JSONC",
    "转换常用出站与路由。复杂配置可在应用设置中使用外接引擎",
  ],
  [
    "Surge · Loon · Quantumult X",
    "CONF · INI",
    "静态节点、部分策略组与本地规则，不导入脚本及重写",
  ],
  [
    "Shadowsocks · WireGuard",
    "JSON · CONF · WG",
    "SIP008 服务器列表、单 Peer 隧道",
  ],
  [
    "分流规则",
    "LIST · TXT · YAML · JSON · MRS · SRS",
    "在分流规则页导入域名、网段、Hosts 和路由。MRS 可在本地还原，读取 SRS 需先下载 sing-box",
  ],
];
export function ImportInfo({
  text,
  only,
  extract,
}: {
  text: string;
  only: boolean;
  extract: (v: boolean) => void;
}) {
  const [summary, set] = useState<Summary>(),
    [pending, wait] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    set(undefined);
    fail("");
    wait(!!text.trim());
    if (!text.trim()) return;
    const timer = setTimeout(() => {
      manage<Summary>({ op: "inspect", text, nodesOnly: only })
        .then((r) => {
          if (live) set(r);
        })
        .catch((e) => {
          if (live) fail(String(e));
        })
        .finally(() => {
          if (live) wait(false);
        });
    }, 320);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text, only]);
  return (
    <>
      {text.trim() && (
        <div className="format-scan" role="status" aria-live="polite">
          {pending ? (
            <>
              <Spinner />
              正在识别
            </>
          ) : error ? (
            <span className="err">{error}</span>
          ) : (
            summary && (
              <>
                <FileCheck2 />
                <Badge variant="secondary">{summary.format}</Badge>
                <small>
                  {summary.nodes} 节点 · {summary.groups} 组 · {summary.rules}{" "}
                  规则
                  {summary.providers > 0
                    ? " · " + summary.providers + " 代理集合"
                    : ""}
                </small>
              </>
            )
          )}
        </div>
      )}
      <Label className="checkline">
        <Checkbox checked={only} onCheckedChange={(v) => extract(v === true)} />
        仅提取静态节点，忽略原策略组和规则
      </Label>
      <Accordion type="single" collapsible>
        <AccordionItem value="formats">
          <AccordionTrigger>
            <span className="row">
              <BookOpen />
              支持的格式与转换范围
            </span>
          </AccordionTrigger>
          <AccordionContent
            onAnimationEnd={(e) => {
              if (e.currentTarget.dataset.state === "open")
                e.currentTarget.scrollIntoView({ block: "nearest" });
            }}
          >
            <div className="formats">
              {types.map(([title, suffix, note]) => (
                <div key={title}>
                  <div className="row">
                    <strong>{title}</strong>
                    <span className="spacer" />
                    <small>{suffix}</small>
                  </div>
                  <small>{note}</small>
                </div>
              ))}
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      <small>
        在本机识别格式。跨内核转换会保存为 Clash
        YAML，不接管原配置的监听、DNS、脚本和系统设置。订阅刷新沿用所选方式。
      </small>
    </>
  );
}
type Converted = { count: number; items: string[]; catchAll: boolean };
const examples: Record<string, string> = {
  "Clash / Mihomo":
    "DOMAIN-SUFFIX,example.org,DIRECT\nIP-CIDR,192.0.2.0/24,REJECT,no-resolve\nAND,((NETWORK,TCP),(DST-PORT,443),(DOMAIN,example.net)),DIRECT",
  "Surge / Loon": "[Rule]\nDOMAIN,example.org,DIRECT\nDEST-PORT,8080,REJECT",
  "Quantumult X":
    "[filter_local]\nhost-suffix,example.org,direct\nhost-keyword,example,reject",
  域名与网段: "+.example.org\nexample.net\n192.0.2.0/24\n2001:db8::/32",
  "YAML 规则集": "payload:\n  - '+.example.org'\n  - 'example.net'",
  "sing-box": JSON.stringify(
    {
      route: {
        rules: [
          { domain_suffix: ["example.org"], outbound: "DIRECT" },
          { ip_cidr: ["192.0.2.0/24"], action: "reject" },
        ],
      },
    },
    null,
    2,
  ),
  "Xray / V2Ray": JSON.stringify(
    {
      routing: {
        rules: [
          {
            type: "field",
            domain: ["domain:example.org"],
            outboundTag: "DIRECT",
          },
        ],
      },
    },
    null,
    2,
  ),
};
export function ImportRules() {
  const { s, proxies, api, busy, notify } = useShell();
  const [open, show] = useState(false),
    [tab, select] = useState<"paste" | "remote">("paste"),
    [text, edit] = useState(""),
    [policy, via] = useState("REJECT"),
    [force, override] = useState(false),
    [name, setName] = useState(""),
    [url, setUrl] = useState(""),
    [format, setFormat] = useState("yaml"),
    [behavior, behaviorSet] = useState("domain");
  const [profile, load] = useState<Editable>(),
    [result, set] = useState<Converted>(),
    [error, fail] = useState(""),
    [pending, wait] = useState(false);
  const previewId = useRef(0);
  const resultArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result) resultArea.current?.scrollIntoView({ block: "nearest" });
  }, [result]);
  const targets = Array.from(
    new Set([
      "REJECT",
      "DIRECT",
      ...groupsOf(proxies, s.mode).map((p) => p.name),
      ...Object.keys(proxies).filter((n) => !proxies[n].all),
    ]),
  );
  useEffect(() => {
    if (!open) return;
    let live = true;
    load(undefined);
    manage<Editable>({ op: "profile", id: s.active })
      .then((v) => {
        if (live) load(v);
      })
      .catch((e) => {
        if (live) fail(String(e));
      });
    return () => {
      live = false;
    };
  }, [open, s.active]);
  function close() {
    if (busy) return;
    show(false);
    set(undefined);
    edit("");
    setUrl("");
    setName("");
    fail("");
    override(false);
    select("paste");
  }
  useEffect(() => {
    set(undefined);
    fail("");
    previewId.current++;
  }, [policy, text, force, tab, open, s.active]);
  async function preview() {
    const id = ++previewId.current;
    wait(true);
    fail("");
    try {
      const output = await manage<Converted>({
        op: "convertRules",
        text,
        policy,
        force,
      });
      if (id === previewId.current) set(output);
    } catch (e) {
      if (id === previewId.current) fail(String(e));
    } finally {
      wait(false);
    }
  }
  async function apply() {
    if (!profile || profile.profile.id !== s.active) return false;
    const common = { id: s.active, stamp: profile.stamp, policy };
    const ok = await api(
      {
        type: "manage",
        request:
          tab === "remote"
            ? {
                op: "remoteRules",
                ...common,
                name: name.trim(),
                url: url.trim(),
                format,
                behavior,
              }
            : { op: "batchRules", ...common, text, force },
      },
      "规则已保存并应用",
    );
    if (ok) close();
    return ok;
  }
  return (
    <>
      <Button
        variant="outline"
        onClick={() => show(true)}
        disabled={!!s.bridge}
      >
        <FileInput />
        导入规则
      </Button>
      <Modal title="导入分流规则" open={open} close={close}>
        <div className="stack wide">
          <Panels
            label="规则来源"
            value={tab}
            change={select}
            items={[
              ["paste", "文本或文件"],
              ["remote", "远程规则集"],
            ]}
          >
            {tab === "paste" ? (
              <>
                <div className="row">
                  <b>规则内容</b>
                  <span className="spacer" />
                  {!text.trim() && (
                    <Choice
                      compact
                      label="插入写法示例"
                      value=""
                      placeholder="插入写法示例"
                      items={Object.keys(examples)}
                      change={(v) => edit(examples[v] ?? "")}
                    />
                  )}

                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={async () => {
                      try {
                        const r = await pickText(true);
                        if (r) edit(r.text);
                      } catch (e) {
                        notify(String(e), true);
                      }
                    }}
                  >
                    <FolderOpen />
                    读取文件
                  </Button>
                </div>
                <Textarea
                  disabled={pending}
                  rows={4}
                  aria-label="规则内容"
                  spellCheck={false}
                  value={text}
                  onChange={(e) => edit(e.target.value)}
                  placeholder={
                    "DOMAIN-SUFFIX,example.org,DIRECT\nIP-CIDR,192.0.2.0/24,REJECT,no-resolve"
                  }
                />
                <small>
                  支持域名、Hosts、网段、Clash、Surge、Quantumult X、路由
                  JSON、MRS 和 SRS。读取 SRS 需先下载
                  sing-box。按原顺序去重后添加到顶部。
                </small>
              </>
            ) : (
              <>
                <Label>
                  集合名称
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="仅使用文字、数字、下划线、点或短横线"
                  />
                </Label>
                <Label>
                  集合地址
                  <Input
                    type="url"
                    autoComplete="off"
                    value={url}
                    onChange={(e) => {
                      const v = e.target.value;
                      setUrl(v);
                      if (/\.mrs([?#]|$)/i.test(v)) {
                        setFormat("mrs");
                        if (behavior === "classical") behaviorSet("domain");
                      }
                    }}
                    placeholder="https://"
                  />
                </Label>
                <FieldGroup className="formgrid">
                  <Label>
                    文件格式
                    <Choice
                      label="文件格式"
                      value={format}
                      items={["yaml", "text", "mrs"]}
                      change={(v) => {
                        setFormat(v);
                        if (v === "mrs" && behavior === "classical")
                          behaviorSet("domain");
                      }}
                    />
                  </Label>
                  <Label>
                    集合类型
                    <Choice
                      label="集合类型"
                      value={behavior}
                      items={
                        format === "mrs"
                          ? ["domain", "ipcidr"]
                          : ["domain", "ipcidr", "classical"]
                      }
                      change={behaviorSet}
                    />
                  </Label>
                </FieldGroup>
                <small>
                  由 Mihomo 每 24 小时刷新。MRS 仅支持域名或 IP 网段。二进制 SRS
                  请在外接 sing-box 的 route.rule_set 中引用 HTTPS 地址。
                </small>
              </>
            )}
            <Label>
              目标策略
              <Choice
                label="目标策略"
                value={policy}
                items={targets}
                change={via}
              />
            </Label>
            {tab === "paste" && (
              <Label className="checkline">
                <Checkbox
                  checked={force}
                  disabled={pending}
                  onCheckedChange={(v) => override(v === true)}
                />
                覆盖已有目标策略，默认只补全缺失项
              </Label>
            )}
          </Panels>
          {error && (
            <span className="err" role="alert">
              {error}
            </span>
          )}
          {result && (
            <div className="rule-preview stack" ref={resultArea}>
              <div className="row">
                <Badge>共 {result.count} 条</Badge>
                <small>预览前 20 条</small>
              </div>
              <pre className="rule-sample selectable">
                {result.items.join("\n")}
              </pre>
              {result.catchAll && (
                <Alert variant="destructive">
                  <ShieldAlert />
                  <AlertDescription>
                    MATCH 会截获后续规则，请确认是否需要保留。
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}
          <footer>
            <Button variant="outline" disabled={busy} onClick={close}>
              取消
            </Button>
            {tab === "paste" && !result ? (
              <Button disabled={!text.trim() || pending} onClick={preview}>
                {pending && <Spinner />}预览转换
              </Button>
            ) : (
              <Confirm
                danger={!!result?.catchAll}
                title={
                  result?.catchAll
                    ? "仍要写入包含 MATCH 的规则？"
                    : "写入当前配置？"
                }
                button="确认应用"
                action={apply}
                trigger={
                  <Button
                    disabled={
                      busy ||
                      !profile ||
                      (tab === "remote" && (!name.trim() || !url.trim()))
                    }
                  >
                    应用规则
                  </Button>
                }
              >
                {result?.catchAll && "从 MATCH 开始，后续分流规则将不再生效。"}
                {tab === "remote"
                  ? "将下载并关联远程规则集。"
                  : "规则将优先于原有分流规则生效。"}
                校验通过后立即应用，刷新订阅时保留。
              </Confirm>
            )}
          </footer>
        </div>
      </Modal>
    </>
  );
}
