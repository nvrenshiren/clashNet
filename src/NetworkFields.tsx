import { useState } from "react";
import { isMap, isSeq, parseDocument } from "yaml";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FieldGroup, FieldError } from "@/components/ui/field";
import { Choice, Modal, IconButton } from "./ui";
import { Plus, Trash2, SlidersHorizontal } from "lucide-react";

type Kind = "dns" | "tun" | "tunnels";
const title = { dns: "DNS 与 Hosts", tun: "TUN 路由", tunnels: "隧道" };
type Spec = readonly [string, string, string?];
const flags = "true|false";
const fields: Record<Kind, Spec[]> = {
  dns: [
    ["enable", "启用 DNS", flags],
    ["enhanced-mode", "解析模式", "fake-ip|redir-host"],
    ["ipv6", "解析 IPv6", flags],
    ["use-hosts", "读取 Hosts", flags],
    ["use-system-hosts", "使用系统 Hosts", flags],
    ["respect-rules", "遵循分流规则", flags],
    ["fake-ip-range", "Fake IP 地址池"],
    ["fake-ip-filter-mode", "过滤模式", "blacklist|whitelist"],
    ["nameserver", "主 DNS", "list"],
    ["default-nameserver", "引导 DNS", "list"],
    ["proxy-server-nameserver", "节点 DNS", "list"],
    ["fake-ip-filter", "Fake IP 过滤", "list"],
    ["fallback", "回退 DNS", "list"],
    ["fallback-filter.domain", "回退域名", "list"],
    ["fallback-filter.geoip", "GeoIP 过滤", flags],
    ["fallback-filter.geoip-code", "GeoIP 国家代码"],
    ["fallback-filter.ipcidr", "回退网段", "list"],
    ["fallback-filter.geosite", "回退站点集合", "list"],
    ["hosts", "Hosts 映射", "hosts"],
  ],
  tun: [
    ["stack", "协议栈", "mixed|system|gvisor"],
    ["device", "网卡名称"],
    ["mtu", "MTU", "mtu"],
    ["auto-route", "自动路由", flags],
    ["auto-detect-interface", "自动检测接口", flags],
    ["strict-route", "严格路由", flags],
    ["udp-timeout", "UDP 超时（秒）", "number"],
    ["dns-hijack", "DNS 劫持", "list"],
    ["route-address", "路由网段", "list"],
    ["route-exclude-address", "排除网段", "list"],
    ["include-interface", "包含接口", "list"],
    ["exclude-interface", "排除接口", "list"],
  ],
  tunnels: [
    ["network", "协议", "tcp|udp|tcp,udp"],
    ["address", "监听地址"],
    ["target", "转发目标"],
    ["proxy", "出口策略"],
  ],
};
type Item = Record<string, string>;
function decode(kind: Kind, raw: string): Item[] {
  const doc = parseDocument(raw.trim() || (kind === "tunnels" ? "[]" : "{}"));
  if (doc.errors.length) throw doc.errors[0];
  const seq = kind === "tunnels";
  if (seq ? !isSeq(doc.contents) : !isMap(doc.contents))
    throw Error(seq ? "隧道应为数组" : "配置应为映射");
  const rows = seq ? doc.toJS() : [doc.toJS()];
  return rows.map((row: unknown) => {
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw Error("请先在 YAML 中转换为映射格式");
    return Object.fromEntries(
      fields[kind].map(([key, label, type]) => {
        const v = key
          .split(".")
          .reduce<unknown>(
            (obj, k) => (obj as Record<string, unknown> | undefined)?.[k],
            row,
          );
        if (v == null) return [key, ""];
        if (type === "hosts") {
          if (typeof v !== "object" || Array.isArray(v))
            throw Error("Hosts 应为映射");
          return [
            key,
            Object.entries(v)
              .map(
                ([name, address]) =>
                  name +
                  " = " +
                  (Array.isArray(address)
                    ? address.join(", ")
                    : String(address)),
              )
              .join("\n"),
          ];
        }
        if (Array.isArray(v) && v.every((x) => typeof x === "string"))
          return [key, v.join(key === "network" ? "," : "\n")];
        if (typeof v === "object")
          throw Error(label + " 使用了复杂结构，请在 YAML 中编辑");
        return [key, String(v)];
      }),
    );
  });
}
function convert(text: string, key: string, type?: string) {
  const lines = text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  if (type === "hosts") {
    const names = new Set<string>();
    return Object.fromEntries(
      lines.map((line) => {
        const [host, ...rest] = line.split("=");
        const name = host.trim(),
          addresses = rest
            .join("=")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean);
        if (!name || !addresses.length || names.has(name))
          throw Error("Hosts 每行填写唯一的域名 = 地址");
        names.add(name);
        return [name, addresses.length === 1 ? addresses[0] : addresses];
      }),
    );
  }
  if (type === "list") return lines;
  if (key === "network") return text.split(",");
  if (type === flags) return text === "true";
  if (type === "mtu" || type === "number") {
    const n = Number(text);
    if (!Number.isInteger(n) || n < (type === "mtu" ? 576 : 1) || n > 65535)
      throw Error(
        type === "mtu" ? "MTU 范围为 576–65535" : "超时范围为 1–65535 秒",
      );
    return n;
  }
  return text.trim();
}
function encode(
  kind: Kind,
  raw: string,
  drafts: { index: number; item: Item }[],
) {
  const seq = kind === "tunnels";
  const doc = parseDocument(raw.trim() || (seq ? "[]" : "{}"));
  const before = decode(kind, raw);
  for (const { index, item } of drafts) {
    if (seq && (!item.address?.trim() || !item.target?.trim()))
      throw Error("请填写隧道监听地址和转发目标");
    if (seq && isSeq(doc.contents)) {
      while (doc.contents.items.length <= index)
        doc.setIn([doc.contents.items.length], doc.createNode({}));
    }
    const prefix = seq ? [index] : [];
    for (const [key, , type] of fields[kind]) {
      const text = item[key] ?? "";
      if (text === (before[index]?.[key] ?? "")) continue;
      const path = [...prefix, ...key.split(".")];
      if (!text.trim()) {
        doc.deleteIn(path);
        continue;
      }
      doc.setIn(path, doc.createNode(convert(text, key, type)));
    }
  }
  if (seq && isSeq(doc.contents)) {
    const all = doc.contents.items;
    doc.contents.items = drafts.map((d) => all[d.index]);
    if (!drafts.length) return "";
  } else if (isMap(doc.contents) && !doc.contents.items.length) return "";
  if (doc.contents) Object.assign(doc.contents, { flow: false });
  return doc.toString();
}
export function NetworkFields({
  kind,
  raw,
  change,
}: {
  kind: Kind;
  raw: string;
  change: (s: string) => void;
}) {
  const [rows, set] = useState<{ index: number; item: Item }[]>();
  const [error, fail] = useState("");
  const seq = kind === "tunnels";
  function open() {
    fail("");
    try {
      set(decode(kind, raw).map((item, index) => ({ index, item })));
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <>
      <Button type="button" variant="outline" onClick={open}>
        <SlidersHorizontal />
        按字段编辑
      </Button>
      {!rows && error && <FieldError>{error}</FieldError>}
      {rows && (
        <Modal
          title={"编辑" + title[kind]}
          open
          close={() => {
            set(undefined);
            fail("");
          }}
        >
          <div className="wide">
            <small>
              留空沿用默认值。列表每行一项，未修改的 YAML 字段将保留。
            </small>
            {rows.map(({ index, item }, i) => (
              <div key={index}>
                {seq && (
                  <div className="row">
                    <b>隧道 {i + 1}</b>
                    <span className="spacer" />
                    <IconButton
                      label={"删除隧道 " + (i + 1)}
                      onClick={() => set(rows.filter((r) => r.index !== index))}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                )}
                <FieldGroup className="formgrid">
                  {fields[kind].map(([key, label, type]) => {
                    const value = item[key] || "";
                    const update = (v: string) => {
                      fail("");
                      set(
                        rows.map((r) =>
                          r.index === index
                            ? { index, item: { ...item, [key]: v } }
                            : r,
                        ),
                      );
                    };
                    return (
                      <Label key={key}>
                        {label}
                        {type?.includes("|") ? (
                          <Choice
                            label={label}
                            items={[
                              ["auto", "默认"],
                              ...Array.from(
                                new Set([
                                  ...type.split("|"),
                                  ...(value ? [value] : []),
                                ]),
                              ).map(
                                (k) =>
                                  [
                                    k,
                                    k === "true"
                                      ? "开启"
                                      : k === "false"
                                        ? "关闭"
                                        : k,
                                  ] as const,
                              ),
                            ]}
                            value={value || "auto"}
                            change={(v) => update(v === "auto" ? "" : v)}
                          />
                        ) : type === "list" || type === "hosts" ? (
                          <Textarea
                            rows={3}
                            placeholder={
                              type === "hosts"
                                ? "router.lan = 192.168.1.1"
                                : "每行一项"
                            }
                            value={value}
                            onChange={(e) => update(e.target.value)}
                          />
                        ) : (
                          <Input
                            type={
                              type === "mtu" || type === "number"
                                ? "number"
                                : "text"
                            }
                            value={value}
                            onChange={(e) => update(e.target.value)}
                          />
                        )}
                      </Label>
                    );
                  })}
                </FieldGroup>
              </div>
            ))}
            {seq && (
              <Button
                variant="outline"
                type="button"
                onClick={() =>
                  set([
                    ...rows,
                    {
                      index: Math.max(
                        decode(kind, raw).length,
                        ...rows.map((r) => r.index + 1),
                      ),
                      item: { network: "tcp", proxy: "DIRECT" },
                    },
                  ])
                }
              >
                <Plus />
                添加隧道
              </Button>
            )}
            <footer>
              {error && <FieldError>{error}</FieldError>}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  set(undefined);
                  fail("");
                }}
              >
                取消
              </Button>
              <Button
                type="button"
                onClick={() => {
                  try {
                    change(encode(kind, raw, rows));
                    set(undefined);
                    fail("");
                  } catch (e) {
                    fail(String(e));
                  }
                }}
              >
                应用到 YAML
              </Button>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}
