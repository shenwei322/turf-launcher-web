import type { PageId } from "../types";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Coffee, FileText, FolderOpen, Globe, Info, Monitor, RefreshCw, Settings, SlidersHorizontal } from "lucide-react";
import { BackLink } from "../components/BackLink";
import { JavaRuntimePanel } from "../components/JavaRuntimePanel";
import { Segmented } from "../components/Segmented";
import { Select } from "../components/Select";
import { Toggle } from "../components/Toggle";
import type { ToastKind } from "../lib/toast";
import {
  downloadApi,
  isDesktop,
  openExternal,
  type LauncherLayout,
  type LauncherSettings,
  type LogLevel,
  type MirrorId,
  type MirrorProbe,
  type TranslateApi,
  type UpdateInfo,
} from "../lib/download";

type Language = "zh" | "en";
type ListMode = "paged" | "infinite";
type SectionId = "launcher" | "java" | "logs" | "about";

interface SettingsSection {
  id: SectionId;
  label: string;
  Icon: typeof Monitor;
}

const SECTIONS: SettingsSection[] = [
  { id: "launcher", label: "启动器设置", Icon: Monitor },
  { id: "java", label: "Java 运行时", Icon: Coffee },
  { id: "logs", label: "日志与诊断", Icon: FileText },
  { id: "about", label: "关于", Icon: Info },
];

const SOURCE_ITEMS: { id: MirrorId; label: string; sub: string }[] = [
  { id: "official", label: "官方源", sub: "Mojang 直连" },
  { id: "bmclapi", label: "BMCLAPI 镜像", sub: "国内镜像" },
  { id: "custom", label: "自定义源", sub: "兼容 BMCLAPI 路径" },
];

const LIST_MODES: { value: ListMode; label: string }[] = [
  { value: "paged", label: "分页" },
  { value: "infinite", label: "滚动加载" },
];

const INTERFACE_LANGUAGES: { value: Language; label: string }[] = [
  { value: "zh", label: "简体中文" },
];

const TRANSLATE_APIS: { value: TranslateApi; label: string; hint?: string }[] = [
  { value: "mymemory", label: "MyMemory", hint: "(默认，有额度限制)" },
  { value: "google", label: "Google 翻译", hint: "(更快)" },
  { value: "bing", label: "Edge 翻译", hint: "(国内可达性好)" },
  { value: "youdao", label: "有道翻译", hint: "(中文支持好)" },
];

const LOG_LEVELS: { value: LogLevel; label: string }[] = [
  { value: "error", label: "错误" },
  { value: "warn", label: "警告" },
  { value: "info", label: "信息" },
  { value: "debug", label: "调试" },
];

const CONCURRENCY_MIN = 1;
const CONCURRENCY_MAX = 32;

interface SettingsPageProps {
  onToast: (message: string, kind?: ToastKind) => void;
  onBack: () => void;
  onNavigate: (page: PageId) => void;
}

