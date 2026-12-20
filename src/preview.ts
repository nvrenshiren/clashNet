// 仅供浏览器开发和界面回归。生产构建由 Vite 移除整个模块。
import {
  defaults,
  type Editable,
  type NetworkConfig,
  type Extension,
  empty,
  type Action,
  type Proxies,
  type Status,
  type Sample,
} from "./client";
import cargoManifest from "../src-tauri/Cargo.toml?raw";
const started = Date.now();
const s: Status = {
  ...empty,
  appVersion: /^version = "([^"]+)"/m.exec(cargoManifest)?.[1] ?? "",
  bundled: true,
  version: "v1.19.35",
  platform: "windows",
  tunNeedsApproval: true,
  active: "1",
  profiles: [
    {
      id: "1",
      name: "示例订阅",
      remote: true,
      usage: {
        upload: 2 * 1024 ** 3,
        download: 35 * 1024 ** 3,
        total: 100 * 1024 ** 3,
        expire: 0,
      },
      updated: Math.floor(started / 1000),
    },
    { id: "local", name: "本地直连", remote: false, updated: 0 },
  ],
  count: 3,
  memory: 47 * 1024 ** 2,
  download: 1.25 * 1024 ** 3,
  upload: 352 * 1024 ** 2,
};
const names = [
  "香港 01",
  "新加坡 02",
  "东京 03",
  "首尔 04",
  "法兰克福 05",
  "洛杉矶 06",
];
const proxies: Proxies = Object.fromEntries(
  names.map((name, i) => [
    name,
    {
      name,
      type: i % 2 ? "Vmess" : "Shadowsocks",
      history: [{ delay: 24 + i * 19 }],
    },
  ]),
);
proxies["节点选择"] = {
  name: "节点选择",
  type: "Selector",
  now: names[0],
  all: names,
};
proxies.GLOBAL = {
  name: "GLOBAL",
  type: "Selector",
  now: "DIRECT",
  all: ["DIRECT", ...names],
};
let links = ["video.example", "docs.example", "cloud.example"].map(
  (host, i) => ({
    id: String(i),
    metadata: {
      host,
      network: "tcp",
      destinationPort: 443,
      process: "Browser",
    },
    rule: "Match",
    chains: ["节点选择"],
    download: 2454382,
    upload: 642981,
  }),
);
let logs = [
  'level=info msg="Mixed proxy listening on 127.0.0.1:17890"',
  'level=info msg="Initial configuration complete"',
];
function point(time: number): Sample {
  const x = time / 1000;
  return {
    time,
    down:
      1024 ** 2 *
      (1.9 +
        0.74 * Math.sin(x / 4) +
        0.38 * Math.sin(x / 1.98) +
        0.37 * Math.cos(x * 1.49) +
        0.2 * Math.cos(x * 2) +
        1.4 * Math.pow(Math.cos(x / 5), 8)),
    up:
      1024 ** 2 *
      (0.53 +
        0.18 * Math.sin(x / 1.72) +
        0.14 * Math.cos(x * 1.2) +
        0.43 * Math.pow(Math.sin(x / 3.7), 10)),
  };
}
export const history = () =>
  Array.from({ length: 60 }, (_, i) => point(Date.now() - (60 - i) * 1000));
