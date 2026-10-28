import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Play } from "lucide-react";
import { GrassBlock } from "../components/GrassBlock";
import { Select } from "../components/Select";
import { LAUNCH_STEPS, loaderLabel, versions as demoVersions, type Loader } from "../data";
import {
  downloadApi,
  isDesktop,
  toLoader,
  type GameStatus,
  type InstalledVersion,
  type LauncherSettings,
} from "../lib/download";

interface HomePageProps {
  onToast: (message: string) => void;
  onLaunched: (versionId: string, loader: Loader, status: GameStatus) => void;
}

interface Entry {
  id: string;
  loader: Loader;
  note: string;
  date: string;
}

const keyOf = (id: string, loader: string) => `${id}:${loader}`;

function formatDate(modified: number) {
  if (!modified) return "本地已安装";
  const date = new Date(modified > 1e12 ? modified : modified * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function HomePage({ onToast, onLaunched }: HomePageProps) {
  const [entries, setEntries] = useState<Entry[]>(() =>
    demoVersions.map((version) => ({
      id: version.id,
      loader: version.loader,
      note: version.note,
      date: version.date,
    }))
  );
  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [selected, setSelected] = useState(() => keyOf(demoVersions[0].id, demoVersions[0].loader));
  const [launching, setLaunching] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");

  const rootRef = useRef<HTMLDivElement>(null);
  const tweenRef = useRef<gsap.core.Tween | null>(null);
  const toastRef = useRef(onToast);

  useLayoutEffect(() => {
    toastRef.current = onToast;
  });

  const current = entries.find((entry) => keyOf(entry.id, entry.loader) === selected) ?? entries[0];

  const options = entries.map((entry) => {
    const label = loaderLabel[entry.loader];
    return {
      value: keyOf(entry.id, entry.loader),
      label: entry.id,
      hint: label,
      sub: entry.note.startsWith(label) ? entry.note : `${label} · ${entry.note}`,
    };
  });

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;

    Promise.all([downloadApi.listInstalled(), downloadApi.getSettings()])
      .then(([installed, loadedSettings]) => {
        if (!alive) return;
        setSettings(loadedSettings);
        const list: Entry[] = installed.map((version: InstalledVersion) => ({
          id: version.id,
          loader: toLoader(version.loader),
          note: `${loaderLabel[toLoader(version.loader)]} · 本地`,
          date: formatDate(version.modified),
        }));
        if (!list.length) return;
        setEntries(list);
        setSelected(keyOf(list[0].id, list[0].loader));
      })
      .catch((error) => {
        if (alive) toastRef.current(error instanceof Error ? error.message : String(error));
      });

    return () => {
      alive = false;
    };
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.from(".page-head > *", {
        y: 10,
        opacity: 0,
        duration: 0.4,
        stagger: 0.06,
        ease: "power3.out",
      });
      gsap.from(".launch-bar", {
        y: 18,
        opacity: 0,
        duration: 0.55,
        ease: "power3.out",
        delay: 0.14,
      });
    }, root);

    return () => ctx.revert();
  }, []);

  useLayoutEffect(
    () => () => {
      tweenRef.current?.kill();
    },
    []
  );

  const handleLaunch = async () => {
    if (launching || !current) return;

    if (!isDesktop()) {
      onToast("启动游戏需在桌面窗口中运行");
      return;
    }

    setLaunching(true);
    setProgress(0);
    setStatus(LAUNCH_STEPS[0][1]);

    const state = { value: 0 };
    tweenRef.current = gsap.to(state, {
      value: 86,
      duration: 2.4,
      ease: "power1.out",
      onUpdate: () => {
        setProgress(state.value);
        const step =
          LAUNCH_STEPS.find(([limit]) => state.value <= limit) ?? LAUNCH_STEPS[LAUNCH_STEPS.length - 1];
        setStatus(step[1]);
      },
    });

    try {
      const launched = await downloadApi.startGame(current.id);
      tweenRef.current?.kill();
      setProgress(100);
      setStatus("游戏已启动");
      setLaunching(false);
      onLaunched(current.id, current.loader, launched);
    } catch (error) {
      tweenRef.current?.kill();
      setLaunching(false);
      setProgress(0);
      setStatus("");
      onToast(error instanceof Error ? error.message : String(error));
    }
  };

  const javaLabel = settings?.javaPath?.trim()
    ? settings.javaPath.split(/[\\/]/).slice(-2).join("\\")
    : "Java 自动选择";

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          <h1 className="page-title">启动游戏</h1>
        </div>
      </header>

      <div className="launch-bar card">
        <div className="launch-left">
          <GrassBlock size={46} />
          <div className="launch-version">
            <Select
              value={selected}
              options={options}
              onChange={setSelected}
              ariaLabel="选择版本"
              placement="top"
              triggerClassName="hero"
            />
            <div className="launch-sub">
              {current ? `${current.note} · ${current.date}` : "先在下载中心安装一个版本"}
            </div>
          </div>
        </div>

        <div className="launch-facts">
          {launching || progress > 0 ? (
            <div className="launch-status">
              <span className="status">{status}</span>
              <div className="launch-track">
                <div className="fill" style={{ width: `${progress}%` }} />
              </div>
              <span className="launch-pct">{Math.round(progress)}%</span>
            </div>
          ) : (
            <>
              <span>{settings?.memoryMb ?? 4096} MB 内存</span>
              <span>{javaLabel}</span>
              <span>{entries.length} 个本地版本</span>
            </>
          )}
        </div>

        <button
          type="button"
          className="btn primary launch-btn"
          disabled={launching || !current}
          onClick={handleLaunch}
        >
          <Play size={14} fill="currentColor" />
          {launching ? "启动中" : "启动游戏"}
        </button>
      </div>
    </div>
  );
}
