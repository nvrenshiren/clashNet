import { invoke, isTauri } from "@tauri-apps/api/core";
export const native = isTauri();
export type Page =
  | "tests"
  | "home"
  | "nodes"
  | "profiles"
  | "connections"
  | "rules"
  | "logs"
  | "settings";
export type Mode = "rule" | "global" | "direct";
export type Profile = {
  id: string;
  name: string;
  remote: boolean;
  format?: string;
  usage?: { upload: number; download: number; total: number; expire: number };
  next?: number;
  failure?: string;
  chain?: boolean;
  updated: number;
};
export type Status = {
  connections?: Connection[];
  revision?: number;
  backup?: Plan;
  remoteHours?: number;
  delayPlan?: { group: string; seconds: number } | null;
  running: boolean;
  bridge?: string;
  system: boolean;
  tun: boolean;
  tunNeedsApproval?: boolean;
  uptime: number;
  port: number;
  mode: Mode;
  issue: string | null;
  profiles: Profile[];
  active: string;
  bundled?: boolean;
  version: string;
  appVersion: string;
  platform: string;
  download: number;
  upload: number;
  count: number;
  memory: number;
};
export type NodeInfo = {
  type: string;
  name: string;
  all?: string[];
  now?: string;
  fixed?: string;
  history?: { delay: number }[];
  alive?: boolean;
};
export type Proxies = Record<string, NodeInfo>;
export type Rule = { type: string; payload: string; proxy: string };
export type Connection = {
  id: string;
  metadata: {
    sourceIP?: string;
    sourcePort?: string;
    processPath?: string;
    host: string;
    destinationIP: string;
    destinationPort: string;
    network: string;
    process: string;
  };
  start?: string;
  chains: string[];
  rule: string;
  download: number;
  upload: number;
};
export type Download = {
  agent: string;
  timeout: number;
  interval: number;
  route: "direct" | "system" | "core";
  insecure: boolean;
  nodesOnly?: boolean;
};
export const defaults: Download = {
  agent: "clash.meta/flux",
  timeout: 25,
  interval: 0,
  route: "direct",
  insecure: false,
};
export type Extension = {
  merge: string;
  script: string;
  rules: string[];
  chain: string[];
  connected: boolean;
};
export type RecordData = {
  id: string;
  name: string;
  url: string | null;
  yaml: string;
  extension: Extension;
  updated: number;
  options: Download;
};
export type Editable = { profile: RecordData; stamp: string };
export type NetworkConfig = {
  pac: boolean;
  bypass: string[];
  guard: boolean;
  http: number;
  socks: number;
  redir: number;
  tproxy: number;
  lan: boolean;
  ipv6: boolean | null;
  unified: boolean;
  level: string;
  interface: string;
  tun: string;
  dns: string;
  tunnels: string;
  controller: number;
  ipv6Control?: boolean;
  origins: string[];
  privateNetwork: boolean;
};
export type Plan = { hours: number; onChange: boolean };
export type Remote = { url: string; user: string; password: string };
export type Operation =
  | { op: "engines" | "disconnectEngine" }
  | { op: "downloadEngine" | "removeEngine"; name: string }
  | { op: "connectEngine"; name: string; text: string }
  | { op: "readImport"; rules: boolean }
  | { op: "inspect"; text: string; nodesOnly: boolean }
  | { op: "convertRules"; text: string; policy: string; force: boolean }
  | {
      op: "batchRules";
      text: string;
      policy: string;
      force: boolean;
      id: string;
      stamp: string;
    }
  | {
      op: "remoteRules";
      id: string;
      stamp: string;
      name: string;
      policy: string;
      format: string;
      behavior: string;
      url: string;
    }
  | { op: "profile" | "export"; id: string }
  | { op: "edit"; profile: RecordData; stamp: string }
  | { op: "global"; extension?: Extension }
  | { op: "reorder" | "remove"; ids: string[] }
  | { op: "preview"; profile?: RecordData; global?: Extension }
  | { op: "refreshAll" | "credentials" | "freePort" | "geo" | "flush" }
  | { op: "network"; network?: NetworkConfig; port?: number }
  | {
      op: "scheduleDelay";
      group: string;
      url: string;
      timeout: number;
      seconds: number;
    }
  | { op: "remotePlan"; hours: number; remote?: Remote }
  | { op: "plan"; plan: Plan }
  | {
      op: "backup";
      action: "create" | "list" | "restore" | "delete" | "import" | "export";
      name?: string;
      remote?: Remote;
    }
  | {
      op: "provider";
      kind: "proxies" | "rules";
      name?: string;
      health?: boolean;
    }
  | { op: "rule"; rule: string; replace?: number; stamp: string; id: string }
  | {
      op: "update";
      action: "check" | "install" | "progress" | "cancel" | "reset";
      alpha?: boolean;
      expected?: string;
    }
  | { op: "journal"; clear: boolean }
  | { op: "test"; url: string; location: boolean }
  | { op: "unfix"; group: string };
export const manage = <T = Status>(request: Operation) =>
  run<T>({ type: "manage", request });
export type Action =
  | { type: "manage"; request: Operation }
  | {
      type:
        | "boot"
        | "status"
        | "start"
        | "stop"
        | "nodes"
        | "rules"
        | "connections"
        | "logs"
        | "clear";
    }
  | { type: "system" | "tun"; on: boolean }
  | { type: "port"; port: number }
  | { type: "mode"; mode: Mode }
  | {
      type: "import";
      name: string;
      url?: string;
      yaml?: string;
      options?: Download;
    }
  | {
      type: "activate" | "refresh" | "delete";
      id: string;
      route?: Download["route"];
    }
  | { type: "select"; group: string; name: string }
  | {
      type: "delay";
      group: boolean;
      name: string;
      url?: string;
      timeout?: number;
    }
  | { type: "disconnect"; id?: string };
export type Dispatch = (action: Action, message?: string) => Promise<boolean>;
export async function run<T>(action: Action): Promise<T> {
  if (native) return invoke<T>("execute", { action });
  if (import.meta.env.DEV)
    return (await import("./preview")).preview(action) as T;
  throw Error("请从逐科流光桌面客户端打开");
}
export const empty: Status = {
  running: false,
  system: false,
  tun: false,
  uptime: 0,
  port: 17890,
  mode: "rule",
  issue: null,
  profiles: [],
  active: "",
  version: "",
  appVersion: "",
  platform: "",
  download: 0,
  upload: 0,
  count: 0,
  memory: 0,
};
export type Sample = { time: number; down: number; up: number };
export function bytes(n: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const level =
    n > 0 ? Math.min(4, Math.floor(Math.log2(Math.max(1, n)) / 10)) : 0;
  return [(n / 1024 ** level).toFixed(level ? 2 : 0), units[level]];
}
export const format = (n: number) => bytes(n).join(" ");
export function duration(sec: number) {
  return [
    Math.floor(sec / 3600),
    Math.floor(sec / 60) % 60,
    Math.floor(sec % 60),
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
export const modes = [
  ["rule", "规则"],
  ["global", "全局"],
  ["direct", "直连"],
] as const;
export function groupsOf(proxies: Proxies, mode: Mode) {
  return Object.values(proxies)
    .filter((n) => n.all?.length)
    .sort(
      (a, b) =>
        (Number(b.name === "GLOBAL") - Number(a.name === "GLOBAL")) *
        (mode === "global" ? 1 : -1),
    );
}
