import { ExternalEdit, ListBuilder } from "./EditorTools";
import { FieldGroup } from "@/components/ui/field";
import { Choice, ValidatedForm } from "./ui";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { parseDocument } from "yaml";
import { Check, Download as Save, Eye, Plus, X, ArrowUp } from "lucide-react";
import { type Download, type Extension, type Editable, manage } from "./client";
import { IconButton, Modal, Panels, useShell } from "./ui";
export function DownloadFields({
  value,
  change,
}: {
  value: Download;
  change: (v: Download) => void;
}) {
  const set = (p: Partial<Download>) => change({ ...value, ...p });
  return (
    <FieldGroup className="formgrid">
      <Label>
        更新方式
        <Choice
          label="更新方式"
          value={value.route}
          change={(v) => set({ route: v as Download["route"] })}
          items={[
            ["direct", "直连"],
            ["core", "内核代理"],
            ["system", "系统代理"],
          ]}
        />
      </Label>
      <Label>
        自动更新间隔（分钟，0 关闭）
        <Input
          required
          type="number"
          min="0"
          max="525600"
          value={value.interval}
          onChange={(e) => set({ interval: +e.target.value })}
        />
      </Label>
      <Label>
        请求标识（User-Agent）
        <Input
          value={value.agent}
          maxLength={512}
          onChange={(e) => set({ agent: e.target.value })}
        />
      </Label>
      <Label>
        超时（秒）
        <Input
          type="number"
          min="1"
          max="180"
          required
          value={value.timeout}
          onChange={(e) => set({ timeout: +e.target.value })}
        />
      </Label>
      <Label className="checkline err">
        <Checkbox
          checked={value.insecure}
          onCheckedChange={(e) => set({ insecure: e === true })}
        />
        允许无效证书（有泄露订阅风险）
      </Label>
    </FieldGroup>
  );
}
export function PreviewContent({
  data,
}: {
  data: { yaml: string; logs: string[] };
}) {
  return (
    <div className="wide">
      {data.logs.map((l, i) => (
        <code className="console" key={i}>
          {l}
        </code>
      ))}
      <Label>
        配置预览 · 包含敏感节点信息
        <Textarea spellCheck={false} readOnly rows={15} value={data.yaml} />
      </Label>
    </div>
  );
}
function yaml(text: string) {
  const doc = parseDocument(text);
  if (doc.errors.length) throw Error(doc.errors[0].message);
  return doc;
}
export function ProfileEditor({
  id,
  close,
  initial,
}: {
  id: string;
  close: () => void;
  initial?: string;
}) {
  const { api, notify, busy } = useShell();
  const [record, load] = useState<Editable>(),
    [ext, edit] = useState<Extension>();
  const [tab, choose] = useState(
    initial ?? (id === "global" ? "merge" : "info"),
  );
  const [preview, show] = useState<{ yaml: string; logs: string[] }>();
  const [working, wait] = useState(false);
  const [field, select] = useState("rules"),
    [side, position] = useState("+"),
    [piece, write] = useState("");
  const [hop, pick] = useState("");
  const p = record?.profile;
  useEffect(() => {
    let live = true;
    async function read() {
      try {
        if (id === "global") {
          const v = await manage<Extension>({ op: "global" });
          if (live) edit(v);
        } else {
          const r = await manage<Editable>({ op: "profile", id });
          if (live) {
            load(r);
            edit(r.profile.extension);
          }
        }
      } catch (e) {
        notify(String(e), true);
        close();
      }
    }
    read();
    return () => {
      live = false;
    };
  }, [id]);
  function change(patch: Partial<Extension>) {
    if (ext) edit({ ...ext, ...patch });
  }
  function append() {
    try {
      const doc = yaml(ext!.merge || "{}");
      const key = side === "end" ? field + "+" : side + field;
      const prev = doc.toJS()?.[key] ?? [];
      const value =
        field === "rules" || side === "-"
          ? piece
              .trim()
              .split("\n")
              .map((x) => x.trim())
              .filter(Boolean)
          : yaml(piece).toJS();
      doc.set(key, [...prev, ...(Array.isArray(value) ? value : [value])]);
      doc.contents && Object.assign(doc.contents, { flow: false });
      change({ merge: doc.toString() });
      write("");
      choose("merge");
    } catch (e) {
      notify(String(e), true);
    }
  }
  async function save() {
    if (!ext) return;
    const ok = await api(
      {
        type: "manage",
        request: record
          ? {
              op: "edit",
              profile: { ...record.profile, extension: ext },
              stamp: record.stamp,
            }
          : { op: "global", extension: ext },
      },
      "配置已校验并保存",
    );
    if (ok) close();
  }
  async function verify() {
    if (!ext) return;
    wait(true);
    try {
      show(
        await manage(
          p
            ? { op: "preview", profile: { ...p, extension: ext } }
            : { op: "preview", global: ext },
        ),
      );
    } catch (e) {
      notify(String(e), true);
    } finally {
      wait(false);
    }
  }
  const tabs: [string, string][] = [
    ["merge", "覆写"],
    ["script", "脚本"],
    ["list", "规则与节点"],
  ];
  if (p) {
    tabs.unshift(["info", "信息"], ["yaml", "源文件"]);
    tabs.push(["chain", "代理链"]);
    if (p.url) tabs.push(["qr", "二维码"]);
  }
  let options: string[] = [];
  if (p && tab === "chain") {
    try {
      options =
        yaml(p.yaml)
          .toJS()
          .proxies?.map((item: { name: string }) => item.name) ?? [];
    } catch {
      options = [];
    }
  }
  const setProfile = (patch: Partial<Editable["profile"]>) =>
    record && load({ ...record, profile: { ...record.profile, ...patch } });
  return (
    <Modal
      title={id === "global" ? "全局扩展" : "编辑配置"}
      open
      close={() => {
        if (!busy) close();
      }}
    >
      {!ext ? (
        <p>正在读取…</p>
      ) : (
        <ValidatedForm
          className="wide"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Panels
            label="配置编辑"
            value={tab}
            change={(t) => {
              choose(t);
              show(undefined);
            }}
            items={tabs}
          >
            {tab === "info" && p && (
              <>
                <Label>
                  配置名称
                  <Input
                    required
                    disabled={id === "local"}
                    maxLength={64}
                    value={p.name}
                    onChange={(e) => setProfile({ name: e.target.value })}
                  />
                </Label>
                {p.url != null && (
                  <>
                    <Label>
                      订阅链接
                      <Input
                        type="url"
                        required
                        value={p.url}
                        onChange={(e) => setProfile({ url: e.target.value })}
                      />
                    </Label>
                    <DownloadFields
                      value={p.options}
                      change={(options) => setProfile({ options })}
                    />
                    <Label className="checkline">
                      <Checkbox
                        checked={p.options.nodesOnly === true}
                        onCheckedChange={(v) =>
                          setProfile({
                            options: { ...p.options, nodesOnly: v === true },
                          })
                        }
                      />
                      刷新时仅提取静态节点
                    </Label>
                    <small>
                      更换地址或转换方式后，手动更新可立即同步新内容。
                    </small>
                  </>
                )}
                <Button
                  variant="outline"
                  type="button"
                  onClick={() =>
                    api(
                      { type: "manage", request: { op: "export", id } },
                      "配置已导出",
                    )
                  }
                >
                  <Save />
                  导出原始 YAML
                </Button>
              </>
            )}
            {(tab === "yaml" || tab === "merge" || tab === "script") && (
              <>
                <Label>
                  {tab === "yaml"
                    ? "原始 YAML · 远程更新将替换原文"
                    : tab === "merge"
                      ? "YAML 覆写 · 空值删除字段，+ 前置，末尾 + 后置"
                      : "JavaScript · 仅运行你信任的脚本"}
                  <Textarea
                    rows={12}
                    spellCheck={false}
                    readOnly={tab === "yaml" && id === "local"}
                    value={
                      tab === "yaml"
                        ? p?.yaml
                        : tab === "merge"
                          ? ext.merge
                          : ext.script
                    }
                    placeholder={
                      tab === "script"
                        ? "function main(config, profileName) {\n  console.log(profileName)\n  return config\n}"
                        : "+rules:\n  - DOMAIN,example.com,DIRECT"
                    }
                    onChange={(e) => {
                      show(undefined);
                      const v = e.target.value;
                      if (tab === "yaml") setProfile({ yaml: v });
                      else change({ [tab]: v });
                    }}
                  />
                </Label>
                {tab === "yaml" && p && id !== "local" && (
                  <ExternalEdit
                    yaml={p.yaml}
                    update={(yaml) => {
                      setProfile({ yaml });
                      show(undefined);
                    }}
                  />
                )}
                {tab === "script" ? (
                  <small>
                    按全局、单订阅顺序执行，可用
                    console.log。无文件和网络接口，最多执行 600 毫秒。
                  </small>
                ) : (
                  <Button
                    variant="outline"
                    type="button"
                    disabled={tab === "yaml" && id === "local"}
                    onClick={() => {
                      try {
                        if (tab === "merge")
                          change({ merge: yaml(ext.merge).toString() });
                        else setProfile({ yaml: yaml(p!.yaml).toString() });
                      } catch (e) {
                        notify(String(e), true);
                      }
                    }}
                  >
                    格式化文档
                  </Button>
                )}
              </>
            )}
            {tab === "list" && (
              <>
                <FieldGroup className="formgrid">
                  <Label>
                    编辑对象
                    <Choice
                      label="编辑对象"
                      value={field}
                      change={select}
                      items={[
                        ["rules", "分流规则"],
                        ["proxies", "代理节点"],
                        ["proxy-groups", "代理组"],
                      ]}
                    />
                  </Label>
                  <Label>
                    位置
                    <Choice
                      label="编辑操作"
                      value={side}
                      change={position}
                      items={[
                        ["+", "前置"],
                        ["end", "后置"],
                        ["-", "按名称或整条规则移除"],
                      ]}
                    />
                  </Label>
                </FieldGroup>
                {field !== "rules" && side !== "-" && (
                  <ListBuilder
                    key={field}
                    group={field === "proxy-groups"}
                    update={write}
                  />
                )}
                <Label>
                  {field === "rules" || side === "-"
                    ? "每行一条"
                    : "YAML 对象或列表"}
                  <Textarea
                    rows={5}
                    value={piece}
                    onChange={(e) => write(e.target.value)}
                    placeholder={
                      field === "rules"
                        ? "DOMAIN-SUFFIX,example.org,DIRECT"
                        : side === "-"
                          ? "节点名"
                          : field === "proxies"
                            ? "name: 本地节点\ntype: http\nserver: 127.0.0.1\nport: 8080"
                            : "name: 策略组\ntype: select\nproxies: [DIRECT, REJECT]"
                    }
                  />
                </Label>
                <Button
                  variant="outline"
                  type="button"
                  disabled={!piece.trim()}
                  onClick={append}
                >
                  <Plus />
                  加入覆写草稿
                </Button>
                {ext.rules.map((r, i) => (
                  <div className="row" key={i}>
                    <code>{r}</code>
                    <IconButton
                      label="移除快捷规则"
                      onClick={() =>
                        change({ rules: ext.rules.filter((_, j) => j !== i) })
                      }
                    >
                      <X />
                    </IconButton>
                  </div>
                ))}
              </>
            )}
            {tab === "chain" && (
              <>
                <p>
                  从入口到出口依次选择静态节点。接通后，规则模式下的所有流量使用此链，断开后恢复原规则。
                </p>
                <div className="row">
                  <Choice
                    label="添加节点"
                    placeholder="选择节点"
                    value={hop}
                    change={pick}
                    items={options.filter((n) => !!n && !ext.chain.includes(n))}
                  />
                  <Button
                    variant="outline"
                    type="button"
                    disabled={!hop}
                    onClick={() => {
                      change({ chain: [...ext.chain, hop] });
                      pick("");
                    }}
                  >
                    <Plus />
                    添加
                  </Button>
                </div>
                {ext.chain.map((n, i) => (
                  <div className="row" key={n}>
                    <b>
                      {i + 1} · {n}
                    </b>
                    {!options.includes(n) && <span className="err">失效</span>}
                    <span className="spacer" />
                    <IconButton
                      label="上移节点"
                      disabled={!i}
                      onClick={() => {
                        const chain = ext.chain.slice();
                        chain.splice(i - 1, 0, ...chain.splice(i, 1));
                        change({ chain });
                      }}
                    >
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      label="移除节点"
                      onClick={() =>
                        change({
                          chain: ext.chain.filter((x) => x !== n),
                          connected: false,
                        })
                      }
                    >
                      <X />
                    </IconButton>
                  </div>
                ))}
                <Label className="checkline">
                  <Checkbox
                    checked={ext.connected}
                    disabled={!ext.connected && ext.chain.length < 2}
                    onCheckedChange={(e) => change({ connected: e === true })}
                  />
                  保存并接通此代理链
                </Label>
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => change({ chain: [], connected: false })}
                >
                  清空链路
                </Button>
              </>
            )}
            {tab === "qr" && p?.url && (
              <div className="qr">
                {new TextEncoder().encode(p.url).length <= 2900 ? (
                  <QRCodeSVG value={p.url} size={220} marginSize={4} />
                ) : (
                  <span>链接过长，无法生成二维码</span>
                )}
                <small>二维码包含订阅凭据，仅向可信设备展示。</small>
              </div>
            )}
          </Panels>
          {preview && <PreviewContent data={preview} />}
          <footer>
            <Button
              variant="outline"
              type="button"
              disabled={working || busy}
              onClick={verify}
            >
              <Eye />
              {working ? "校验中…" : "校验与预览"}
            </Button>
            <span className="spacer" />
            <Button variant="outline" type="button" onClick={close}>
              取消
            </Button>
            <Button disabled={busy || working}>
              <Check />
              {busy ? "正在保存…" : "保存配置"}
            </Button>
          </footer>
        </ValidatedForm>
      )}
    </Modal>
  );
}
