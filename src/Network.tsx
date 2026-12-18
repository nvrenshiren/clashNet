import { NetworkFields } from "./NetworkFields";
import { machine } from "./Machine";
import { FieldGroup } from "@/components/ui/field";
import { Choice, ValidatedForm } from "./ui";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useState } from "react";
import { Plus, Trash2, Pencil } from "lucide-react";
import { manage, type NetworkConfig } from "./client";
import { Modal, Panels, IconButton, useShell } from "./ui";
import { desktop } from "./Desktop";
import { usePref } from "./prefs";
const examples = {
  dns: "enable: true\nenhanced-mode: fake-ip\nfake-ip-range: 198.18.0.1/16\nfake-ip-filter: ['*.lan', 'localhost']\nnameserver: [1.1.1.1, 8.8.8.8]\nfallback-filter:\n  geoip: false\nhosts:\n  router.lan: 192.168.1.1",
  tun: "stack: mixed\nauto-route: true\nauto-detect-interface: true\nmtu: 1500\nroute-exclude-address: [192.168.0.0/16]\ndns-hijack: ['any:53']",
  tunnels:
    "- network: [tcp]\n  address: 127.0.0.1:18080\n  target: example.org:443\n  proxy: DIRECT",
};
function WebPanels() {
  const { notify } = useShell(),
    [links, save] = usePref<string[]>("web-panels", []),
    [url, set] = useState(""),
    [index, at] = useState(-1);
  return (
    <>
      <Label>
        网页面板地址
        <Input
          type="url"
          placeholder="https://…"
          value={url}
          onChange={(e) => set(e.target.value)}
        />
      </Label>
      <div className="row">
        <Button
          variant="outline"
          type="button"
          disabled={!/^https?:\/\//i.test(url)}
          onClick={() => {
            try {
              const u = new URL(url);
              if (u.username || u.password || u.searchParams.has("secret"))
                throw Error();
              const next = links.slice();
              next[index < 0 ? links.length : index] = url;
              save(Array.from(new Set(next)));
              at(-1);
              set("");
            } catch {
              notify("请填写有效网址，不要包含密钥", true);
            }
          }}
        >
          <Plus />
          {index < 0 ? "添加面板" : "保存地址"}
        </Button>
        <small>面板用浏览器打开，需手动配置连接。</small>
      </div>
      {links.map((link, i) => (
        <div className="row item" key={link}>
          <Button
            variant="link"
            type="button"
            className="textlink grow"
            onClick={() =>
              desktop("open", { url: link }).catch((e) =>
                notify(String(e), true),
              )
            }
          >
            {link}
          </Button>
          <IconButton
            label="编辑地址"
            onClick={() => {
              at(i);
              set(link);
            }}
          >
            <Pencil />
          </IconButton>
          <IconButton
            label="删除地址"
            onClick={() => {
              save(links.filter((l) => l !== link));
              at(-1);
              set("");
            }}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
    </>
  );
}
export function Network({ close }: { close: () => void }) {
  const { s, api, notify, busy } = useShell();
  const [value, edit] = useState<NetworkConfig>(),
    [port, change] = useState(s.port),
    [tab, set] = useState("ports");
  const [interfaces, devices] = useState<string[]>([]);
  const [secret, reveal] = useState<{ address: string; key: string }>();
  useEffect(() => {
    void machine()
      .then((x) => devices(x.interfaces))
      .catch(() => {});
    manage<NetworkConfig>({ op: "network" })
      .then(edit)
      .catch((e) => notify(String(e), true));
  }, [notify]);
  function update(v: Partial<NetworkConfig>) {
    if (value) edit({ ...value, ...v });
  }
  const special = tab as keyof typeof examples;
  return (
    <Modal title="网络与控制端" open close={close}>
      {value && (
        <ValidatedForm
          className="wide"
          onSubmit={async (e) => {
            e.preventDefault();
            const network = {
              ...value,
              bypass: value.bypass.map((s) => s.trim()).filter(Boolean),
              origins: value.origins.map((v) => v.trim()).filter(Boolean),
            };
            if (
              await api(
                { type: "manage", request: { op: "network", network, port } },
                "已保存并校验网络配置",
              )
            )
              close();
          }}
        >
          <Panels
            label="网络设置"
            value={tab}
            change={(v) => {
              set(v);
              reveal(undefined);
            }}
            items={[
              ["ports", "监听端口"],
              ["proxy", "系统代理"],
              ["core", "内核"],
              ["dns", "DNS"],
              ["tun", "TUN"],
              ["tunnels", "隧道"],
              ["control", "外部控制"],
            ]}
          >
            {tab === "ports" ? (
              <>
                <p>
                  请先停止内核再更改监听。0 表示关闭该端口，混合端口始终开启。
                </p>
                <FieldGroup className="formgrid">
                  <Label>
                    混合端口
                    <Input
                      type="number"
                      required
                      disabled={s.running}
                      min={1024}
                      max={65535}
                      value={port}
                      onChange={(e) => change(+e.target.value)}
                    />
                  </Label>
                  <Button
                    variant="outline"
                    type="button"
                    disabled={s.running}
                    onClick={() =>
                      manage<number>({ op: "freePort" })
                        .then(change)
                        .catch((e) => notify(String(e), true))
                    }
                  >
                    随机可用端口
                  </Button>
                  {(["http", "socks", "redir", "tproxy"] as const)
                    .filter((k) =>
                      k === "redir"
                        ? s.platform !== "windows"
                        : k !== "tproxy" || s.platform === "linux",
                    )
                    .map((k) => (
                      <Label key={k}>
                        {k.toUpperCase()}
                        <Input
                          type="number"
                          min="0"
                          max="65535"
                          disabled={s.running}
                          value={value[k]}
                          onChange={(e) => update({ [k]: +e.target.value })}
                        />
                      </Label>
                    ))}
                </FieldGroup>
                <Label className="checkline">
                  <Checkbox
                    disabled={s.running}
                    checked={value.lan}
                    onCheckedChange={(e) => update({ lan: e === true })}
                  />
                  允许局域网访问代理端口
                </Label>
                {value.lan && (
                  <small className="err">
                    其他设备将可直接使用这些代理端口，请仅在可信网络中开启。
                  </small>
                )}
              </>
            ) : tab === "proxy" ? (
              <>
                <p>请先在概览关闭系统代理，保存后重新开启。</p>
                <Label className="checkline">
                  <Checkbox
                    disabled={s.system}
                    checked={value.pac}
                    onCheckedChange={(e) => update({ pac: e === true })}
                  />
                  使用本机自动代理脚本（PAC）
                </Label>
                <Label>
                  绕过列表（每行一个域名或通配符）
                  <Textarea
                    rows={6}
                    disabled={s.system}
                    value={value.bypass.join("\n")}
                    placeholder={"localhost\n127.*\n*.local"}
                    onChange={(e) =>
                      update({ bypass: e.target.value.split("\n") })
                    }
                  />
                </Label>
                <small>
                  手动模式留空时沿用系统原列表。PAC 自动绕过 localhost
                  和回环地址。
                </small>
                <Label className="checkline">
                  <Checkbox
                    disabled={s.system}
                    checked={value.guard}
                    onCheckedChange={(e) => update({ guard: e === true })}
                  />
                  代理守卫
                </Label>
                <small>
                  开启后每两秒检查，若其他应用修改了代理会自动重新接管。恢复时使用最近一次接管前的设置。
                </small>
              </>
            ) : tab === "core" ? (
              <>
                <FieldGroup className="formgrid">
                  <Label>
                    日志级别
                    <Choice
                      label="日志级别"
                      value={value.level}
                      change={(level) => update({ level })}
                      items={["debug", "info", "warning", "error", "silent"]}
                    />
                  </Label>
                  <Label>
                    IPv6
                    <Choice
                      label="IPv6"
                      value={String(value.ipv6)}
                      change={(v) =>
                        update({ ipv6: v === "null" ? null : v === "true" })
                      }
                      items={[
                        ["null", "跟随配置"],
                        ["true", "开启"],
                        ["false", "关闭"],
                      ]}
                    />
                  </Label>
                </FieldGroup>
                {!!interfaces.length && (
                  <Label>
                    本机网络接口
                    <Choice
                      label="本机网络接口"
                      value={value.interface || "auto"}
                      items={[
                        ["auto", "自动选择"],
                        ...new Set([
                          ...interfaces,
                          ...(value.interface ? [value.interface] : []),
                        ]),
                      ]}
                      change={(v) =>
                        update({ interface: v === "auto" ? "" : v })
                      }
                    />
                  </Label>
                )}
                <Label>
                  出站网络接口
                  <Input
                    placeholder="留空自动选择"
                    value={value.interface}
                    onChange={(e) =>
                      update({ interface: e.target.value.trim() })
                    }
                  />
                </Label>
                <Label className="checkline">
                  <Checkbox
                    checked={value.unified}
                    onCheckedChange={(e) => update({ unified: e === true })}
                  />
                  统一延迟
                </Label>
                <div className="row">
                  <Button
                    variant="outline"
                    type="button"
                    disabled={!s.running || busy}
                    onClick={() =>
                      api(
                        { type: "manage", request: { op: "flush" } },
                        "已刷新 DNS 缓存",
                      )
                    }
                  >
                    清空 DNS 缓存
                  </Button>
                  <Button
                    variant="outline"
                    type="button"
                    disabled={!s.running || busy}
                    onClick={() =>
                      api(
                        { type: "manage", request: { op: "geo" } },
                        "GeoData 已更新",
                      )
                    }
                  >
                    更新 GeoData
                  </Button>
                </div>
              </>
            ) : tab === "control" ? (
              <>
                <Label>
                  控制端监听地址
                  {s.running ? (
                    <code>{value.ipv6Control ? "[::1]" : "127.0.0.1"}</code>
                  ) : (
                    <Choice
                      label="控制端监听地址"
                      value={value.ipv6Control ? "6" : "4"}
                      items={[
                        ["4", "127.0.0.1 · IPv4"],
                        ["6", "[::1] · IPv6"],
                      ]}
                      change={(v) => update({ ipv6Control: v === "6" })}
                    />
                  )}
                </Label>
                <Label>
                  本地控制端口（0 自动）
                  <Input
                    type="number"
                    disabled={s.running}
                    min={0}
                    max={65535}
                    value={value.controller}
                    onChange={(e) => update({ controller: +e.target.value })}
                  />
                </Label>
                <small>
                  只允许本机连接，停止内核后可修改地址。每次启动重新生成密钥。
                </small>
                <Label>
                  允许访问的来源（CORS，每行一项）
                  <Textarea
                    placeholder="https://example.org"
                    value={value.origins.join("\n")}
                    onChange={(e) =>
                      update({ origins: e.target.value.split("\n") })
                    }
                  />
                </Label>
                <Label className="checkline">
                  <Checkbox
                    checked={value.privateNetwork}
                    onCheckedChange={(e) =>
                      update({ privateNetwork: e === true })
                    }
                  />
                  允许以上来源访问私有网络
                </Label>
                <Button
                  variant="outline"
                  type="button"
                  disabled={!s.running}
                  onClick={() =>
                    secret
                      ? reveal(undefined)
                      : manage<{ address: string; key: string }>({
                          op: "credentials",
                        })
                          .then(reveal)
                          .catch((e) => notify(String(e), true))
                  }
                >
                  {secret ? "隐藏密钥" : "查看本机连接密钥"}
                </Button>
                {secret && (
                  <code className="console">
                    {secret.address} · {secret.key}
                  </code>
                )}
                <WebPanels />
              </>
            ) : (
              <>
                <p>
                  {special === "tun"
                    ? "通过概览的 TUN 开关启停。可设置网卡、协议栈、MTU、路由与排除网段。"
                    : special === "dns"
                      ? "此处会替换订阅中的 DNS 段，可在同级填写 hosts。"
                      : "传入 Mihomo 的 tunnels 数组，指定监听地址、转发目标与策略。"}
                  留空恢复默认。
                </p>
                <div className="row">
                  <NetworkFields
                    key={special}
                    kind={special}
                    raw={value[special]}
                    change={(text) => update({ [special]: text })}
                  />
                </div>
                <Label>
                  YAML 配置
                  <Textarea
                    spellCheck={false}
                    rows={11}
                    placeholder={examples[special]}
                    value={value[special]}
                    onChange={(e) => update({ [special]: e.target.value })}
                  />
                </Label>
                <Button
                  variant="outline"
                  disabled={!!value[special]}
                  type="button"
                  onClick={() => update({ [special]: examples[special] })}
                >
                  填入示例
                </Button>
              </>
            )}
          </Panels>
          <footer>
            <Button variant="outline" type="button" onClick={close}>
              取消
            </Button>
            <Button disabled={busy}>保存并校验</Button>
          </footer>
        </ValidatedForm>
      )}
    </Modal>
  );
}
