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
  download: "下载",
  natives: "解压",
  done: "完成",
  error: "失败",
  paused: "暂停",
  cancelled: "已取消",
};

const ORDER: Record<TaskPhase, number> = {
  prepare: 0,
  download: 0,
  natives: 0,
  paused: 1,
  error: 2,
  done: 3,
  cancelled: 3,
};

interface DownloadQueueProps {
  tasks: TaskProgress[];
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onCancel: (taskId: string) => void;
  onClear: () => void;
  compact?: boolean;
}

export function DownloadQueue({
  tasks,
  onPause,
  onResume,
  onCancel,
  onClear,
  compact = false,
}: DownloadQueueProps) {
  if (tasks.length === 0) return null;

  const visible = [...tasks].sort((left, right) => ORDER[left.phase] - ORDER[right.phase]);
  const active = tasks.filter(
    (task) => task.phase === "download" || task.phase === "prepare" || task.phase === "natives"
  );
  const speed = active.reduce((sum, task) => sum + task.speed, 0);
  const remaining = active.reduce(
    (sum, task) => sum + Math.max(0, task.totalBytes - task.doneBytes),
    0
  );
  const running = active.length > 0;

  return (
    <section className={`card queue-card${compact ? " queue-compact" : ""}`}>
      <div className="queue-head">
        <div className="queue-title">
          <Activity size={14} />
          下载队列
          <span className="queue-meta">
            {running
              ? `${active.length} 个进行中 · ${formatSpeed(speed)} · 剩余 ${formatEta(remaining, speed) || "—"}`
              : `${tasks.length} 个任务`}
          </span>
        </div>
        <button type="button" className="queue-clear" onClick={onClear}>
          清除已完成
        </button>
      </div>

      <div className="queue-list">
        {visible.map((task) => {
          const percent =
            task.phase === "done"
              ? 100
              : task.totalBytes > 0
                ? Math.min(100, (task.doneBytes / task.totalBytes) * 100)
                : 0;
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

              <div className="queue-track">
                <div className="fill" style={{ width: `${percent}%` }} />
              </div>

              <span className="queue-pct">
                {task.phase === "paused" || task.phase === "error" || task.phase === "cancelled"
                  ? PHASE_LABEL[task.phase]
                  : task.phase === "done"
                    ? "完成"
                    : `${Math.round(percent)}%`}
              </span>

              <div className="queue-actions">
                {(task.phase === "prepare" ||
                  task.phase === "download" ||
                  task.phase === "natives") && (
                  <button
                    type="button"
                    className="queue-btn"
                    aria-label="暂停"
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
                    onClick={() => onCancel(task.taskId)}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {tasks
        .filter((task) => task.phase === "error" && task.error)
        .map((task) => (
          <div className="queue-error" key={`error-${task.taskId}`}>
            {task.versionId}：{task.error}
          </div>
        ))}
    </section>
  );
}
