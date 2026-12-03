import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import { Activity, Pause, Play, X } from "lucide-react";
import {
  formatBytes,
  formatEta,
  formatSpeed,
  type TaskPhase,
  type TaskProgress,
} from "../lib/download";

const PHASE_LABEL: Record<TaskPhase, string> = {
  prepare: "准备",
  resolve: "解析",
  download: "下载",
  extract: "解压",
  natives: "解压",
  done: "完成",
  error: "失败",
  paused: "暂停",
  cancelled: "已取消",
};

const ORDER: Record<TaskPhase, number> = {
  prepare: 0,
  resolve: 0,
  download: 0,
  extract: 0,
  natives: 0,
  paused: 1,
  error: 2,
  done: 3,
  cancelled: 3,
};

const ACTIVE: TaskPhase[] = ["prepare", "resolve", "download", "extract", "natives"];

interface DownloadQueueProps {
  tasks: TaskProgress[];
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onCancel: (taskId: string) => void;
  onClear: () => void;
  /// 详细模式：补充大小、文件数、速度与剩余时间，供下载队列弹窗使用。
  detailed?: boolean;
}

export function DownloadQueue({
  tasks,
  onPause,
  onResume,
  onCancel,
  onClear,
  detailed = false,
}: DownloadQueueProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const items = list.querySelectorAll<HTMLElement>(".queue-item");
    if (items.length === 0) return;

    const tween = gsap.fromTo(
      items,
      { y: 8, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.26, stagger: 0.04, ease: "power3.out" }
    );

    return () => {
      tween.kill();
    };
  }, [tasks.length]);

  if (tasks.length === 0) return null;

  const visible = [...tasks].sort((left, right) => ORDER[left.phase] - ORDER[right.phase]);
  const active = tasks.filter((task) => ACTIVE.includes(task.phase));
  const speed = active.reduce((sum, task) => sum + task.speed, 0);
  const remaining = active.reduce(
    (sum, task) => sum + Math.max(0, task.totalBytes - task.doneBytes),
    0
  );
  const downloaded = tasks.reduce((sum, task) => sum + task.doneBytes, 0);
  const total = tasks.reduce((sum, task) => sum + task.totalBytes, 0);
  const running = active.length > 0;

  const percentOf = (task: TaskProgress) =>
    task.phase === "done"
      ? 100
      : task.totalBytes > 0
        ? Math.min(100, (task.doneBytes / task.totalBytes) * 100)
        : 0;

  const actionsOf = (task: TaskProgress) => (
    <div className="queue-actions">
      {ACTIVE.includes(task.phase) && (
        <button
          type="button"
          className="queue-btn"
          aria-label="暂停"
          title="暂停"
          onClick={() => onPause(task.taskId)}
        >
          <Pause size={12} />
        </button>
      )}
      {task.phase === "paused" && (
        <button
          type="button"
          className="queue-btn"
          aria-label="继续"
          title="继续"
          onClick={() => onResume(task.taskId)}
        >
          <Play size={12} />
        </button>
      )}
      {task.phase !== "done" && task.phase !== "cancelled" && (
        <button
          type="button"
          className="queue-btn"
          aria-label="取消"
          title="取消"
          onClick={() => onCancel(task.taskId)}
        >
          <X size={12} />
        </button>
      )}
    </div>
  );

  const itemOf = (task: TaskProgress) => {
    const percent = percentOf(task);
    const indeterminate = task.phase === "prepare" && task.totalBytes === 0;
    const eta = formatEta(task.totalBytes - task.doneBytes, task.speed);

    if (detailed) {
      return (
        <div
          className={`queue-item detailed${task.phase === "error" ? " error" : ""}`}
          key={task.taskId}
        >
          <div className="queue-row">
            <span className="queue-name" title={task.error || task.versionId}>
              <span className="queue-label">{task.versionId}</span>
              <span className={`queue-phase ${task.phase}`}>{PHASE_LABEL[task.phase]}</span>
            </span>
            <span className="queue-pct">
              {task.phase === "done"
                ? "完成"
                : indeterminate
                  ? "准备"
                  : `${Math.round(percent)}%`}
            </span>
            {actionsOf(task)}
          </div>

          <div className={`queue-track${indeterminate ? " indeterminate" : ""}`}>
            <div
              className="fill"
              style={indeterminate ? undefined : { width: `${percent}%` }}
            />
          </div>

          <div className="queue-detail">
            <span>
              {formatBytes(task.doneBytes)} / {formatBytes(task.totalBytes)}
            </span>
            {task.totalFiles > 0 && (
              <span>
                {task.doneFiles} / {task.totalFiles} 个文件
              </span>
            )}
            {task.speed > 0 && <span>{formatSpeed(task.speed)}</span>}
            {eta && <span>剩余 {eta}</span>}
            {task.error ? (
              <span className="queue-msg error">{task.error}</span>
            ) : (
              task.message &&
              task.phase !== "download" && <span className="queue-msg">{task.message}</span>
            )}
          </div>
        </div>
      );
    }

    const detail =
      task.phase === "download"
        ? `${formatBytes(task.doneBytes)} / ${formatBytes(task.totalBytes)} · ${task.doneFiles}/${task.totalFiles} 个文件`
        : task.message;

    return (
      <div className={`queue-item${task.phase === "error" ? " error" : ""}`} key={task.taskId}>
        <span className="queue-name" title={task.error || task.versionId}>
          <span className="queue-label">{task.versionId}</span>
          <span className="queue-sub">{detail}</span>
        </span>

        <div className={`queue-track${indeterminate ? " indeterminate" : ""}`}>
          <div className="fill" style={indeterminate ? undefined : { width: `${percent}%` }} />
        </div>

        <span className="queue-pct">
          {task.phase === "paused" || task.phase === "error" || task.phase === "cancelled"
            ? PHASE_LABEL[task.phase]
            : task.phase === "done"
              ? "完成"
              : indeterminate
                ? "准备"
                : `${Math.round(percent)}%`}
        </span>

        {actionsOf(task)}
      </div>
    );
  };

  return (
    <section className={`card queue-card${detailed ? " queue-detailed" : ""}`}>
      <div className="queue-head">
        {detailed ? (
          <span className="queue-meta">
            {running
              ? `${active.length} 个进行中 · ${formatSpeed(speed)} · 剩余 ${formatEta(remaining, speed) || "—"}`
              : `${tasks.length} 个任务 · 已完成 ${formatBytes(downloaded)}`}
          </span>
        ) : (
          <div className="queue-title">
            <Activity size={14} />
            下载队列
            <span className="queue-meta">
              {running
                ? `${active.length} 个进行中 · ${formatSpeed(speed)} · 剩余 ${formatEta(remaining, speed) || "—"}`
                : `${tasks.length} 个任务 · 已完成 ${formatBytes(downloaded)}`}
            </span>
          </div>
        )}
        <button type="button" className="queue-clear" onClick={onClear}>
          清除已完成
        </button>
      </div>

      {detailed && total > 0 && (
        <div className="queue-summary">
          <div className="queue-summary-track">
            <span style={{ width: `${Math.round((downloaded / total) * 100)}%` }} />
          </div>
          <span>
            总进度 {formatBytes(downloaded)} / {formatBytes(total)} ·{" "}
            {Math.round((downloaded / total) * 100)}%
          </span>
        </div>
      )}

      <div className="queue-list" ref={listRef}>
        {visible.map(itemOf)}
      </div>

      {!detailed &&
        tasks
          .filter((task) => task.phase === "error" && task.error)
          .map((task) => (
            <div className="queue-error" key={`error-${task.taskId}`}>
              {task.versionId}：{task.error}
            </div>
          ))}
    </section>
  );
}
