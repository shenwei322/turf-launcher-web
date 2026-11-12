import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ArrowDownToLine, ArrowLeftRight, ArrowRight, ExternalLink, RefreshCw, ShieldAlert, Sparkles, Wrench } from "lucide-react";
import { Modal } from "./Modal";
import { Markdown } from "./Markdown";
import { openExternal } from "../lib/download";
import {
  formatBytes,
  formatDateTime,
  formatSpeed,
} from "../lib/launcherUpdate";
import type { LauncherUpdateController } from "../lib/useLauncherUpdate";

interface UpdateDialogProps {
  state: LauncherUpdateController;
}

const UPDATE_HEADING_ICONS = {
  更新内容: <Sparkles size={13} strokeWidth={2} />,
  修复: <Wrench size={13} strokeWidth={2} className="is-fix" />,
};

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
  const channelLabel = info.channel === "beta" ? "Beta 版" : "稳定版";

  return (
    <Modal
      open={visible}
      title={info.force ? "强制更新" : "发现新版本"}
      onClose={state.close}
      width={560}
      className="update-modal"
      closable={closable}
    >
      <div className="update-version-row" data-modal-item>
        <div className="update-version-path">
          <span>v{info.current}</span>
          <ArrowRight size={14} />
          <strong>v{info.version}</strong>
        </div>
        {info.releaseUrl ? (
          <button
            type="button"
            className="update-release-link"
            onClick={() => openExternal(info.releaseUrl)}
          >
            查看发布页
            <ExternalLink size={12} />
          </button>
        ) : null}
      </div>

      <div className={`update-channel-note${info.force ? " is-force" : ""}`} data-modal-item>
        {info.force ? <ShieldAlert size={15} /> : <ArrowLeftRight size={15} />}
        <span>
          {info.force
            ? "管理员已将该版本设置为强制更新，完成更新前无法跳过。"
            : `${channelLabel}通道更新。更新后将按该通道接收后续版本。`}
        </span>
      </div>

      {info.coverImage && !coverFailed ? (
        <div className="update-cover" data-modal-item>
          <img
            src={info.coverImage}
            alt={`Turf Launcher ${info.version} 更新封面`}
            onError={() => setCoverFailed(true)}
          />
        </div>
      ) : null}

      <section className="update-notes-card" data-modal-item>
        <header className="update-notes-head">
          <div className="update-notes-title">
            <strong>Turf Launcher v{info.version}</strong>
            <span className={`update-channel-badge${info.channel === "beta" ? " beta" : ""}`}>
              {channelLabel}
            </span>
          </div>
          <span className="update-notes-date">
            {info.publishedAt > 0 ? formatDateTime(info.publishedAt) : ""}
          </span>
        </header>
        <div className="update-notes">
          <Markdown
            text={info.notes || "本次更新没有填写更新说明。"}
            headingIcons={UPDATE_HEADING_ICONS}
          />
        </div>
      </section>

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
              {(finishing || phase === "verifying") && <RefreshCw size={13} className="spin" />}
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

      <footer className="update-actions" data-modal-item>
        <div className="update-actions-note">
          {phase === "installing" || phase === "ready"
            ? "启动器即将自动退出并重新启动"
            : info.force
              ? "强制更新不可跳过"
              : info.download.size > 0
                ? `安装包 ${formatBytes(info.download.size)}`
                : ""}
        </div>

        <div className="update-actions-buttons">
          {downloading ? (
            <button type="button" className="btn outline" onClick={state.cancel}>
              取消下载
            </button>
          ) : finishing ? (
            <span className="update-finish-hint">正在重启…</span>
          ) : (
            <>
              {!info.force && (
                <button type="button" className="btn" onClick={state.skip}>
                  下次再说
                </button>
              )}
              <button
                type="button"
                className="btn primary update-start"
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
      </footer>

      {!canDownload && <div className="update-missing">后台没有配置下载地址，暂时只能跳过该版本。</div>}
    </Modal>
  );
}
