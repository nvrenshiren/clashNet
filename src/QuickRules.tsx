import { FieldGroup } from "@/components/ui/field";
import { Choice, ValidatedForm } from "./ui";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { type Connection, type Editable, manage, groupsOf } from "./client";
import { Modal, IconButton, useShell, Confirm } from "./ui";
export function QuickRules({
  link,
  close,
}: {
  link?: Connection;
  close: () => void;
}) {
  const { s, api, notify, proxies, busy } = useShell(),
    m = link?.metadata;
  const [data, load] = useState<Editable>(),
    [edit, set] = useState(-1);
  const [type, choose] = useState(
      m?.host || !m?.destinationIP ? "DOMAIN" : "IP-CIDR",
    ),
    [match, text] = useState(
      m?.host ||
        (m?.destinationIP
          ? m.destinationIP +
            "/" +
            (m.destinationIP.includes(":") ? "128" : "32")
          : ""),
    );
  const [policy, via] = useState("DIRECT"),
    [skip, toggle] = useState(false);
  const [shown, more] = useState(50);
  const ip =
    type.includes("IP-CIDR") ||
    type === "GEOIP" ||
    type.includes("IP-ASN") ||
    type === "RULE-SET";
  useEffect(() => {
    manage<Editable>({ op: "profile", id: s.active })
      .then(load)
      .catch((e) => notify(String(e), true));
  }, [s.active, notify]);
  const rules = data?.profile.extension.rules ?? [];
  const options = [
    "DOMAIN",
    "DOMAIN-SUFFIX",
    "DOMAIN-KEYWORD",
    "DOMAIN-WILDCARD",
    "DOMAIN-REGEX",
    "IP-CIDR6",
    "IP-ASN",
    "SRC-IP-ASN",
    "IN-PORT",
    "IN-TYPE",
    "IN-NAME",
    "IN-USER",
    "PROCESS-NAME-REGEX",
    "PROCESS-PATH-REGEX",
    "PROCESS-NAME-WILDCARD",
    "PROCESS-PATH-WILDCARD",
    "DSCP",
    "IP-CIDR",
    "SRC-IP-CIDR",
    "DST-PORT",
    "SRC-PORT",
    "PROCESS-NAME",
    "PROCESS-PATH",
    "GEOIP",
    "GEOSITE",
    "NETWORK",
    "RULE-SET",
  ];
  async function save(rule: string, replace?: number) {
    if (!data || data.profile.id !== s.active) return false;
    const ok = await api(
      {
        type: "manage",
        request: {
          op: "rule",
          rule,
          replace,
          stamp: data.stamp,
          id: data.profile.id,
        },
      },
      "分流规则已应用",
    );
    if (ok) close();
    return ok;
  }
  return (
    <Modal title="快捷分流规则" open close={close}>
      <ValidatedForm
        className="stack wide"
        onSubmit={(e) => {
          e.preventDefault();
          save(
            [
              type,
              match.trim(),
              policy,
              ...(ip && skip ? ["no-resolve"] : []),
            ].join(","),
            edit >= 0 ? edit : undefined,
          );
        }}
      >
        <small>添加到当前配置的规则顶部。更新订阅时保留这些规则。</small>
        <FieldGroup className="formgrid">
          <Label>
            匹配类型
            <Choice
              label="匹配类型"
              value={type}
              items={options}
              change={(t) => {
                choose(t);
                if (m)
                  text(
                    {
                      "IP-CIDR":
                        m.destinationIP &&
                        m.destinationIP +
                          "/" +
                          (m.destinationIP.includes(":") ? "128" : "32"),
                      "SRC-IP-CIDR":
                        m.sourceIP &&
                        m.sourceIP +
                          "/" +
                          (m.sourceIP.includes(":") ? "128" : "32"),
                      "DST-PORT": m.destinationPort,
                      "SRC-PORT": m.sourcePort,
                      "PROCESS-NAME": m.process,
                      "PROCESS-PATH": m.processPath,
                      NETWORK: m.network,
                    }[t] ??
                      m.host ??
                      "",
                  );
              }}
            />
          </Label>
          <Label>
            使用策略
            <Choice
              label="使用策略"
              value={policy}
              change={via}
              items={Array.from(
                new Set([
                  "DIRECT",
                  "REJECT",
                  ...groupsOf(proxies, s.mode).map((g) => g.name),
                  policy,
                ]),
              ).filter((n) => n && !n.includes(","))}
            />
          </Label>
        </FieldGroup>
        <Label>
          匹配内容
          <Input
            required
            pattern="[^,]+"
            value={match}
            onChange={(e) => text(e.target.value)}
          />
        </Label>
        {ip && (
          <Label className="checkline">
            <Checkbox
              checked={skip}
              onCheckedChange={(e) => toggle(e === true)}
            />
            跳过 DNS 解析（no-resolve）
          </Label>
        )}
        {rules.slice(0, shown).map((rule, i) => (
          <div className="row item" key={i}>
            <code className="grow">{rule}</code>
            <IconButton
              disabled={
                !options.includes(rule.split(",", 1)[0]) ||
                rule.split(",").length > 4
              }
              label="修改规则"
              onClick={() => {
                const [a, b, c, d] = rule.split(",");
                choose(a);
                text(b);
                via(c);
                toggle(!!d);
                set(i);
              }}
            >
              <Pencil />
            </IconButton>
            <Confirm
              title="删除规则"
              trigger={
                <IconButton label="删除规则">
                  <Trash2 />
                </IconButton>
              }
              button="删除"
              action={() => save("", i)}
              danger
            >
              {rule}
            </Confirm>
          </div>
        ))}
        {rules.length > shown && (
          <Button
            type="button"
            variant="outline"
            onClick={() => more(shown + 50)}
          >
            显示更多规则（{shown} / {rules.length}）
          </Button>
        )}
        <footer>
          {edit >= 0 && (
            <Button variant="outline" type="button" onClick={() => set(-1)}>
              取消修改
            </Button>
          )}
          <Button disabled={busy || !data || !match.trim()}>
            {edit >= 0 ? "保存修改" : "添加规则"}
          </Button>
        </footer>
      </ValidatedForm>
    </Modal>
  );
}
