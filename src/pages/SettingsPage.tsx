import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Cpu, Download, FileText, Info, Monitor, RefreshCw } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { Segmented } from "../components/Segmented";
import { Toggle } from "../components/Toggle";
import { open } from "@tauri-apps/plugin-dialog";
import {
  downloadApi,
  isDesktop,
  type LauncherSettings,
  type MirrorId,
  type MirrorProbe,
} from "../lib/download";

type Theme = "dark" | "light" | "system";
type Language = "zh" | "en";
type LogDays = "7 天" | "14 天" | "30 天";
type SectionId = "java" | "network" | "launcher" | "logs" | "about";

interface SettingsSection {
  id: SectionId;
  label: string;
  Icon: typeof Cpu;
}

const SECTIONS: SettingsSection[] = [
  { id: "java", label: "游戏与 Java", Icon: Cpu },
  { id: "network", label: "下载与网络", Icon: Download },
  { id: "launcher", label: "启动器", Icon: Monitor },
  { id: "logs", label: "日志与诊断", Icon: FileText },
  { id: "about", label: "关于", Icon: Info },
];

const SOURCE_ITEMS: { id: MirrorId; label: string; sub: string }[] = [
  { id: "official", label: "官方源", sub: "Mojang 直连" },
  { id: "bmclapi", label: "BMCLAPI 镜像", sub: "国内镜像" },
  { id: "custom", label: "自定义源", sub: "兼容 BMCLAPI 路径" },
];

const THEMES: { value: Theme; label: string; disabled?: boolean }[] = [
  { value: "dark", label: "深色" },
  { value: "light", label: "浅色", disabled: true },
  { value: "system", label: "跟随系统", disabled: true },
];

const LANGUAGES: { value: Language; label: string }[] = [
  { value: "zh", label: "简体中文" },
  { value: "en", label: "English" },
];

const LOG_DAYS: { value: LogDays; label: string }[] = [
  { value: "7 天", label: "7 天" },
  { value: "14 天", label: "14 天" },
  { value: "30 天", label: "30 天" },
];

const MEMORY_MIN = 1024;
const MEMORY_MAX = 16384;
const CONCURRENCY_MIN = 1;
const CONCURRENCY_MAX = 32;

interface SettingsPageProps {
  onToast: (message: string) => void;
  onBack: () => void;
}