function readSection(): SectionId {
  const value = window.location.hash.replace(/^#\/?/, "").split("/")[1];
  // 旧的 #settings/network 已并入启动器设置，直接落到合并后的分区。
  if (value === "network") return "launcher";
  return SECTIONS.some((section) => section.id === value) ? (value as SectionId) : "launcher";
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

export function SettingsPage({ onToast, onBack, onNavigate }: SettingsPageProps) {
  const [concurrency, setConcurrency] = useState(8);
  const [concurrencyDraft, setConcurrencyDraft] = useState<number | null>(null);
  const [probes, setProbes] = useState<MirrorProbe[]>([]);
  const [probing, setProbing] = useState(() => isDesktop());
  const [probeError, setProbeError] = useState("");
  const [active, setActive] = useState<SectionId>(readSection);
  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [layout, setLayout] = useState<LauncherLayout | null>(null);
  const [probingTranslate, setProbingTranslate] = useState(false);
  const [translateProbe, setTranslateProbe] = useState<{ ok: boolean; text: string } | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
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

    downloadApi
      .launcherLayout()
      .then((loaded) => {
        if (alive) setLayout(loaded);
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
        .then((result) => setProbes(Array.isArray(result) ? result : []))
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
        memoryAuto: true,
        javaArgs: "",
        curseforgeApiKey: settings?.curseforgeApiKey ?? "",
        listMode: "infinite",
        language: "zh",
        translateApi: "mymemory",
        errorReport: true,
        logLevel: "info",
      },
      true
    );
    onToast("已恢复默认设置");
  };

  const testTranslate = async () => {
    if (!isDesktop()) {
      onToast("测试翻译需在桌面窗口中运行");
      return;
    }
    setProbingTranslate(true);
    setTranslateProbe(null);
    try {
      const started = performance.now();
      const out = await downloadApi.translateText(
        "A lightweight rendering optimization mod that improves frame times on low-end GPUs."
      );
      const cost = Math.round(performance.now() - started);
      setTranslateProbe({ ok: true, text: `${out}（${cost} ms）` });
    } catch (error) {
      setTranslateProbe({
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setProbingTranslate(false);
    }
  };

  const openLogs = async () => {
    if (!isDesktop()) {
      onToast("打开日志目录需在桌面窗口中运行");
      return;
    }
    const dir = settings?.gameDir?.trim();
    if (!dir) return;
    try {
      await downloadApi.openPath(`${dir.replace(/[\\/]+$/, "")}\\logs`);
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    }
  };

  const openConfig = async () => {
    if (!isDesktop()) {
      onToast("打开配置目录需在桌面窗口中运行");
      return;
    }
    const dir = layout?.configDir?.trim();
    if (!dir) return;
    try {
      await downloadApi.openPath(dir);
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error));
    }
  };

  const checkUpdate = async () => {
    if (checkingUpdate) return;
    if (!isDesktop()) {
      onToast("检查更新需在桌面窗口中运行");
      return;
    }
    setCheckingUpdate(true);
    try {
      const info = await downloadApi.checkUpdate();
      setUpdate(info);
      onToast(
        info.hasUpdate ? `发现新版本 ${info.latest}（当前 ${info.current}）` : `已是最新版本 ${info.current}`,
        info.hasUpdate ? "info" : "success"
      );
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setCheckingUpdate(false);
    }
  };

  const updateHint = update
    ? update.hasUpdate
      ? `发现新版本 ${update.latest}，当前 ${update.current}`
      : `已是最新版本 ${update.current}`
    : "从自建更新服务读取最新版本，需要网络";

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
      gsap.from(".page-head > *", {
        y: 10,
        opacity: 0,
        duration: 0.4,
        stagger: 0.06,
        ease: "power3.out",
      });
    }, root);

    return () => ctx.revert();
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".setting-card",
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.34, stagger: 0.05, ease: "power3.out" }
      );
      gsap.fromTo(
        ".setting-row",
        { y: 6, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.26, stagger: 0.018, ease: "power2.out", delay: 0.08 }
      );
    }, root);

    return () => ctx.revert();
  }, [active]);

  const goTo = (id: SectionId) => {
    setActive(id);
  };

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
          <h1 className="page-title">
            <Settings className="page-title-icon" size={22} />
            设置
          </h1>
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
          {active === "launcher" && (
            <>
              <section className="card setting-card">
                <div className="setting-group-title">
                  <SlidersHorizontal className="setting-group-icon" size={14} />
                  基础设置
                </div>
                <div className="setting-hint">
                  这里改的是所有实例共用的默认值；单个实例的内存、Java 路径与 JVM 参数在「实例 → 设置 → 实例设置（覆盖全局）」里调整，留空即沿用这里。
                </div>                <button
                  type="button"
                  className="btn outline setting-link"
                  onClick={() => onNavigate("versions")}
                >
                  去实例页设置单个实例
                </button>

                <div className="setting-row">
                  <div className="setting-label">
                    <strong>版本隔离</strong>
                    <span>新安装的实例使用独立游戏目录；原版基础文件仍共享</span>
                  </div>
                  <div className="setting-control">
                    <Toggle
                      checked={settings?.isolated ?? true}
                      onChange={(next) => void persist({ isolated: next })}
                      label="版本隔离"
                    />
                  </div>
                </div>

                <div className="setting-row">
                  <div className="setting-label">
                    <strong>界面语言</strong>
                  </div>
                  <div className="setting-control">
                    <Select
                      value={settings?.language ?? "zh"}
                      options={INTERFACE_LANGUAGES}
                      onChange={(next) => void persist({ language: next as Language })}
                      ariaLabel="界面语言"
                      triggerClassName="setting-select"
                    />
                  </div>
                </div>

                <div className="setting-row">
                  <div className="setting-label">
                    <strong>翻译接口</strong>
                    <span>用于资源简介的中文翻译</span>
                  </div>
                  <div className="setting-control">
                    <Select
                      value={settings?.translateApi ?? "mymemory"}
                      options={TRANSLATE_APIS}
                      onChange={(next) => void persist({ translateApi: next as TranslateApi })}
                      ariaLabel="翻译接口"
                      triggerClassName="setting-select"
                    />
                    <button
                      type="button"
                      className="btn outline"
                      onClick={() => void testTranslate()}
                      disabled={!isDesktop() || probingTranslate}
                    >
                      {probingTranslate ? "测试中" : "测试"}
                    </button>
                  </div>
                </div>

                {translateProbe && (
                  <p className={`translate-probe${translateProbe.ok ? "" : " error"}`}>
                    {translateProbe.text}
                  </p>
                )}

                <div className="setting-row">
                  <div className="setting-label">
                    <strong>保留完整错误输出</strong>
                    <span>启动失败时把 stderr 全量写入日志</span>
                  </div>
                  <div className="setting-control">
                    <Toggle
                      checked={settings?.errorReport ?? true}
                      onChange={(next) => void persist({ errorReport: next })}
                      label="保留完整错误输出"
                    />
                  </div>
                </div>
              </section>

              <section className="card setting-card">
                <div className="setting-group-title">
                  <FolderOpen className="setting-group-icon" size={14} />
                  目录
                </div>

                <div className="setting-row setting-row-stack">
                  <div className="setting-label">
                    <strong>实例目录</strong>
                    <span>版本、库文件与游戏资源都落在这个目录</span>
                  </div>
                  <div className="setting-control">
                    <div className="path" title={settings?.gameDir}>
                      {settings?.gameDir || "读取中"}
                    </div>
                    <span className={`badge${layout?.portableGame ? " accent" : ""}`}>
                      {layout ? (layout.portableGame ? "便携" : "系统") : "读取中"}
                    </span>
                    <button
                      type="button"
                      className="btn outline"
                      onClick={() => void downloadApi.openGameDir()}
                      disabled={!isDesktop()}
                    >
                      <FolderOpen size={14} />
                      打开
                    </button>
                  </div>
                </div>

                <div className="setting-row setting-row-stack">
                  <div className="setting-label">
                    <strong>配置目录</strong>
                    <span>设置与账户文件；可执行文件同级存在 Turf 目录时自动使用便携布局</span>
                  </div>
                  <div className="setting-control">
                    <div className="path" title={layout?.configDir}>
                      {layout?.configDir || "读取中"}
                    </div>
                    <span className={`badge${layout?.portableConfig ? " accent" : ""}`}>
                      {layout ? (layout.portableConfig ? "便携" : "系统") : "读取中"}
                    </span>
                    <button
                      type="button"
                      className="btn outline"
                      onClick={() => void openConfig()}
                      disabled={!isDesktop() || !layout?.configDir}
                    >
                      <FolderOpen size={14} />
                      打开
                    </button>
                  </div>
                </div>
              </section>

              <section className="card setting-card">
                <div className="setting-group-title">
                  <Globe className="setting-group-icon" size={14} />
                  下载与网络
                </div>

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
                          setSettings((prev) =>
                            prev ? { ...prev, customMirror: value } : prev
                          );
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
                    <strong>社区资源镜像</strong>
                    <span>
                      Modrinth / CurseForge 自动在官方与 MCIM 国内镜像之间切换，无需开启代理
                    </span>
                  </div>
                  <div className="setting-control">
                    <span className="mirror-badge">
                      <Globe size={13} />
                      已启用
                    </span>
                  </div>
                </div>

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
                    <span>下载完成后按 SHA1 复核文件</span>
                  </div>
                  <div className="setting-control">
                    <Toggle
                      checked={settings?.verifyFiles ?? false}
                      onChange={(next) => void persist({ verifyFiles: next })}
                      label="校验已下载文件"
                    />
                  </div>
                </div>

                <div className="setting-row">
                  <div className="setting-label">
                    <strong>列表加载方式</strong>
                    <span>下载中心与社区资源共用：分页显示页码按钮，滚动加载在列表底部自动追加</span>
                  </div>
                  <div className="setting-control">
                    <Segmented
                      value={settings?.listMode === "infinite" ? "infinite" : "paged"}
                      options={LIST_MODES}
                      onChange={(next) => void persist({ listMode: next })}
                    />
                  </div>
                </div>
              </section>
            </>
          )}

          {active === "java" && <JavaRuntimePanel onToast={onToast} />}

          {active === "logs" && (
            <section className="card setting-card">
              <div className="setting-group-title">
                <FileText className="setting-group-icon" size={14} />
                日志
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>日志等级</strong>
                  <span>控制启动日志写入的详细程度，信息等级为默认</span>
                </div>
                <div className="setting-control">
                  <Select
                    value={settings?.logLevel ?? "info"}
                    options={LOG_LEVELS}
                    onChange={(next) => void persist({ logLevel: next as LogLevel })}
                    ariaLabel="日志等级"
                    triggerClassName="setting-select"
                  />
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>游戏日志</strong>
                  <span>启动输出写入实例目录下的 logs 文件夹</span>
                </div>
                <div className="setting-control">
                  <button
                    type="button"
                    className="btn outline"
                    onClick={() => void openLogs()}
                    disabled={!isDesktop()}
                  >
                    <FolderOpen size={14} />
                    打开目录
                  </button>
                </div>
              </div>
            </section>
          )}

          {active === "about" && (
            <section className="card setting-card">
              <div className="setting-group-title">
                <Info className="setting-group-icon" size={14} />
                关于
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>Turf Launcher {update?.current ?? "0.2.0"}</strong>
                  <span>下载、校验、Java 扫描与启动均为本地实现，不依赖远端服务</span>
                </div>
                <div className="setting-control">
                  <span className={`badge${isDesktop() ? " accent" : ""}`}>
                    {isDesktop() ? "桌面窗口" : "浏览器预览"}
                  </span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>检查更新</strong>
                  <span>{updateHint}</span>
                </div>
                <div className="setting-control">
                  <button
                    type="button"
                    className="btn outline"
                    disabled={checkingUpdate || !isDesktop()}
                    onClick={() => void checkUpdate()}
                  >
                    <RefreshCw size={14} className={checkingUpdate ? "spin" : undefined} />
                    检查更新
                  </button>
                  {update?.hasUpdate && update.url && (
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => openExternal(update.url)}
                    >
                      打开发布页
                    </button>
                  )}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>配置目录</strong>
                  <span>{layout?.configDir || "读取中"}</span>
                </div>
                <div className="setting-control">
                  <span className={`badge${layout?.portableConfig ? " accent" : ""}`}>
                    {layout ? (layout.portableConfig ? "便携" : "系统") : "读取中"}
                  </span>
                  <button
                    type="button"
                    className="btn outline"
                    onClick={() => void openConfig()}
                    disabled={!isDesktop() || !layout?.configDir}
                  >
                    <FolderOpen size={14} />
                    打开
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>全局提示</strong>
                  <span>操作结果统一在窗口右下角弹出，可手动关闭，悬停时暂停自动消失</span>
                </div>
                <div className="setting-control">
                  <button
                    type="button"
                    className="btn outline"
                    onClick={() => onToast("示例：下载队列已更新", "info")}
                  >
                    信息
                  </button>
                  <button
                    type="button"
                    className="btn outline"
                    onClick={() => onToast("示例：设置已保存", "success")}
                  >
                    成功
                  </button>
                  <button
                    type="button"
                    className="btn outline"
                    onClick={() => onToast("示例：下载失败，请检查网络连接", "error")}
                  >
                    错误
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
