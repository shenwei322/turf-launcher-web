import { useEffect, useMemo, useState } from "react";
import { McVersionIcon } from "./McVersionIcon";
import {
  Box,
  CheckCircle,
  ChevronDown,
  Circle,
  Database,
  LoaderCircle,
  Package,
  Palette,
  Pause,
  Play,
  Puzzle,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  formatSpeed,
  type TaskPhase,
  type TaskProgress,
} from "../lib/download";

/// 队列项没有名称以外的语义信息，类别、游戏版本与创建时间由发起下载的一方登记。
export interface TaskMeta {
  title: string;
  category: string;
  gameVersion: string;
  createdAt: number;
  iconUrl?: string;
}

const PHASE_LABEL: Record<TaskPhase, string> = {
  prepare: "待补全",
  resolve: "解析清单",
  download: "下载中",
  extract: "解压覆盖",
  natives: "解压中",
  done: "已完成",
  error: "失败",
  paused: "已暂停",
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

type FilterId = "all" | "active" | "paused" | "prepare" | "done" | "error";

const FILTERS: { id: FilterId; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "active", label: "下载中" },
  { id: "paused", label: "已暂停" },
  { id: "prepare", label: "待补全" },
  { id: "done", label: "已完成" },
  { id: "error", label: "失败" },
];

const CATEGORY_ICON: Record<string, typeof Box> = {
  原版游戏: Box,
  加载器: Box,
  模组: Puzzle,
  整合包: Package,
  资源包: Palette,
  数据包: Database,
  光影: Sun,
};

function matchFilter(task: TaskProgress, filter: FilterId) {
  if (filter === "all") return true;
  if (filter === "active") return ACTIVE.includes(task.phase);
  if (filter === "prepare") return task.phase === "prepare";
  return task.phase === filter;
}