let last = started;
const blank: Extension = {
  merge: "",
  script: "",
  rules: [],
  connected: false,
  chain: [],
};
const configs = new Map<string, Editable>();
let global = blank;
let network: NetworkConfig = {
  pac: false,
  bypass: [],
  guard: false,
  http: 0,
  socks: 0,
  lan: false,
  redir: 0,
  tproxy: 0,
  controller: 0,
  ipv6: null,
  unified: false,
  level: "info",
  interface: "",
  tun: "",
  dns: "",
  tunnels: "",
  origins: [],
  privateNetwork: false,
};
let files: string[] = [];
const engines = ["sing-box", "xray", "v2ray"].map((name) => ({
  name,
  version: "演示",
  installed: false,
}));
export function preview(a: Action): unknown {
  switch (a.type) {
    case "manage": {
      const r = a.request;
      switch (r.op) {
        case "engines":
          return structuredClone(engines);
        case "downloadEngine":
        case "removeEngine":
          engines.find((e) => e.name === r.name)!.installed =
            r.op === "downloadEngine";
          return structuredClone(engines);
        case "connectEngine":
          s.bridge = r.name;
          break;
        case "disconnectEngine":
          s.bridge = undefined;
          break;
        case "readImport":
          throw Error("请选择桌面客户端读取文件");
        case "inspect": {
          const lines = r.text.trim().split(/\r?\n/);
          if (!lines.length || !r.text.trim()) throw Error("请填写内容");
          const label = /:\/\//.test(lines[0])
            ? "节点链接"
            : r.text.includes("outbounds")
              ? "JSON 出站"
              : r.text.includes("[Proxy]")
                ? "Surge / Loon"
                : "Clash YAML";
          return {
            format: label,
            nodes: lines.filter((l) => l.includes("://")).length,
            groups: 0,
            providers: 0,
            rules: 0,
          };
        }
        case "convertRules": {
          const items = r.text
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .map((s) =>
              s.includes(",")
                ? s.split(",").length === 2 && !s.startsWith("MATCH,")
                  ? s + "," + r.policy
                  : s
                : "DOMAIN," + s + "," + r.policy,
            );
          return {
            items,
            count: items.length,
            catchAll: items.some((s) => s.startsWith("MATCH,")),
          };
        }
        case "batchRules":
        case "remoteRules":
          break;
        case "update":
          if (r.action === "check")
            return {
              version: r.alpha ? "alpha-demo" : s.version,
              digest: "demo",
              size: 12345,
            };
          if (r.action === "progress") return { received: 0 };
          s.bundled = r.action === "reset";
          s.version = s.bundled ? "v1.19.35" : "alpha-demo";
          break;
        case "journal":
          return r.clear ? [] : ["level=info 应用已启动"];
        case "test":
          return {
            ms: 36,
            ...(r.url.includes("bilibili.com")
              ? { state: "available", reason: "样本接口可用" }
              : {}),
            code: 200,
            site: r.location ? "ipwho.is" : new URL(r.url).host,
            location: r.location
              ? { ip: "192.0.2.1", city: "示例城市" }
              : undefined,
          };
        case "credentials":
          return { address: "127.0.0.1:12345", key: "example-only" };
        case "freePort":
          return 18123;
        case "network":
          if (!r.network) return network;
          network = r.network;
          if (r.port) s.port = r.port;
          break;
        case "global":
          if (!r.extension) return global;
          global = r.extension;
          break;
        case "preview":
          return {
            yaml: r.profile?.yaml ?? "rules: ['MATCH,DIRECT']",
            logs: [],
          };
        case "profile": {
          const p = s.profiles.find((v) => v.id === r.id)!;
          if (!configs.has(r.id))
            configs.set(r.id, {
              stamp: "demo",
              profile: {
                id: r.id,
                name: p.name,
                url: p.remote ? "https://example.org/demo" : null,
                yaml: "rules: ['MATCH,DIRECT']",
                extension: structuredClone(blank),
                options: defaults,
                updated: p.updated,
              },
            });
          return structuredClone(configs.get(r.id));
        }
        case "edit":
          configs.set(r.profile.id, { stamp: "demo", profile: r.profile });
          s.profiles.find((p) => p.id === r.profile.id)!.name = r.profile.name;
          break;
        case "rule": {
          const list = configs.get(r.id)!.profile.extension.rules;
          if (r.replace == null) list.unshift(r.rule);
          else list.splice(r.replace, 1, ...(r.rule ? [r.rule] : []));
          break;
        }
        case "provider":
          return {
            providers: {
              example: { vehicleType: "HTTP", ruleCount: 2 },
              ...(r.kind === "rules"
                ? { "flux-dns-1": { vehicleType: "Inline", ruleCount: 1 } }
                : {}),
            },
          };
        case "scheduleDelay":
          s.delayPlan = r.seconds
            ? { group: r.group, seconds: r.seconds }
            : null;
          break;
        case "remotePlan":
          s.remoteHours = r.hours;
          break;
        case "plan":
          s.backup = r.plan;
          break;
        case "backup":
          if (r.action === "list") return [...files];
          if (r.action === "create")
            files.unshift("backup-" + Date.now() + ".json");
          if (r.action === "delete") files = files.filter((f) => f !== r.name);
          break;
        case "remove":
          s.profiles = s.profiles.filter((p) => !r.ids.includes(p.id));
          break;
        case "reorder":
          s.profiles.sort((a, b) => r.ids.indexOf(a.id) - r.ids.indexOf(b.id));
          break;
      }
      break;
    }
    case "boot":
    case "start":
      s.running = true;
      break;
    case "stop":
      s.running = s.tun = s.system = false;
      break;
    case "mode":
      s.mode = a.mode;
      break;
    case "system":
    case "tun":
      s[a.type] = a.on;
      break;
    case "port":
      s.port = a.port;
      break;
    case "activate":
      s.active = a.id;
      break;
    case "delete":
      s.profiles = s.profiles.filter((p) => p.id !== a.id);
      break;
    case "refresh":
      s.profiles.find((p) => p.id === a.id)!.updated = Date.now() / 1000;
      break;
    case "import":
      s.profiles.push({
        id: String(Date.now()),
        name: a.name,
        updated: Date.now() / 1000,
        remote: !!a.url,
      });
      break;
    case "select":
      proxies[a.group].now = a.name;
      break;
    case "delay":
      return { delay: 31 };
    case "nodes":
      return { proxies: structuredClone(proxies) };
    case "logs":
      return logs;
    case "clear":
      logs = [];
      break;
    case "rules":
      return {
        rules: [
          { type: "DomainSuffix", payload: "example.com", proxy: "DIRECT" },
          { type: "Match", payload: "", proxy: "节点选择" },
        ],
      };
    case "connections":
      return { connections: links };
    case "disconnect":
      links = links.filter((c) => a.id && a.id !== c.id);
      break;
  }
  const now = Date.now(),
    dt = (now - last) / 1000,
    p = point(now);
  last = now;
  s.uptime = s.running ? Math.floor((now - started) / 1000) + 3720 : 0;
  s.count = links.length;
  if (s.running) {
    s.download += dt * p.down;
    s.upload += dt * p.up;
  }
  return structuredClone({ ...s, connections: s.running ? links : [] });
}
