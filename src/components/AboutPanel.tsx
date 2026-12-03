import { useEffect, useState } from "react";
import {
  Boxes,
  ExternalLink,
  GitBranch,
  Info,
  Layers,
  RefreshCw,
  Rocket,
  ShieldCheck,
} from "lucide-react";
import { Toggle } from "./Toggle";
import type { ToastKind } from "../lib/toast";
import {
  downloadApi,
  isDesktop,
  openExternal,
  type LauncherLayout,
  type LauncherSystemInfo,
  type UpdateInfo,
} from "../lib/download";
import {
  isAutoUpdateEnabled,
  setAutoUpdateEnabled as persistAutoUpdate,
} from "../lib/launcherUpdate";

const REPO_URL = "https://github.com/shenwei322/turf-launcher-web";
const ISSUE_URL = `${REPO_URL}/issues`;

/**
 * 依赖清单与 package.json / src-tauri/Cargo.toml 保持一致；
 * 这里只做分组展示，增删依赖时同步这张表。
 */
const RUST_DEPENDENCIES: { group: string; items: string[] }[] = [
  { group: "运行时与插件", items: ["tauri", "tauri-plugin-dialog", "tauri-plugin-opener"] },
  { group: "网络与异步", items: ["reqwest", "tokio", "futures-util"] },
  { group: "序列化与校验", items: ["serde", "serde_json", "sha1", "sha2"] },
  { group: "归档", items: ["zip"] },
  { group: "系统集成（Windows）", items: ["winreg"] },
];

const NPM_DEPENDENCIES: { group: string; items: string[] }[] = [
  { group: "核心框架", items: ["react", "react-dom"] },
  { group: "动效与图标", items: ["gsap", "lucide-react"] },
  { group: "桌面桥接", items: ["@tauri-apps/api", "@tauri-apps/plugin-dialog"] },
  {
    group: "构建与检查（开发）",
    items: ["vite", "@vitejs/plugin-react", "typescript", "oxlint", "@tauri-apps/cli"],
  },
  { group: "类型定义（开发）", items: ["@types/node", "@types/react", "@types/react-dom"] },
];

const REFERENCES: { name: string; note: string }[] = [
  { name: "PCL2 / PCL-CE", note: "便携目录形态（同级 `Turf` + `.minecraft`）的参照" },
  { name: "HMCL", note: "原版版本解析、任务链与日志诊断思路的参照" },
  { name: "Qomicex Launcher", note: "进程边界与后端分层的参照" },
];

interface AboutPanelProps {
  onToast: (message: string, kind?: ToastKind) => void;
}

function formatMemory(megabytes: number) {
  if (!Number.isFinite(megabytes) || megabytes <= 0) return "未知";
  return `${(megabytes / 1024).toFixed(1)} GB`;
}

