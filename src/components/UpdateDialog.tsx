import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ArrowDownToLine, RefreshCw, ShieldAlert } from "lucide-react";
import { Modal } from "./Modal";
import { Markdown } from "./Markdown";
import {
  formatBytes,
  formatDateTime,
  formatSpeed,
} from "../lib/launcherUpdate";
import type { LauncherUpdateController } from "../lib/useLauncherUpdate";

interface UpdateDialogProps {
  state: LauncherUpdateController;
}

export function UpdateDialog({ state }: UpdateDialogProps) {
  const { info, visible, phase, progress, error, mirror, setMirror } = state;
  const barRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    setCoverFailed(false);
  }, [info?.coverImage]);

  const downloading = phase === "downloading" || phase === "verifying";
  const finishing = phase === "ready" || phase === "installing";
  const showProgress = downloading || finishing || phase === "error";
  const percent = Math.min(100, Math.max(0, progress?.percent ?? 0));
  const total = progress?.total || info?.download.size || 0;
  const mirrors = info?.download.mirrors ?? [];
  const canDownload = Boolean(info?.download.url || mirrors.length);
  const closable = Boolean(info && !info.force && !downloading && !finishing);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const target = Math.max(0.004, Math.min(1, percent / 100));
    const tween = gsap.to(bar, { scaleX: target, duration: 0.32, ease: "power2.out" });
    return () => {
      tween.kill();
    };
  }, [percent, phase, visible]);

  useLayoutEffect(() => {
    const node = progressRef.current;
    if (!node || !showProgress) return;
    const tween = gsap.fromTo(
      node,
      { opacity: 0, y: 8 },
      { opacity: 1, y: 0, duration: 0.26, ease: "power2.out" }
    );
    return () => {
      tween.kill();
    };
  }, [showProgress]);

  if (!info) return null;

  const percentLabel = downloading
    ? percent > 0
      ? `${percent.toFixed(1)}%`
      : "连接中"
    : finishing
      ? "100%"
      : "";

  const phaseLabel = finishing
    ? "下载完成，正在重启启动器完成更新"
    : phase === "verifying"
      ? "正在校验更新包"
      : error
        ? "更新失败"
        : progress?.message || "正在下载更新";

  return (
    <Modal
      open={visible}
      title={info.force ? "强制更新" : "发现新版本"}
      onClose={state.close}
      width={620}
      className="update-modal"
      closable={closable}
    >
      <div className="update-hero" data-modal-item>
        <div className="update-hero-main">
          <span className={`update-badge${info.force ? " force" : ""}`}>
            {info.force ? "强制更新" : "新版本可用"}
          </span>
          <div className="update-version">
            <strong>v{info.version}</strong>
            <span>当前 v{info.current}</span>
          </div>
          <div className="update-meta">
            {info.publishedAt > 0 && <span>{formatDateTime(info.publishedAt)} 发布</span>}
            {info.download.size > 0 && <span>安装包 {formatBytes(info.download.size)}</span>}
            {info.packageType === "installer" && <span>安装器更新</span>}
            {mirrors.length > 0 && <span>{mirrors.length} 个备用节点</span>}
          </div>
        </div>
        <div className="update-hero-icon" aria-hidden="true">
          <ArrowDownToLine size={22} strokeWidth={1.7} />
        </div>
      </div>

      {info.force && (
        <div className="update-force-note" data-modal-item>
          <ShieldAlert size={15} />
          <span>管理员已将该版本设置为强制更新，完成更新前无法跳过。更新会自动替换启动器并重启。</span>
        </div>
      )}

      {info.coverImage && !coverFailed ? (
        <div className="update-cover" data-modal-item>
          <img
            src={info.coverImage}
            alt={`Turf Launcher ${info.version} 更新封面`}
            onError={() => setCoverFailed(true)}
          />
        </div>
      ) : null}

      <div className="update-notes" data-modal-item>
        <Markdown text={info.notes || "本次更新没有填写更新说明。"} />
      </div>

      {mirrors.length > 0 && !downloading && !finishing && (
        <div className="update-mirrors" data-modal-item>
          <div className="update-mirrors-head">下载节点</div>
          <div className="update-mirror-list">
            <button
              type="button"
              className={`update-mirror${mirror === "" ? " on" : ""}`}
              onClick={() => setMirror("")}
            >
              自动选择
            </button>
            {mirrors.map((item) => (
              <button
                type="button"
                key={item.url}
                className={`update-mirror${mirror === item.url ? " on" : ""}`}
                onClick={() => setMirror(item.url)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {showProgress && (
        <div className="update-progress" ref={progressRef}>
          <div className="update-progress-head">
            <span className="update-progress-label">
              {finishing && <RefreshCw size={13} className="spin" />}
              {phaseLabel}
            </span>
            <span className="update-progress-pct">{percentLabel}</span>
          </div>

          {!error && (
            <>
              <div className="update-progress-track">
                <div className="update-progress-fill" ref={barRef} />
              </div>
              <div className="update-progress-meta">
                <span>
                  {formatBytes(progress?.downloaded ?? 0)} / {formatBytes(total)}
                </span>
                {progress && progress.speed > 0 ? <span>{formatSpeed(progress.speed)}</span> : null}
              </div>
            </>
          )}

          {error && <div className="update-error">{error}</div>}
        </div>
      )}

      <div className="update-actions" data-modal-item>
        <div className="update-actions-note">
          {phase === "installing" || phase === "ready"
            ? "启动器即将自动退出并重新启动"
            : info.force
              ? "强制更新不可跳过"
              : "跳过只对当前版本生效，更高版本仍会提示"}
        </div>

        {downloading ? (
          <button type="button" className="btn outline" onClick={state.cancel}>
            取消下载
          </button>
        ) : finishing ? (
          <span className="update-finish-hint">正在重启…</span>
        ) : (
          <>
            {!info.force && (
              <button type="button" className="btn plain" onClick={state.skip}>
                跳过此版本
              </button>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={!canDownload}
              onClick={state.start}
            >
              {phase === "error" ? (
                <>
                  <RefreshCw size={14} /> 重新下载
                </>
              ) : (
                <>
                  <ArrowDownToLine size={14} /> 立即更新
                </>
              )}
            </button>
          </>
        )}
      </div>

      {!canDownload && <div className="update-missing">后台没有配置下载地址，暂时只能跳过该版本。</div>}
    </Modal>
  );
}