function timeText(ms: number) {
  if (!ms) return "";
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function fallbackMeta(task: TaskProgress): TaskMeta {
  // 后端只给版本号与实例名，拿旧队列时按版本号形态粗略归类。
  const looksLikeVersion = /^\d+\.\d+(\.\d+)?/.test(task.versionId);
  return {
    title: task.instanceId || task.versionId,
    category: looksLikeVersion ? "原版游戏" : "其他",
    gameVersion: looksLikeVersion ? task.versionId : "",
    createdAt: 0,
    iconUrl: "",
  };
}

interface DownloadTasksProps {
  tasks: TaskProgress[];
  metaOf: (task: TaskProgress) => TaskMeta | undefined;
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onCancel: (taskId: string) => void;
  onClear: () => void;
}

const MODPACK_STEPS = [
  "下载整合包文件",
  "释放覆盖文件",
  "获取版本清单",
  "下载加载器安装器",
  "下载游戏资源文件",
  "下载加载器资源文件",
  "安装加载器",
  "校验与收尾",
];

const STEP_LABELS: Record<string, string[]> = {
  整合包: MODPACK_STEPS,
  原版游戏: ["获取版本清单", "下载游戏资源文件", "解压原生库", "校验与收尾"],
  加载器: ["获取加载器清单", "下载加载器安装器", "安装加载器", "校验与收尾"],
  其他: ["获取版本清单", "下载文件", "校验与收尾"],
};

interface TaskCardProps {
  task: TaskProgress;
  meta: TaskMeta;
  Icon: LucideIcon;
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onCancel: (taskId: string) => void;
}

function TaskCard({ task, meta, Icon, onPause, onResume, onCancel }: TaskCardProps) {
  const [iconFailed, setIconFailed] = useState(false);
  // 已完成的任务默认收成一行：步骤、速度曲线、文件数在收尾后只是噪音。
  const [open, setOpen] = useState(false);
  const done = task.phase === "done";
  const percent =
    task.phase === "done"
      ? 100
      : task.totalBytes > 0
        ? Math.min(100, (task.doneBytes / task.totalBytes) * 100)
        : 0;
  const indeterminate = task.phase === "prepare" && task.totalBytes === 0;
  const steps = STEP_LABELS[meta.category] ?? STEP_LABELS.其他;
  const activeStep =
    task.phase === "done"
      ? steps.length
      : Math.min(steps.length - 1, Math.floor((percent / 100) * steps.length));
  const stepPercent = Math.round(((percent * steps.length) / 100 - activeStep) * 100);
  const [speedHistory, setSpeedHistory] = useState<number[]>([]);

  useEffect(() => {
    if (!ACTIVE.includes(task.phase) || task.speed <= 0) return;
    setSpeedHistory((previous) => [...previous.slice(-11), task.speed]);
  }, [task.speed, task.phase]);

  const spark = useMemo(() => {
    const values = speedHistory.length > 1 ? speedHistory : [task.speed || 0, task.speed || 0];
    const max = Math.max(...values, 1);
    return values
      .map((value, index) => {
        const x = (index / Math.max(values.length - 1, 1)) * 100;
        const y = 30 - (value / max) * 26;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [speedHistory, task.speed]);

  return (
    <article className={`task-card phase-${task.phase}${done && !open ? " is-collapsed" : ""}`}>
      <div className="task-card-head">
        <span className={`task-icon ${task.phase}${meta.iconUrl ? " has-image" : ""}`}>
          {meta.iconUrl && !iconFailed ? (
            <img
              src={meta.iconUrl}
              alt=""
              className="task-icon-img"
              onError={() => setIconFailed(true)}
            />
          ) : meta.category === "原版游戏" && meta.gameVersion ? (
            <McVersionIcon size={28} version={meta.gameVersion} />
          ) : (
            <Icon size={18} strokeWidth={1.7} />
          )}
        </span>

        <div className="task-card-main">
          <div className="task-card-title">
            <strong title={meta.title}>{meta.title}</strong>
            <span className={`task-badge ${task.phase}`}>{PHASE_LABEL[task.phase]}</span>
          </div>
          <div className="task-card-sub">
            {meta.gameVersion && <span>Minecraft {meta.gameVersion}</span>}
            {meta.createdAt > 0 && <span>创建于 {timeText(meta.createdAt)}</span>}
          </div>
        </div>

        <div className="task-card-actions">
          {ACTIVE.includes(task.phase) && (
            <button
              type="button"
              className="task-btn"
              aria-label="暂停"
              title="暂停"
              onClick={() => onPause(task.taskId)}
            >
              <Pause size={14} />
            </button>
          )}
          {task.phase === "paused" && (
            <button
              type="button"
              className="task-btn"
              aria-label="继续"
              title="继续"
              onClick={() => onResume(task.taskId)}
            >
              <Play size={14} />
            </button>
          )}
          {task.phase !== "done" && task.phase !== "cancelled" && (
            <button
              type="button"
              className="task-btn"
              aria-label="取消"
              title="取消"
              onClick={() => onCancel(task.taskId)}
            >
              <X size={14} />
            </button>
          )}
          {done && (
            <button
              type="button"
              className="task-btn"
              aria-expanded={open}
              aria-label={open ? "收起步骤" : "展开步骤"}
              title={open ? "收起步骤" : "展开步骤"}
              onClick={() => setOpen((value) => !value)}
            >
              <ChevronDown
                size={14}
                style={{
                  transform: open ? "rotate(180deg)" : "none",
                  transition: "transform 0.18s ease",
                }}
              />
            </button>
          )}
        </div>
      </div>

      <div className={`task-track${indeterminate ? " indeterminate" : ""}`}>
        <span
          className="task-fill"
          style={indeterminate ? undefined : { width: `${percent}%` }}
        />
      </div>

      <div className="task-card-detail">
        <div className="task-steps">
          {steps.map((label, index) => (
            <div
              className={`task-step${index < activeStep ? " done" : index === activeStep ? " active" : ""}`}
              key={label}
            >
              <span className="task-step-dot">
                {index < activeStep ? (
                  <CheckCircle size={13} />
                ) : index === activeStep && task.phase !== "done" ? (
                  <LoaderCircle size={13} className="spin" />
                ) : (
                  <Circle size={13} />
                )}
              </span>
              <span>{label}</span>
            </div>
          ))}
        </div>

        <div className="task-side">
          <svg className="task-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
            <path d={`M0,30 ${spark} L100,30 Z`} fill="rgba(63, 157, 87, 0.1)" stroke="none" />
            <polyline points={spark} fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
          <span className="task-speed-value">
            {task.speed > 0 ? formatSpeed(task.speed) : "—"}
          </span>
          <span className="task-step-percent">
            {task.phase === "done" ? "100%" : `${Math.max(stepPercent, 0)}%`}
          </span>
        </div>
      </div>

      <div className="task-card-footer">
        <span>
          {task.error
            ? task.error
            : task.message || `${steps[activeStep] || PHASE_LABEL[task.phase]} (${Math.round(percent)}%)`}
        </span>
        <span>
          {task.totalFiles > 0 ? `${task.doneFiles}/${task.totalFiles} 文件 ` : ""}
          {Math.round(percent)}%
        </span>
      </div>
    </article>
  );
}

export function DownloadTasks({
  tasks,
  metaOf,
  onPause,
  onResume,
  onCancel,
  onClear,
}: DownloadTasksProps) {
  const [filter, setFilter] = useState<FilterId>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const infoOf = (task: TaskProgress) => metaOf(task) ?? fallbackMeta(task);

  const visible = tasks.filter((task) => matchFilter(task, filter));
  const sorted = [...visible].sort((left, right) => ORDER[left.phase] - ORDER[right.phase]);

  const groups: { category: string; items: TaskProgress[] }[] = [];
  for (const task of sorted) {
    const category = infoOf(task).category;
    const group = groups.find((entry) => entry.category === category);
    if (group) group.items.push(task);
    else groups.push({ category, items: [task] });
  }

  const runningOf = (items: TaskProgress[]) =>
    items.filter((task) => ACTIVE.includes(task.phase)).length;

  const toggleGroup = (category: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  return (
    <section className="tasks-view">
      <header className="tasks-head">
        <p className="tasks-hint">共 {tasks.length} 个任务</p>
        <button type="button" className="btn outline" onClick={onClear}>
          清除已完成/失败
        </button>
      </header>

      <div className="tasks-filters">
        {FILTERS.map((entry) => {
          const count = tasks.filter((task) => matchFilter(task, entry.id)).length;
          return (
            <button
              key={entry.id}
              type="button"
              className={`tasks-filter${filter === entry.id ? " on" : ""}`}
              onClick={() => setFilter(entry.id)}
            >
              {entry.label}
              <em>{count}</em>
            </button>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <div className="tasks-empty">这个分类下没有任务</div>
      ) : (
        groups.map((group) => {
          const Icon = CATEGORY_ICON[group.category] ?? Box;
          const running = runningOf(group.items);
          const open = !collapsed.has(group.category);
          return (
            <section className="tasks-group" key={group.category}>
              <button
                type="button"
                className={`tasks-group-head${open ? "" : " collapsed"}`}
                onClick={() => toggleGroup(group.category)}
                aria-expanded={open}
              >
                <ChevronDown size={14} className="tasks-group-caret" />
                <Icon size={14} strokeWidth={1.8} />
                <span className="tasks-group-name">{group.category}</span>
                <span className="tasks-group-count">{group.items.length}</span>
                {running > 0 && <span className="tasks-group-running">{running} 个进行中</span>}
              </button>

              {open && (
                <div className="tasks-list">
                  {group.items.map((task) => (
                    <TaskCard
                      key={task.taskId}
                      task={task}
                      meta={infoOf(task)}
                      Icon={Icon}
                      onPause={onPause}
                      onResume={onResume}
                      onCancel={onCancel}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })
      )}
    </section>
  );
}
