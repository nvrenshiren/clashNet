// Tauri 的整个文档都采用逐科主题，Radix 浮层沿用默认 body 容器。
import { createContext, useContext } from "react";
const Theme = createContext<"light" | "dark">("light");
export const ThemeProvider = Theme.Provider;
export const useShadcnTheme = () => useContext(Theme);
export const useShadcnPortalContainer = (): HTMLElement | null | undefined =>
  undefined;
