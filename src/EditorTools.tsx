import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { stringify } from "yaml";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FieldGroup } from "@/components/ui/field";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Choice, Confirm, useShell } from "./ui";
import { native } from "./client";

export function ExternalEdit({
  yaml,
  update,
}: {
  yaml: string;
  update: (v: string) => void;
}) {
  const [id, set] = useState(""),
    mounted = useRef(true);
  const { notify } = useShell();
  const token = useRef("");
  const release = (key: string) =>
    invoke("desktop", { cmd: { op: "closeDraft", id: key } }).catch(() => {});
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (token.current) void release(token.current);
    };
  }, []);
  if (!native) return null;
  return (
    <div className="row">
      {!id ? (
        <Button
          variant="outline"
          type="button"
          onClick={async () => {
            try {
              const key = await invoke<string>("desktop", {
                cmd: { op: "external", yaml },
              });
              if (!mounted.current) {
                void release(key);
                return;
              }
              token.current = key;
              set(key);
            } catch (e) {
              notify(String(e), true);
            }
          }}
        >
          用默认程序编辑副本
        </Button>
      ) : (
        <Confirm
          title="读取外部修改"
          button="读取草稿"
          action={async () => {
            try {
              update(
                await invoke<string>("desktop", {
                  cmd: { op: "readDraft", id },
                }),
              );
              return true;
            } catch (e) {
              notify(String(e), true);
              return false;
            }
          }}
          trigger={
            <Button variant="outline" type="button">
              读回外部修改
            </Button>
          }
        >
          用外部编辑器保存的内容替换当前 YAML
          草稿。点击保存配置后才会校验并生效。
        </Confirm>
      )}
      <small>
        副本含节点凭据，请使用可信的 YAML 编辑器。离开此标签页时清理副本。
      </small>
    </div>
  );
}

export function ListBuilder({
  group,
  update,
}: {
  group: boolean;
  update: (text: string) => void;
}) {
  const { notify } = useShell();
  const [row, set] = useState<Record<string, string>>({
    type: group ? "select" : "http",
  });
  const flag = ["trojan", "vless", "vmess"].includes(row.type);
  const change = (k: string, v: string) => set({ ...row, [k]: v });
  const input = (k: string, label: string, kind = "text") => (
    <Label key={k}>
      {label}
      <Input
        type={kind}
        autoComplete="off"
        value={row[k] ?? ""}
        onChange={(e) => change(k, e.target.value)}
      />
    </Label>
  );
  const add = () => {
    const {
      name,
      type,
      server,
      port,
      password,
      username,
      uuid,
      cipher,
      url,
      interval,
    } = row;
    if (!name?.trim()) return notify("请填写名称", true);
    const node: Record<string, unknown> = { name: name.trim(), type };
    if (group) {
      const members = row.proxies
        ?.split("\n")
        .map((x) => x.trim())
        .filter(Boolean);
      if (!members?.length) return notify("请填写组成员", true);
      node.proxies = members;
      if (type !== "select") {
        node.url = url || "https://www.gstatic.com/generate_204";
        node.interval = Number(interval || 300);
        if (!Number.isSafeInteger(node.interval) || Number(node.interval) < 1)
          return notify("请填写正确的测试间隔", true);
      }
    } else {
      if (
        !server?.trim() ||
        !Number.isInteger(+port) ||
        +port < 1 ||
        +port > 65535
      )
        return notify("请检查服务器和端口", true);
      node.server = server.trim();
      node.port = +port;
      if (["http", "socks5"].includes(type) && username)
        node.username = username;
      if (!["vmess", "vless"].includes(type) && password)
        node.password = password;
      if (["vmess", "vless"].includes(type)) node.uuid = uuid || "";
      if (type === "ss" || type === "vmess")
        node.cipher = cipher || (type === "ss" ? "aes-256-gcm" : "auto");
      if (type === "vmess") node.alterId = 0;
      if (flag && row.sni)
        node[type === "vmess" ? "servername" : "sni"] = row.sni;
      if (["vless", "vmess", "http"].includes(type) && row.tls === "yes")
        node.tls = true;
    }
    update(stringify(node));
  };
  return (
    <Accordion type="single" collapsible>
      <AccordionItem value="form">
        <AccordionTrigger>
          {group ? "按字段创建代理组" : "按字段创建节点"}
        </AccordionTrigger>
        <AccordionContent>
          <FieldGroup className="formgrid">
            {input("name", group ? "组名称" : "节点名称")}
            <Label>
              类型
              <Choice
                label={group ? "分组类型" : "节点协议"}
                items={
                  group
                    ? ["select", "url-test", "fallback", "load-balance"]
                    : ["http", "socks5", "ss", "trojan", "vmess", "vless"]
                }
                value={row.type}
                change={(type) => set({ name: row.name || "", type })}
              />
            </Label>
            {group ? (
              <>
                <Label>
                  组成员（每行一个）
                  <Textarea
                    value={row.proxies ?? ""}
                    onChange={(e) => change("proxies", e.target.value)}
                  />
                </Label>
                {row.type !== "select" && (
                  <>
                    {input("url", "测速地址")}
                    {input("interval", "间隔（秒）", "number")}
                  </>
                )}
              </>
            ) : (
              <>
                {input("server", "服务器")}
                {input("port", "节点端口", "number")}
                {["http", "socks5"].includes(row.type) &&
                  input("username", "用户名")}
                {["vless", "vmess"].includes(row.type)
                  ? input("uuid", "UUID", "password")
                  : input("password", "密码", "password")}
                {["ss", "vmess"].includes(row.type) &&
                  input("cipher", "加密方式")}
                {flag && input("sni", "服务器名称 SNI")}
                {["vmess", "vless", "http"].includes(row.type) && (
                  <Label className="checkline">
                    <Checkbox
                      checked={row.tls === "yes"}
                      onCheckedChange={(v) =>
                        change("tls", v === true ? "yes" : "no")
                      }
                    />
                    启用 TLS
                  </Label>
                )}
              </>
            )}
          </FieldGroup>
          <Button variant="outline" type="button" onClick={add}>
            填入下方 YAML
          </Button>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
