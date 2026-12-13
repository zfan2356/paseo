import { createElement, useLayoutEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { prepareBrowserPartition } from "@getpaseo/plugin/client/ui";
import { workbenchLogin } from "./login.js";
import type { EditorEndpoint } from "../shared/contracts.js";

interface BrowserBridge {
  registerAttachedBrowser(input: {
    partition: string;
    browserId: string;
    serverId: string;
    workspaceId: string;
    webContentsId: number;
  }): Promise<void>;
  unregisterWorkspaceBrowser(id: string): Promise<void>;
}
declare const window: Window & { paseoDesktop?: { browser?: BrowserBridge } };
interface EditorGuest extends HTMLElement {
  getWebContentsId(): number;
  getURL(): string;
  loadURL(
    url: string,
    options: { extraHeaders: string; postData: { type: "rawData"; bytes: Uint8Array }[] },
  ): Promise<void>;
}
function isGuest(el: HTMLElement): el is EditorGuest {
  return "getWebContentsId" in el && "loadURL" in el && "getURL" in el;
}
export function canEmbedEditor() {
  return (
    Platform.OS === "web" &&
    typeof window.paseoDesktop?.browser?.registerAttachedBrowser === "function"
  );
}

interface Page {
  id: string;
  guest: EditorGuest;
  surface: HTMLDivElement;
  anchor: HTMLDivElement | null;
  host: string;
  reuseId?: string;
  failed: boolean;
  onError?(): void;
  ready: Promise<void>;
}
const pages = new Map<string, Page>();
export function workbenchForFile(key: string) {
  const page = pages.get(key);
  if (!page || page.failed || !page.surface.isConnected) return undefined;
  return page.reuseId;
}
export function disposeEditor(id: string) {
  const page = pages.get(id);
  if (!page) return;
  pages.delete(id);
  page.onError?.();
  page.onError = undefined;
  page.surface.remove();
  void window.paseoDesktop?.browser?.unregisterWorkspaceBrowser(page.id).catch(() => {});
}
export function disposeEditors() {
  for (const id of pages.keys()) disposeEditor(id);
}
function park(page: Page) {
  page.anchor = null;
  page.guest.blur();
  page.surface.inert = true;
  page.surface.setAttribute("aria-hidden", "true");
  Object.assign(page.surface.style, {
    left: "0",
    top: "0",
    width: "1px",
    height: "1px",
    pointerEvents: "none",
    visibility: "hidden",
  });
}
function show(page: Page, anchor: HTMLDivElement) {
  const { left, top, width, height } = anchor.getBoundingClientRect();
  if (!width || !height) {
    park(page);
    return;
  }
  const focus = !page.anchor;
  page.anchor = anchor;
  page.surface.inert = false;
  page.surface.setAttribute("aria-hidden", "false");
  Object.assign(page.surface.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
    pointerEvents: "auto",
    visibility: "visible",
  });
  Object.assign(page.guest.style, { width: `${width}px`, height: `${height}px` });
  if (focus) page.guest.focus();
}

interface OpenPage {
  serverId: string;
  workspaceId: string;
  endpoint: EditorEndpoint;
  partition: string;
}
function createPage(input: OpenPage): Page {
  const browser = window.paseoDesktop?.browser;
  const guest = document.createElement("webview");
  if (!browser || !isGuest(guest)) throw new Error("请更新 Paseo 桌面端后重试");
  const id = `shellos-editor-${crypto.randomUUID()}`;
  const surface = document.createElement("div");
  surface.dataset.shellosEditor = id;
  Object.assign(surface.style, { position: "fixed", zIndex: "0", overflow: "hidden" });
  Object.assign(guest.style, {
    position: "absolute",
    top: "0",
    left: "0",
    display: "inline-flex",
    height: "800px",
    width: "1280px",
    border: "0",
  });
  guest.setAttribute("title", "Tode");
  guest.setAttribute("partition", input.partition);
  guest.setAttribute("src", "about:blank");
  const login = workbenchLogin(input.endpoint);
  const page: Page = {
    id,
    guest,
    surface,
    host: input.endpoint.host,
    reuseId: input.endpoint.reuseId,
    anchor: null,
    failed: false,
    ready: Promise.resolve(),
  };
  park(page);
  page.ready = new Promise<void>((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer);
      if (page.failed) return;
      page.failed = true;
      page.onError?.();
      reject(new Error("Tode 连接失败，请重试"));
    };
    const timer = setTimeout(fail, 30000);
    guest.addEventListener("did-fail-load", (event) => {
      if ("errorCode" in event && event.errorCode === -3) return;
      if ("isMainFrame" in event && !event.isMainFrame) return;
      fail();
    });
    guest.addEventListener("render-process-gone", fail);
    guest.addEventListener(
      "dom-ready",
      () => {
        const load = async () => {
          await browser.registerAttachedBrowser({
            partition: input.partition,
            browserId: id,
            serverId: input.serverId,
            workspaceId: input.workspaceId,
            webContentsId: guest.getWebContentsId(),
          });
          if (!surface.isConnected || page.failed) {
            await browser.unregisterWorkspaceBrowser(id);
            return;
          }
          await guest.loadURL(login.url, {
            extraHeaders: "Content-Type: application/x-www-form-urlencoded\n",
            postData: [{ type: "rawData", bytes: login.body }],
          });
          const current = new URL(guest.getURL());
          if (current.origin !== new URL(login.url).origin || current.pathname !== "/")
            throw new Error("Tode 登录失败");
          resolve();
        };
        void load()
          .catch(fail)
          .finally(() => clearTimeout(timer));
      },
      { once: true },
    );
  });
  surface.appendChild(guest);
  document.body.appendChild(surface);
  return page;
}

export async function connectEditor(
  serverId: string,
  workspaceId: string,
  endpoint: EditorEndpoint,
) {
  const key = JSON.stringify([serverId, endpoint.path]);
  let page = pages.get(key);
  if (page && (page.failed || page.host !== endpoint.host)) {
    disposeEditor(key);
    page = undefined;
  }
  if (!page) {
    const partition = await prepareBrowserPartition(serverId);
    page = pages.get(key) ?? createPage({ serverId, workspaceId, partition, endpoint });
    pages.set(key, page);
  }
  try {
    await page.ready;
  } catch (error) {
    if (pages.get(key) === page) disposeEditor(key);
    throw error;
  }
  return key;
}

export function Workbench({ pageKey, children }: { pageKey: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const page = pages.get(pageKey);
  const [failed, setFailed] = useState<Page>();
  const unavailable = !page || page.failed || failed === page;
  useLayoutEffect(() => {
    const anchor = ref.current;
    if (!anchor || !page || unavailable) return;
    const update = () => show(page, anchor);
    page.onError = () => setFailed(page);
    const observer = new ResizeObserver(update);
    observer.observe(anchor);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      if (page.anchor === anchor) {
        page.onError = undefined;
        park(page);
      }
    };
  }, [page, unavailable]);
  if (Platform.OS !== "web") return null;
  if (unavailable) return children;
  return createElement("div", {
    ref,
    style: { flex: 1, width: "100%", height: "100%", minHeight: 0 },
  });
}
