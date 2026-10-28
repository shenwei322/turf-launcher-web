import { useEffect, useState } from "react";
import { Minus, Square, X } from "lucide-react";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri) return;

    let unlisten: (() => void) | undefined;
    let disposed = false;

    (async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      if (disposed) return;
      setMaximized(await win.isMaximized());
      unlisten = await win.onResized(async () => {
        setMaximized(await win.isMaximized());
      });
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  if (!isTauri) return null;

  const run = async (kind: "min" | "max" | "close") => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    if (kind === "min") await win.minimize();
    else if (kind === "max") await win.toggleMaximize();
    else await win.close();
  };

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-actions">
        <button type="button" className="titlebar-btn" onClick={() => run("min")} aria-label="最小化">
          <Minus size={15} strokeWidth={1.6} />
        </button>
        <button
          type="button"
          className="titlebar-btn"
          onClick={() => run("max")}
          aria-label={maximized ? "还原" : "最大化"}
        >
          <Square size={maximized ? 10 : 9} strokeWidth={1.6} />
        </button>
        <button type="button" className="titlebar-btn close" onClick={() => run("close")} aria-label="关闭">
          <X size={15} strokeWidth={1.6} />
        </button>
      </div>
    </header>
  );
}
