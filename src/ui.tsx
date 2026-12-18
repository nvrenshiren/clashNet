import {
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
  createContext,
  useContext,
} from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogFooter,
  AlertDialogMedia,
} from "@/components/ui/alert-dialog";
import {
  Empty as Blank,
  EmptyHeader,
  EmptyMedia,
  EmptyDescription,
  EmptyContent,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from "@/components/ui/input-group";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { FieldError } from "@/components/ui/field";
import { useId, useRef, type FormHTMLAttributes } from "react";
import { Inbox } from "lucide-react";
import { AlertCircle, Search, X, Power } from "lucide-react";
import {
  empty,
  type Status,
  type Dispatch,
  type Proxies,
  type Page,
} from "./client";

export type Theme = "system" | "dark" | "light";
export type Shell = {
  s: Status;
  busy: boolean;
  api: Dispatch;
  go: (p: Page) => void;
  notify: (text: string, error?: boolean) => void;
  proxies: Proxies;
  refresh: () => Promise<void>;
  theme: Theme;
  setTheme: (value: Theme) => void;
};
export const Context = createContext<Shell>({ s: empty } as Shell);
export function useShell() {
  return useContext(Context);
}
export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          {...props}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={5}>{label}</TooltipContent>
    </Tooltip>
  );
}
export function Toggle({
  label,
  on,
  disabled,
  change,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  change: (on: boolean) => void;
}) {
  return (
    <Switch
      className="toggle"
      aria-label={label}
      checked={on}
      disabled={disabled}
      onCheckedChange={change}
    />
  );
}
export function Modal({
  title,
  open,
  close,
  children,
}: {
  title: string;
  open: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent
        className="modal"
        onOpenAutoFocus={(e) => {
          opener.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          const first = (
            e.currentTarget as HTMLElement
          ).querySelector<HTMLElement>("[data-initial-focus]");
          if (first) {
            e.preventDefault();
            first.focus();
          }
        }}
        onCloseAutoFocus={(e) => {
          if (
            opener.current?.isConnected &&
            !document.querySelector(
              '[data-slot="dialog-content"][data-state="open"]',
            )
          ) {
            e.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
        }}
        showCloseButton={false}
        aria-describedby={undefined}
      >
        <DialogHeader className="modal-head">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="关闭"
            >
              <X />
            </Button>
          </DialogClose>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Confirm({
  title,
  children,
  action,
  button,
  trigger,
  danger = false,
}: {
  title: string;
  children: ReactNode;
  action: () => Promise<boolean>;
  button: string;
  trigger: ReactNode;
  danger?: boolean;
}) {
  const [open, set] = useState(false);
  const [working, wait] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(v) => {
        if (!working) set(v);
      }}
    >
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent className="confirm">
        <AlertDialogHeader>
          <AlertDialogMedia className={danger ? "err" : ""}>
            <AlertCircle />
          </AlertDialogMedia>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{children}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={working}>取消</AlertDialogCancel>
          <AlertDialogAction
            variant={danger ? "destructive" : "default"}
            disabled={working}
            onClick={async (e) => {
              e.preventDefault();
              wait(true);
              try {
                if (await action()) set(false);
              } finally {
                wait(false);
              }
            }}
          >
            {working ? (
              <>
                <Spinner />
                处理中…
              </>
            ) : (
              button
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
export function SearchBox({
  value,
  change,
  hint,
}: {
  value: string;
  change: (q: string) => void;
  hint: string;
}) {
  return (
    <InputGroup className="search">
      <InputGroupInput
        aria-label={hint}
        placeholder={hint}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="清空搜索"
            onClick={() => change("")}
          >
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
export function Empty({
  text,
  children,
}: {
  text: string;
  children?: ReactNode;
}) {
  return (
    <Blank className="empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Inbox />
        </EmptyMedia>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Blank>
  );
}
export function Stopped() {
  const { api, busy } = useShell();
  return (
    <Card className="panel">
      <Empty text="内核已停止，启动后可查看实时数据">
        <Button disabled={busy} onClick={() => api({ type: "start" })}>
          <Power />
          启动内核
        </Button>
      </Empty>
    </Card>
  );
}
type ChoiceProps<T extends string> = {
  items: readonly (readonly [T, string])[];
  value: T;
  change: (v: T) => void;
  disabled?: boolean;
  label: string;
};
// 操作切换使用按钮组。有关联内容的页面使用 Tabs 与 TabsContent。
export function Segments<T extends string>({
  items,
  value,
  change,
  disabled,
  label,
}: ChoiceProps<T>) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {items.map(([key, text]) => (
        <Button
          type="button"
          size="sm"
          variant={key === value ? "default" : "ghost"}
          disabled={disabled}
          key={key}
          aria-pressed={key === value}
          onClick={() => {
            if (key !== value) change(key);
          }}
        >
          {text}
        </Button>
      ))}
    </div>
  );
}
export function Panels<T extends string>({
  items,
  value,
  change,
  disabled,
  label,
  children,
}: ChoiceProps<T> & { children: ReactNode }) {
  return (
    <Tabs value={value} onValueChange={(v) => change(v as T)}>
      <TabsList aria-label={label} className="panel-tabs">
        {items.map(([k, t]) => (
          <TabsTrigger value={k} key={k} disabled={disabled}>
            {t}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={value} key={value} className="panel-content">
        {children}
      </TabsContent>
    </Tabs>
  );
}
type Option = string | readonly [string, string];
export function Choice({
  value,
  change,
  items,
  label,
  placeholder,
  compact = false,
}: {
  value: string;
  change: (value: string) => void;
  items: readonly Option[];
  label?: string;
  placeholder?: string;
  compact?: boolean;
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger
        className="choice"
        size={compact ? "sm" : "default"}
        aria-label={label}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent collisionPadding={10}>
        {items.map((item) => {
          const [key, text] = typeof item === "string" ? [item, item] : item;
          return (
            <SelectItem key={key} value={key}>
              {text}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
export function ValidatedForm({
  onSubmit,
  children,
  ...props
}: FormHTMLAttributes<HTMLFormElement>) {
  const [error, report] = useState(""),
    id = useId(),
    invalid = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const clear = () => {
    invalid.current?.removeAttribute("aria-invalid");
    invalid.current?.removeAttribute("aria-errormessage");
    invalid.current = null;
    report("");
  };
  return (
    <form
      {...props}
      noValidate
      onInput={clear}
      onSubmit={(e) => {
        clear();
        for (const el of Array.from(e.currentTarget.elements)) {
          if (
            (el instanceof HTMLInputElement ||
              el instanceof HTMLTextAreaElement) &&
            !el.validity.valid &&
            el.willValidate
          ) {
            e.preventDefault();
            invalid.current = el;
            el.setAttribute("aria-invalid", "true");
            el.setAttribute("aria-errormessage", id);
            el.focus();
            report(el.validationMessage);
            return;
          }
        }
        onSubmit?.(e);
      }}
    >
      {error && <FieldError id={id}>{error}</FieldError>}
      {children}
    </form>
  );
}
