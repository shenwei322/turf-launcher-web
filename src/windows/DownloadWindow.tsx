import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { DownloadQueue } from "../components/DownloadQueue";
import { downloadApi, watchProgress, type TaskProgress } from "../lib/download";

export function DownloadWindow() {
  const [tasks, setTasks] = useState<TaskProgress[]>([]);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    let alive = true;

    downloadApi
      .listTasks()
      .then((list) => {
        if (alive) setTasks(list);
      })
      .catch(() => undefined);

    watchProgress((payload) => {
      if (payload.phase === "cancelled") {
        setTasks((prev) => prev.filter((task) => task.taskId !== payload.taskId));
        return;
      }
      setTasks((prev) => {
        const index = prev.findIndex((task) => task.taskId === payload.taskId);
        if (index === -1) return [...prev, payload];
        const next = [...prev];
        next[index] = payload;
        return next;
      });
    })
      .then((unlisten) => {
        if (alive) dispose = unlisten;
        else unlisten();
      })
      .catch(() => undefined);

    return () => {
      alive = false;
      dispose?.();
    };
  }, []);

  const run = (action: Promise<void>) => {
    action.catch(() => undefined);
  };

  return (
    <div className="dl-window">
      <header className="dl-window-bar" data-tauri-drag-region>
        <span className="dl-window-title" data-tauri-drag-region>
          下载队列
        </span>
        <button
          type="button"
          className="titlebar-btn close"
          aria-label="关闭"
          onClick={() => {
            void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
              getCurrentWindow().close()
            );
          }}
        >
          <X size={15} strokeWidth={1.6} />
        </button>
      </header>

      <div className="dl-window-body">
        {tasks.length === 0 ? (
          <div className="empty">暂无下载任务</div>
        ) : (
          <DownloadQueue
            compact
            tasks={tasks}
            onPause={(taskId) => run(downloadApi.pause(taskId))}
            onResume={(taskId) => run(downloadApi.resume(taskId))}
            onCancel={(taskId) => run(downloadApi.cancel(taskId))}
            onClear={() => {
              run(downloadApi.clearFinished());
              setTasks((prev) =>
                prev.filter((task) => !["done", "error", "cancelled"].includes(task.phase))
              );
            }}
          />
        )}
      </div>
    </div>
  );
}