export function AboutPanel({ onToast }: AboutPanelProps) {
  const [system, setSystem] = useState<LauncherSystemInfo | null>(null);
  const [layout, setLayout] = useState<LauncherLayout | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [autoUpdate, setAutoUpdate] = useState(() => isAutoUpdateEnabled());
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const desktop = isDesktop();

  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    void Promise.all([downloadApi.systemInfo(), downloadApi.launcherLayout()])
      .then(([info, where]) => {
        if (disposed) return;
        setSystem(info);
        setLayout(where);
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [desktop]);

  const checkUpdate = async () => {
    if (checking) return;
    if (!desktop) {
      onToast("检查更新需在桌面窗口中运行");
      return;
    }
    setChecking(true);
    try {
      const info = await downloadApi.checkUpdate();
      setUpdate(info);
      onToast(
        info.hasUpdate
          ? `发现新版本 ${info.latest}（当前 ${info.current}）`
          : `已是最新版本 ${info.current}`,
        info.hasUpdate ? "info" : "success"
      );
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setChecking(false);
    }
  };

  const toggleAutoUpdate = (next: boolean) => {
    setAutoUpdate(next);
    persistAutoUpdate(next);
    onToast(next ? "启动时将自动检查更新" : "已关闭启动时的自动检查");
  };

  const openConfigDir = async () => {
    const dir = layout?.configDir?.trim();
    if (!dir) return;
    try {
      await downloadApi.openPath(dir);
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const configValue = (
    <span className="about-item-value is-mono">
      {layout?.configDir ?? (desktop ? "读取中" : "浏览器预览")}
    </span>
  );

  const updateHint = checking
    ? "正在检查更新"
    : update
      ? update.hasUpdate
        ? `发现新版本 ${update.latest}，当前 ${update.current}`
        : `已是最新版本 ${update.current}`
      : "手动检查一次更新服务";

  const version = system?.appVersion ?? update?.current ?? "0.2.3";
  const osLabel = system
    ? [system.osName, system.osVersion].filter(Boolean).join(" · ")
    : desktop
      ? "读取中"
      : "浏览器预览";

  const renderDeps = (title: string, groups: typeof RUST_DEPENDENCIES, Icon: typeof Boxes) => {
    const total = groups.reduce((sum, group) => sum + group.items.length, 0);
    return (
      <section className="about-block">
        <div className="about-block-title">
          <Icon size={13} />
          {title}
          <span className="badge">{total}</span>
        </div>
        <div className="card about-dep">
          {groups.map((group) => {
            const key = `${title}/${group.group}`;
            const open = openGroup === key;
            return (
              <div key={group.group} className="about-dep-group">
                <button
                  type="button"
                  className="about-dep-head"
                  aria-expanded={open}
                  onClick={() => setOpenGroup(open ? null : key)}
                >
                  <span>{group.group}</span>
                  <span className="about-dep-count">{group.items.length}</span>
                </button>
                {open && (
                  <ul className="about-dep-list">
                    {group.items.map((item) => (
                      <li key={item} className="about-dep-item">
                        {item}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="about-stack">
      <section className="about-block">
        <div className="about-block-title">
          <Info size={13} />
          关于 Glimmer
        </div>
        <div className="card about-hero">
          <img className="about-hero-logo" src="/glimmer-icon.png" alt="" width={52} height={52} />
          <div className="about-hero-text">
            <div className="about-hero-name">
              Glimmer
              <span className="badge accent">{version}</span>
              <span className="badge">{desktop ? "桌面窗口" : "浏览器预览"}</span>
            </div>
            <div className="about-hero-sub">
              本地完成下载、SHA1 校验、Java 扫描与启动，不依赖远端服务
            </div>
          </div>
          <div className="about-hero-actions">
            <button type="button" className="btn outline" onClick={() => openExternal(ISSUE_URL)}>
              <ExternalLink size={14} />
              反馈
            </button>
            <button type="button" className="btn outline" onClick={() => openExternal(REPO_URL)}>
              <GitBranch size={14} />
              查看仓库
            </button>
          </div>
        </div>
      </section>

      <section className="about-block">
        <div className="about-block-title">
          <ShieldCheck size={13} />
          版本信息
        </div>
        <div className="card about-grid">
          <div className="about-item">
            <span className="about-item-label">应用版本</span>
            <span className="about-item-value">
              {version}
              <span className="badge">{desktop ? "稳定版" : "预览"}</span>
            </span>
          </div>
          <div className="about-item">
            <span className="about-item-label">构建哈希</span>
            <span className="about-item-value is-mono">{system?.buildHash ?? "读取中"}</span>
          </div>
          <div className="about-item">
            <span className="about-item-label">操作系统</span>
            <span className="about-item-value">{osLabel}</span>
          </div>
          <div className="about-item">
            <span className="about-item-label">系统架构</span>
            <span className="about-item-value">{system?.arch ?? "读取中"}</span>
          </div>
          <div className="about-item">
            <span className="about-item-label">内存</span>
            <span className="about-item-value">{system ? formatMemory(system.totalMb) : "读取中"}</span>
          </div>
          <div className="about-item">
            <span className="about-item-label">配置目录</span>
            <span className="about-item-value">
              {configValue}
              <button
                type="button"
                className="btn outline about-mini-btn"
                onClick={() => void openConfigDir()}
                disabled={!desktop || !layout?.configDir}
              >
                打开
              </button>
            </span>
          </div>
        </div>
      </section>

      <section className="about-block">
        <div className="about-block-title">
          <Rocket size={13} />
          更新
        </div>
        <div className="card about-dep">
          <div className="about-row">
            <div className="about-row-text">
              <strong>{updateHint}</strong>
              <span>更新服务由自建接口提供，校验 SHA256 后替换安装</span>
            </div>
            <div className="about-actions">
              <button
                type="button"
                className="btn outline"
                disabled={checking || !desktop}
                onClick={() => void checkUpdate()}
              >
                <RefreshCw size={14} className={checking ? "spin" : undefined} />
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
          <div className="about-row">
            <div className="about-row-text">
              <strong>启动时检查更新</strong>
              <span>关闭后启动不再请求更新服务，仍可在这里手动检查</span>
            </div>
            <Toggle checked={autoUpdate} onChange={toggleAutoUpdate} label="启动时检查更新" />
          </div>
        </div>
      </section>

      {renderDeps("后端依赖 · Rust", RUST_DEPENDENCIES, Layers)}
      {renderDeps("前端依赖 · npm", NPM_DEPENDENCIES, Boxes)}

      <section className="about-block">
        <div className="about-block-title">
          <Info size={13} />
          参考项目
          <span className="badge">仅借鉴架构与算法</span>
        </div>
        <div className="card about-dep">
          {REFERENCES.map((item) => (
            <div key={item.name} className="about-row">
              <div className="about-row-text">
                <strong>{item.name}</strong>
                <span>{item.note}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
