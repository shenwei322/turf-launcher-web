import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isDesktop } from "./download";

export const UPDATE_PROGRESS_EVENT = "launcher-update://progress";
export const UPDATE_SKIP_KEY = "turf.launcher.update.skipped";
export const UPDATE_AUTO_KEY = "turf.launcher.update.auto";

export interface LauncherUpdateMirror {
  name: string;
  url: string;
}

export interface LauncherUpdateDownload {
  url: string;
  sha256: string;
  size: number;
  mirrors: LauncherUpdateMirror[];
}

export interface LauncherUpdate {
  hasUpdate: boolean;
  current: string;
  version: string;
  title: string;
  notes: string;
  force: boolean;
  channel: string;
  publishedAt: number;
  releaseUrl: string;
  minSupported: string;
  packageType: "portable" | "installer" | string;
  coverImage?: string;
  download: LauncherUpdateDownload;
  checkedAt?: number;
}

export type UpdateEventPhase = "download" | "verify" | "ready" | "error" | string;

export interface UpdateProgressEvent {
  phase: UpdateEventPhase;
  downloaded: number;
  total: number;
  percent: number;
  speed: number;
  url: string;
  message: string;
}

export const launcherUpdateApi = {
  check() {
    return invoke<LauncherUpdate>("check_launcher_update");
  },
  download(urls: string[], fileName: string, sha256: string | null, size: number | null) {
    return invoke<string>("download_launcher_update", { urls, fileName, sha256, size });
  },
  cancel() {
    return invoke<void>("cancel_launcher_update");
  },
  install(path: string, packageType: string) {
    return invoke<void>("install_launcher_update", { path, packageType });
  },
};

export function watchUpdateProgress(
  handler: (event: UpdateProgressEvent) => void
): Promise<UnlistenFn> {
  if (!isDesktop()) return Promise.resolve(() => undefined);
  return listen<UpdateProgressEvent>(UPDATE_PROGRESS_EVENT, (event) => handler(event.payload));
}

export function isUpdateSkipped(version: string) {
  try {
    return window.localStorage.getItem(UPDATE_SKIP_KEY) === version;
  } catch {
    return false;
  }
}

export function markUpdateSkipped(version: string) {
  try {
    window.localStorage.setItem(UPDATE_SKIP_KEY, version);
  } catch {
    // 隐私模式下 localStorage 不可写，忽略即可，下次启动会再提示。
  }
}

/// 默认开启；只有明确写入 `off` 才关闭启动检查，旧版本没有这个键时行为不变。
export function isAutoUpdateEnabled() {
  try {
    return window.localStorage.getItem(UPDATE_AUTO_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setAutoUpdateEnabled(enabled: boolean) {
  try {
    window.localStorage.setItem(UPDATE_AUTO_KEY, enabled ? "on" : "off");
  } catch {
    // 写不进去就维持默认开启，不影响本次会话。
  }
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[index]}`;
}

export function formatSpeed(bytes: number) {
  return `${formatBytes(bytes)}/s`;
}

export function formatDateTime(timestamp: number) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function fileNameForUpdate(info: LauncherUpdate) {
  const raw = info.download.url.split("?")[0].split("/").pop() ?? "";
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, "");
  if (/\.(exe|msi)$/i.test(cleaned)) return cleaned;
  return info.packageType === "installer" ? "Turf.Launcher.Setup.exe" : "Turf.Launcher.Update.exe";
}

/// 下载顺序：用户选中的节点 → 主地址 → 其余节点；去重后交给 Rust 逐个重试。
export function downloadUrls(info: LauncherUpdate, preferred: string) {
  const urls = [
    preferred,
    info.download.url,
    ...(info.download.mirrors ?? []).map((mirror) => mirror.url),
  ].filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url));
  return Array.from(new Set(urls));
}
