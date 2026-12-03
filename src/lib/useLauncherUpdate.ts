import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isDesktop } from "./download";
import {
  downloadUrls,
  fileNameForUpdate,
  isAutoUpdateEnabled,
  isUpdateSkipped,
  launcherUpdateApi,
  markUpdateSkipped,
  watchUpdateProgress,
  type LauncherUpdate,
  type UpdateProgressEvent,
} from "./launcherUpdate";

export type UpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "verifying"
  | "ready"
  | "installing"
  | "error";

export interface LauncherUpdateController {
  info: LauncherUpdate | null;
  visible: boolean;
  phase: UpdatePhase;
  progress: UpdateProgressEvent | null;
  error: string;
  mirror: string;
  setMirror: (url: string) => void;
  start: () => void;
  cancel: () => void;
  skip: () => void;
  close: () => void;
}

type ToastFn = (text: string, kind?: "info" | "success" | "error") => void;

export function useLauncherUpdate(onToast: ToastFn): LauncherUpdateController {
  const [info, setInfo] = useState<LauncherUpdate | null>(null);
  const [visible, setVisible] = useState(false);
  const [phase, setPhase] = useState<UpdatePhase>("idle");
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [error, setError] = useState("");
  const [mirror, setMirror] = useState("");

  const checked = useRef(false);
  const cancelled = useRef(false);
  const busy = useRef(false);
  const toastRef = useRef(onToast);

  useLayoutEffect(() => {
    toastRef.current = onToast;
  });

  useEffect(() => {
    if (!isDesktop() || checked.current) return;
    checked.current = true;
    // 设置里关掉「启动时检查更新」后，本次启动不再打扰，手动检查仍可用。
    if (!isAutoUpdateEnabled()) return;

    setPhase("checking");
    launcherUpdateApi
      .check()
      .then((data) => {
        if (!data || !data.hasUpdate) {
          setPhase("idle");
          return;
        }
        if (!data.force && isUpdateSkipped(data.version)) {
          setPhase("idle");
          return;
        }
        setInfo(data);
        setMirror("");
        setProgress(null);
        setError("");
        setPhase("available");
        setVisible(true);
      })
      .catch(() => {
        // 启动检查失败不打扰用户，设置页仍可手动检查。
        setPhase("idle");
      });
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    watchUpdateProgress((payload) => {
      if (disposed) return;
      setProgress(payload);
      if (payload.phase === "verify") setPhase("verifying");
      if (payload.phase === "ready") setPhase("ready");
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const start = () => {
    if (!info || busy.current) return;
    if (!info.download.url && !info.download.mirrors?.length) {
      toastRef.current("更新服务没有提供下载地址，请联系管理员", "error");
      return;
    }

    busy.current = true;
    cancelled.current = false;
    setError("");
    setProgress({
      phase: "download",
      downloaded: 0,
      total: info.download.size || 0,
      percent: 0,
      speed: 0,
      url: "",
      message: "正在连接下载节点",
    });
    setPhase("downloading");

    const urls = downloadUrls(info, mirror);
    void launcherUpdateApi
      .download(urls, fileNameForUpdate(info), info.download.sha256 || null, info.download.size || null)
      .then(async (path) => {
        if (cancelled.current) {
          busy.current = false;
          setPhase("available");
          return;
        }
        setPhase("installing");
        // 让「正在重启」至少可见一帧，再交给替换脚本。
        await new Promise((resolve) => window.setTimeout(resolve, 700));
        await launcherUpdateApi.install(path, info.packageType || "portable");
        busy.current = false;
      })
      .catch((cause: unknown) => {
        busy.current = false;
        if (cancelled.current) {
          cancelled.current = false;
          setPhase("available");
          setError("");
          return;
        }
        setError(cause instanceof Error ? cause.message : String(cause));
        setPhase("error");
      });
  };

  const cancel = () => {
    if (phase !== "downloading" && phase !== "verifying") return;
    cancelled.current = true;
    void launcherUpdateApi.cancel().catch(() => undefined);
    setPhase("available");
    setError("");
  };

  const skip = () => {
    if (!info) return;
    if (info.force) {
      toastRef.current("该版本为强制更新，无法跳过", "info");
      return;
    }
    markUpdateSkipped(info.version);
    setVisible(false);
    setPhase("idle");
    busy.current = false;
    window.setTimeout(() => setInfo(null), 280);
  };

  return {
    info,
    visible,
    phase,
    progress,
    error,
    mirror,
    setMirror,
    start,
    cancel,
    skip,
    close: skip,
  };
}