function readSection(): SectionId {
  const value = window.location.hash.replace(/^#\/?/, "").split("/")[1];
  return SECTIONS.some((section) => section.id === value) ? (value as SectionId) : "java";
}

function rangeStyle(value: number, min: number, max: number) {
  const percent = ((value - min) / (max - min)) * 100;
  return {
    background: `linear-gradient(to right, var(--accent) 0%, var(--accent) ${percent}%, #e4e8ed ${percent}%, #e4e8ed 100%)`,
  };
}

function latencyTone(probe: MirrorProbe | undefined): string {
  if (!probe) return "idle";
  if (!probe.ok) return "fail";
  if (probe.latencyMs < 500) return "fast";
  if (probe.latencyMs < 1500) return "mid";
  return "slow";
}

function latencyText(probe: MirrorProbe | undefined): string {
  if (!probe) return "未检测";
  if (!probe.ok) return "不可用";
  return `${probe.latencyMs} ms`;
}

export function SettingsPage({ onToast, onBack }: SettingsPageProps) {
  const [memory, setMemory] = useState(4096);
  const [concurrency, setConcurrency] = useState(8);
  const [concurrencyDraft, setConcurrencyDraft] = useState<number | null>(null);
  const [probes, setProbes] = useState<MirrorProbe[]>([]);
  const [probing, setProbing] = useState(() => isDesktop());
  const [probeError, setProbeError] = useState("");
  const [theme, setTheme] = useState<Theme>("dark");
  const [language, setLanguage] = useState<Language>("zh");
  const [logDays, setLogDays] = useState<LogDays>("14 天");
  const [hideOnLaunch, setHideOnLaunch] = useState(true);
  const [snapshots, setSnapshots] = useState(false);
  const [crashAnalyze, setCrashAnalyze] = useState(true);
  const [active, setActive] = useState<SectionId>(readSection);
  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const probeIconRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;

    downloadApi
      .getSettings()
      .then((loaded) => {
        if (alive) setSettings(loaded);
      })
      .catch(() => undefined);

    return () => {
      alive = false;
    };
  }, []);

  const persist = async (patch: Partial<LauncherSettings>, silent = false) => {
    if (!settings) return;
    try {
      const saved = await downloadApi.saveSettings({ ...settings, ...patch });
      setSettings(saved);
      if (!silent) onToast("设置已保存");
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    }
  };

  const requestProbe = useCallback(
    () =>
      downloadApi
        .probeMirrors()
        .then((result) => setProbes(result))
        .catch((error) =>
          setProbeError(error instanceof Error ? error.message : String(error))
        )
        .finally(() => setProbing(false)),
    []
  );

  useEffect(() => {
    if (!isDesktop()) return;
    void requestProbe();
  }, [requestProbe]);

  const runProbe = () => {
    setProbing(true);
    setProbeError("");
    void requestProbe();
  };

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || probes.length === 0) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".src-option",
        { y: 8, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.3, stagger: 0.05, ease: "power3.out" }
      );
      gsap.fromTo(
        ".src-ms",
        { scale: 0.86, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.26, stagger: 0.05, ease: "back.out(2)" }
      );
    }, root);

    return () => ctx.revert();
  }, [probes]);

  useLayoutEffect(() => {
    const icon = probeIconRef.current;
    if (!icon) return;
    gsap.killTweensOf(icon);
    if (!probing) {
      gsap.set(icon, { rotate: 0 });
      return;
    }

    const spin = gsap.to(icon, {
      rotate: 360,
      duration: 1,
      ease: "none",
      repeat: -1,
      transformOrigin: "50% 50%",
    });

    return () => {
      spin.kill();
      gsap.set(icon, { rotate: 0 });
    };
  }, [probing]);

  const resetSettings = async () => {
    await persist(
      {
        mirror: "bmclapi",
        customMirror: "",
        autoMirror: true,
        connections: 32,
        verifyFiles: false,
        javaPath: "",
        username: "Player",
        memoryMb: 4096,
      },
      true
    );
    setMemory(4096);
    setMemoryDraft(null);
    onToast("已恢复默认设置");
  };

  const pickJava = async () => {
    if (!isDesktop()) {
      onToast("选择 Java 需在桌面窗口中运行");
      return;
    }

    const picked = await open({
      multiple: false,
      directory: false,
      title: "选择 java.exe",
      filters: [{ name: "Java", extensions: ["exe"] }],
    });
    if (typeof picked !== "string") return;
    await persist({ javaPath: picked });
  };

  useEffect(() => {
    const sync = () => setActive(readSection());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    if (readSection() !== active) window.location.hash = `settings/${active}`;
  }, [active]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.from(".settings-nav", {
        x: -8,
        opacity: 0,
        duration: 0.3,
        ease: "power2.out",
      });
    }, root);

    return () => ctx.revert();
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.from(".setting-card", {
        y: 14,
        opacity: 0,
        duration: 0.34,
        ease: "power3.out",
      });
    }, root);

    return () => ctx.revert();
  }, [active]);

  const goTo = (id: SectionId) => {
    setActive(id);
  };

  const memoryValue = memoryDraft ?? settings?.memoryMb ?? memory;
  const concurrencyValue = concurrencyDraft ?? settings?.connections ?? concurrency;

  const fastest = probes
    .filter((probe) => probe.ok)
    .reduce<MirrorProbe | undefined>(
      (best, probe) => (!best || probe.latencyMs < best.latencyMs ? probe : best),
      undefined
    );
  const autoMirror = settings?.autoMirror ?? false;
  const activeMirrorId: MirrorId =
    autoMirror && fastest ? fastest.id : (settings?.mirror ?? "bmclapi");

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          <BackLink onBack={onBack} />
          <h1 className="page-title">设置</h1>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn outline"
            onClick={resetSettings}
          >
            恢复默认
          </button>
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          {SECTIONS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={`settings-nav-item${active === id ? " on" : ""}`}
              aria-current={active === id ? "page" : undefined}
              onClick={() => goTo(id)}
            >
              <Icon size={15} strokeWidth={1.7} />
              {label}
            </button>
          ))}
        </nav>

        <div className="settings">
          {active === "java" && (
            <section className="card setting-card">
              <div className="setting-row">
                <div className="setting-label">
                  <strong>Java 路径</strong>
                </div>
                <div className="setting-control">
                  <div className="path">
                    {settings?.javaPath?.trim()
                      ? settings.javaPath
                      : "自动选择（按版本要求匹配）"}
                  </div>
                  <button type="button" className="btn outline" onClick={pickJava}>
                    浏览
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>离线用户名</strong>
                </div>
                <div className="setting-control">
                  <input
                    className="input"
                    value={settings?.username ?? ""}
                    placeholder="Player"
                    disabled={!settings}
                    onChange={(event) => {
                      const value = event.target.value;
                      setSettings((prev) => (prev ? { ...prev, username: value } : prev));
                    }}
                    onBlur={() => persist({ username: settings?.username ?? "Player" })}
                  />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>默认内存</strong>
                </div>
                <div className="setting-control">
                  <input
                    type="range"
                    min={MEMORY_MIN}
                    max={MEMORY_MAX}
                    step={512}
                    value={memoryValue}
                    style={rangeStyle(memoryValue, MEMORY_MIN, MEMORY_MAX)}
                    onChange={(event) => setMemoryDraft(Number(event.target.value))}
                    onPointerUp={() => {
                      if (memoryDraft === null) return;
                      setMemory(memoryDraft);
                      void persist({ memoryMb: memoryDraft });
                      setMemoryDraft(null);
                    }}
                  />
                  <span className="range-value">{memoryValue} MB</span>
                </div>
              </div>
            </section>
          )}

          {active === "network" && (
            <section className="card setting-card">
              <div className="setting-head">
                <div className="setting-label">
                  <strong>下载源</strong>
                  <span>用于版本清单、客户端与资源文件</span>
                </div>
                <button
                  type="button"
                  className="btn outline src-probe"
                  onClick={() => void runProbe()}
                  disabled={!isDesktop() || probing}
                >
                  <RefreshCw size={14} ref={probeIconRef} />
                  {probing ? "检测中" : "重新检测"}
                </button>
              </div>

              <div className="src-list">
                {SOURCE_ITEMS.map(({ id, label, sub }) => {
                  const probe = probes.find((item) => item.id === id);
                  const disabled = id === "custom" && !settings?.customMirror?.trim();
                  const current = activeMirrorId === id;

                  return (
                    <button
                      key={id}
                      type="button"
                      className={`src-option${current ? " on" : ""}`}
                      aria-pressed={current}
                      disabled={disabled}
                      onClick={() => void persist({ mirror: id, autoMirror: false })}
                    >
                      <span className="src-name">{label}</span>
                      <span className={`src-ms ${latencyTone(probe)}`}>
                        {probing && !probe ? "检测中" : latencyText(probe)}
                      </span>
                      <span className="src-sub">{sub}</span>
                    </button>
                  );
                })}
              </div>

              {probeError && <div className="setting-note danger">检测失败：{probeError}</div>}

              <div className="setting-row">
                <div className="setting-label">
                  <strong>自动选择最快下载源</strong>
                  <span>启动时与切换设置后重新检测延迟，忽略上方的固定选择</span>
                </div>
                <div className="setting-control">
                  <Toggle
                    checked={settings?.autoMirror ?? false}
                    onChange={(next) => {
                      void persist({ autoMirror: next }).then(() => {
                        if (next) runProbe();
                      });
                    }}
                    label="自动选择最快下载源"
                  />
                </div>
              </div>

              {settings?.mirror === "custom" && (
                <div className="setting-row">
                  <div className="setting-label">
                    <strong>自定义源地址</strong>
                    <span>按 BMCLAPI 路径规则拼接，留空则回退到 BMCLAPI</span>
                  </div>
                  <div className="setting-control">
                    <input
                      className="input"
                      value={settings.customMirror}
                      placeholder="https://bmclapi2.bangbang93.com"
                      onChange={(event) => {
                        const value = event.target.value;
                        setSettings((prev) => (prev ? { ...prev, customMirror: value } : prev));
                      }}
                      onBlur={() => {
                        void persist({ customMirror: settings.customMirror }).then(() =>
                          runProbe()
                        );
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="setting-row">
                <div className="setting-label">
                  <strong>并发下载数</strong>
                </div>
                <div className="setting-control">
                  <input
                    type="range"
                    min={CONCURRENCY_MIN}
                    max={CONCURRENCY_MAX}
                    value={concurrencyValue}
                    style={rangeStyle(concurrencyValue, CONCURRENCY_MIN, CONCURRENCY_MAX)}
                    onChange={(event) => setConcurrencyDraft(Number(event.target.value))}
                    onPointerUp={() => {
                      if (concurrencyDraft === null) return;
                      setConcurrency(concurrencyDraft);
                      void persist({ connections: concurrencyDraft });
                      setConcurrencyDraft(null);
                    }}
                  />
                  <span className="range-value">{concurrencyValue}</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>校验策略</strong>
                </div>
                <div className="setting-control">
                  <Toggle
                    checked={settings?.verifyFiles ?? false}
                    onChange={(next) => void persist({ verifyFiles: next })}
                    label="校验已下载文件"
                  />
                </div>
              </div>
            </section>
          )}

          {active === "launcher" && (
            <section className="card setting-card">
              <div className="setting-row">
                <div className="setting-label">
                  <strong>主题</strong>
                </div>
                <div className="setting-control">
                  <Segmented value={theme} options={THEMES} onChange={setTheme} />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>启动游戏后隐藏启动器</strong>
                </div>
                <div className="setting-control">
                  <Toggle
                    checked={hideOnLaunch}
                    onChange={setHideOnLaunch}
                    label="启动后隐藏启动器"
                  />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>显示快照版本</strong>
                </div>
                <div className="setting-control">
                  <Toggle checked={snapshots} onChange={setSnapshots} label="显示快照版本" />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>游戏语言</strong>
                </div>
                <div className="setting-control">
                  <Segmented value={language} options={LANGUAGES} onChange={setLanguage} />
                </div>
              </div>
            </section>
          )}

          {active === "logs" && (
            <section className="card setting-card">
              <div className="setting-row">
                <div className="setting-label">
                  <strong>游戏日志</strong>
                </div>
                <div className="setting-control">
                  <button type="button" className="btn outline" onClick={() => onToast("打开 logs 目录")}>
                    打开目录
                  </button>
                  <button type="button" className="btn outline" onClick={() => onToast("已导出诊断报告")}>
                    导出诊断
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>崩溃自动分析</strong>
                </div>
                <div className="setting-control">
                  <Toggle
                    checked={crashAnalyze}
                    onChange={setCrashAnalyze}
                    label="崩溃自动分析"
                  />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>日志保留</strong>
                </div>
                <div className="setting-control">
                  <Segmented value={logDays} options={LOG_DAYS} onChange={setLogDays} />
                </div>
              </div>
            </section>
          )}

          {active === "about" && (
            <section className="card setting-card">
              <div className="about-row">
                <div className="setting-label">
                  <strong>Turf Launcher 0.1.0</strong>
                </div>
                <div className="setting-control">
                  <button type="button" className="btn outline" onClick={() => onToast("已是最新版本")}>
                    检查更新
                  </button>
                  <button type="button" className="btn outline" onClick={() => onToast("反馈入口规划中")}>
                    反馈
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
