import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Info, Layers, X } from "lucide-react";
import { Modal } from "./Modal";
import { Select } from "./Select";
import { LoadingState } from "./LoadingState";
import { ErrorState } from "./ErrorState";
import {
  downloadApi,
  formatBytes,
  primaryFileOf,
  projectVersions,
  resolveDependencies,
  type InstalledVersion,
  type ProjectHit,
  type ProjectVersion,
  type ResolvedDependency,
} from "../lib/download";

export interface InstallEntry {
  url: string;
  fileName: string;
  sha1: string;
  size: number;
  name: string;
}

export interface InstallRequest {
  instance: InstalledVersion;
  kind: string;
  title: string;
  iconUrl: string;
  entries: InstallEntry[];
}

/// 整合包不走「装进某个实例」：由后端按清单要求建一个独立的新实例。
export interface PackInstallRequest {
  title: string;
  iconUrl: string;
  entries: InstallEntry[];
}

interface ResourceInstallDialogProps {
  open: boolean;
  project: ProjectHit | null;
  kind: string;
  /// 详情弹层已加载的版本列表；为空时由本组件按需拉取。
  versions: ProjectVersion[] | null;
  initialVersion: ProjectVersion | null;
  instances: InstalledVersion[];
  onClose: () => void;
  onInstall: (request: InstallRequest) => Promise<void>;
  onInstallPack: (request: PackInstallRequest) => Promise<void>;
}

const KIND_LABEL: Record<string, string> = {
  mod: "模组",
  resourcepack: "资源包",
  shader: "光影包",
  datapack: "数据包",
  modpack: "整合包",
};

/// 原版实例没有加载器，装不进 mod；其余资源类型不受影响。
function accepts(instance: InstalledVersion, kind: string) {
  return kind !== "mod" || instance.loader !== "原版";
}

function resourcesOf(
  resources: Awaited<ReturnType<typeof downloadApi.instanceResources>>,
  kind: string
) {
  if (kind === "resourcepack") return resources.resourcepacks;
  if (kind === "shader") return resources.shaders;
  if (kind === "datapack") return resources.datapacks;
  return resources.mods;
}

export function ResourceInstallDialog({
  open,
  project,
  kind,
  versions,
  initialVersion,
  instances,
  onClose,
  onInstall,
  onInstallPack,
}: ResourceInstallDialogProps) {
  const [instanceId, setInstanceId] = useState("");
  const [versionId, setVersionId] = useState("");
  const [loadedVersions, setLoadedVersions] = useState<ProjectVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState("");
  const [deps, setDeps] = useState<ResolvedDependency[]>([]);
  const [depsLoading, setDepsLoading] = useState(false);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  const [freeBytes, setFreeBytes] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const openedFor = useRef("");

  const title = project?.title ?? "";
  const isPack = kind === "modpack";
  const usable = useMemo(
    () => instances.filter((entry) => accepts(entry, kind)),
    [instances, kind]
  );
  const instance = usable.find((entry) => entry.id === instanceId) ?? null;

  const allVersions = versions ?? loadedVersions;

  const compatible = useMemo(() => {
    if (isPack) return allVersions;
    if (!instance) return [];
    return allVersions.filter((version) => {
      if (instance.gameVersion && !version.gameVersions.includes(instance.gameVersion)) return false;
      if (kind !== "mod") return true;
      if (version.loaders.length === 0) return true;
      return version.loaders.includes(instance.loader.toLowerCase());
    });
  }, [allVersions, instance, kind, isPack]);

  /// 与 Select 的兜底一致：选中值不在列表里时按第一项处理，避免「界面显示了版本、按钮却静默不响应」。
  const version = compatible.find((entry) => entry.id === versionId) ?? compatible[0] ?? null;

  useEffect(() => {
    if (!open) {
      openedFor.current = "";
      return;
    }
    const key = `${project?.id ?? ""}|${kind}`;
    if (openedFor.current === key) return;
    openedFor.current = key;
    seq.current += 1;
    setInstanceId("");
    setVersionId("");
    setError("");
    setStarting(false);
    setDeps([]);
    setLoadedVersions([]);
    setVersionsError("");
  }, [open, project?.id, kind]);

  // 实例列表可能晚于对话框打开才到位，空选时补一个默认实例。
  useEffect(() => {
    if (!open) return;
    if (instanceId && usable.some((entry) => entry.id === instanceId)) return;
    setInstanceId(usable[0]?.id ?? "");
  }, [open, instanceId, usable]);

  useEffect(() => {
    if (!open || !project || versions) return;
    let cancelled = false;
    const current = seq.current;
    setVersionsLoading(true);
    setVersionsError("");
    projectVersions(project)
      .then((list) => {
        if (!cancelled && current === seq.current) setLoadedVersions(list);
      })
      .catch((cause) => {
        if (!cancelled && current === seq.current) {
          setVersionsError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .finally(() => {
        if (!cancelled && current === seq.current) setVersionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, project, versions]);

  // 版本列表就绪后：优先沿用详情弹层选中的版本，否则落到第一个兼容版本。
  useEffect(() => {
    if (!open) return;
    if (versionId && compatible.some((entry) => entry.id === versionId)) return;
    const preferred = initialVersion
      ? compatible.find((entry) => entry.id === initialVersion.id)
      : undefined;
    setVersionId(preferred?.id ?? compatible[0]?.id ?? "");
  }, [open, compatible, initialVersion, versionId]);

  useEffect(() => {
    if (!open || !instance || isPack) {
      setInstalled(new Set());
      return;
    }
    let cancelled = false;
    downloadApi
      .instanceResources(instance.id)
      .then((resources) => {
        if (cancelled) return;
        setInstalled(
          new Set(resourcesOf(resources, kind).map((file) => file.name.toLowerCase()))
        );
      })
      .catch(() => {
        if (!cancelled) setInstalled(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [open, instance, kind, isPack]);

  useEffect(() => {
    setDeps([]);
    if (!open || kind !== "mod" || !version || !instance) return;
    if (project?.source !== "modrinth") return;
    let cancelled = false;
    setDepsLoading(true);
    resolveDependencies(version, instance.gameVersion, instance.loader.toLowerCase())
      .then((list) => {
        if (!cancelled) setDeps(list);
      })
      .catch(() => {
        if (!cancelled) setDeps([]);
      })
      .finally(() => {
        if (!cancelled) setDepsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, kind, version, instance, project?.source]);

  const pending = deps.filter(
    (dependency) =>
      dependency.file &&
      dependency.file.url &&
      !installed.has(dependency.file.fileName.toLowerCase())
  );
  const unresolved = deps.filter((dependency) => dependency.missing);

  // 前置检查：目标盘剩余空间，装之前先看会不会写到满盘。
  useEffect(() => {
    setFreeBytes(null);
    if (!open || isPack || !instance) return;
    let cancelled = false;
    downloadApi
      .resourceInstallDir(instance.id, kind)
      .then((dir) => downloadApi.diskSpace(dir))
      .then((space) => {
        if (!cancelled) setFreeBytes(space?.freeBytes ?? null);
      })
      .catch(() => {
        if (!cancelled) setFreeBytes(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isPack, instance, kind]);

  const mainFile = version ? primaryFileOf(version) : null;
  const totalBytes =
    (mainFile?.size ?? 0) +
    pending.reduce((sum, dependency) => sum + (dependency.file?.size ?? 0), 0);
  const incompatible = !isPack && Boolean(instance) && compatible.length === 0;
  const conflict = Boolean(mainFile) && installed.has(mainFile?.fileName.toLowerCase() ?? "");
  const spaceShort = freeBytes !== null && totalBytes > 0 && freeBytes < totalBytes;
  const missingCount = unresolved.length;
  const checksBlocked = incompatible || spaceShort;

  const handleInstall = async () => {
    if (!project) {
      setError("请先选择要安装的资源");
      return;
    }
    if (!version) {
      setError("请先选择要安装的版本");
      return;
    }
    const main = primaryFileOf(version);
    if (!main) {
      setError("该版本没有可下载的文件");
      return;
    }
    if (!main.url) {
      // CurseForge 里作者禁止第三方分发时 downloadUrl 为空，交给用户去项目页手动取。
      setError("该文件不提供直链下载，请打开项目页手动下载");
      return;
    }

    const entries: InstallEntry[] = [
      { url: main.url, fileName: main.fileName, sha1: main.sha1, size: main.size, name: title },
    ];

    if (isPack) {
      setStarting(true);
      setError("");
      try {
        await onInstallPack({ title, iconUrl: project.iconUrl, entries });
        onClose();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setStarting(false);
      }
      return;
    }

    if (!instance) {
      setError("请先选择要安装到的实例");
      return;
    }
    for (const dependency of pending) {
      if (!dependency.file) continue;
      entries.push({
        url: dependency.file.url,
        fileName: dependency.file.fileName,
        sha1: dependency.file.sha1,
        size: dependency.file.size,
        name: dependency.title,
      });
    }

    setStarting(true);
    setError("");
    try {
      await onInstall({
        instance,
        kind,
        title,
        iconUrl: project.iconUrl,
        entries,
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setStarting(false);
    }
  };

  const blocked = starting || depsLoading || !version || (!isPack && !instance) || checksBlocked;

  return (
    <Modal open={open} title={`安装 ${title}`} onClose={onClose} width={520}>
      <div className="res-install">
        <div className="res-install-head" data-modal-item>
          <span className={`dl-mark ${kind}`}>
            {project?.iconUrl ? (
              <img src={project.iconUrl} alt="" />
            ) : (
              <Layers size={22} />
            )}
          </span>
          <div className="res-install-head-main">
            <strong>{title}</strong>
            <span>
              {KIND_LABEL[kind] ?? "资源"}
              {project?.author ? ` · ${project.author}` : ""}
            </span>
          </div>
        </div>

        <div className="res-install-field" data-modal-item>
          <span className="res-install-label">
            {isPack ? "自动创建实例" : "安装到实例"}
          </span>
          {isPack ? (
            <p className="res-install-hint">
              不再选择已有实例：将按整合包清单自动安装对应游戏版本与加载器，安装完成后新建实例。
            </p>
          ) : usable.length === 0 ? (
            <p className="res-install-hint">
              {instances.length === 0
                ? "还没有实例，请先在「实例管理」里安装一个游戏版本"
                : "没有可接收该资源的实例：模组只能装进带加载器的实例"}
            </p>
          ) : (
            <div className="res-install-instances">
              {usable.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`res-install-instance${entry.id === instanceId ? " is-active" : ""}`}
                  onClick={() => setInstanceId(entry.id)}
                >
                  <span className="res-install-dot" aria-hidden="true" />
                  <span className="res-install-instance-main">
                    <strong>{entry.id}</strong>
                    <span>
                      {entry.gameVersion ? `MC ${entry.gameVersion}` : "版本未知"} · {entry.loader}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="res-install-field" data-modal-item>
          <span className="res-install-label">版本</span>
          {versionsLoading ? (
            <LoadingState label="正在读取版本列表" hint="从 Modrinth 获取可用文件" />
          ) : versionsError ? (
            <ErrorState message={versionsError} />
          ) : !isPack && !instance ? (
            <p className="res-install-hint">请先选择一个实例</p>
          ) : compatible.length === 0 ? (
            <p className="res-install-hint">
              {isPack
                ? "没有可安装的整合包版本"
                : `该实例（MC ${instance?.gameVersion || "未知"} · ${instance?.loader}）没有兼容的版本`}
            </p>
          ) : (
            <Select
              value={versionId}
              options={compatible.map((entry) => ({
                value: entry.id,
                label: entry.versionNumber || entry.name,
                sub: entry.gameVersions.slice(0, 4).join(" "),
                hint: entry.loaders.join(" / "),
              }))}
              onChange={setVersionId}
              ariaLabel="选择要安装的版本"
              triggerClassName="res-install-select"
            />
          )}
        </div>

        {kind === "mod" && project?.source === "modrinth" && instance && (
          <div className="res-install-field" data-modal-item>
            <span className="res-install-label">
              前置模组{pending.length > 0 ? ` · 待安装 ${pending.length}` : ""}
            </span>
            {depsLoading ? (
              <p className="res-install-hint">
                <span className="res-install-spin" aria-hidden="true" />
                正在解析前置模组
              </p>
            ) : deps.length === 0 ? (
              <p className="res-install-hint">没有前置模组</p>
            ) : (
              <ul className="res-install-deps">
                {deps.map((dependency) => {
                  const done =
                    Boolean(dependency.file) &&
                    installed.has(dependency.file?.fileName.toLowerCase() ?? "");
                  const noUrl = Boolean(dependency.file) && !dependency.file?.url;
                  return (
                    <li
                      key={dependency.projectId}
                      className={`res-install-dep${dependency.missing || noUrl ? " is-missing" : done ? " is-done" : ""}`}
                    >
                      <span className="res-install-dep-mark">
                        {dependency.iconUrl ? (
                          <img src={dependency.iconUrl} alt="" loading="lazy" />
                        ) : (
                          <Layers size={14} />
                        )}
                      </span>
                      <span className="res-install-dep-main">
                        <strong>{dependency.title}</strong>
                        <span>
                          {dependency.missing
                            ? "没有与该实例兼容的文件"
                            : noUrl
                              ? "不提供直链，需要手动下载"
                              : done
                                ? "已安装，本次跳过"
                                : dependency.versionNumber ||
                                  dependency.file?.fileName ||
                                  "待安装"}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {unresolved.length > 0 && (
              <p className="res-install-warn">
                有 {unresolved.length} 个前置在当前游戏版本 / 加载器下找不到文件，装好后可能无法启动。
              </p>
            )}
          </div>
        )}

        {kind === "mod" && project && project.source !== "modrinth" && (
          <p className="res-install-hint" data-modal-item>
            CurseForge 来源只安装本体，前置请按项目页说明手动补齐。
          </p>
        )}

        <div className="res-install-field" data-modal-item>
          <span className="res-install-label">
            前置检查
            {checksBlocked && <span className="res-check-blocked">有阻塞项</span>}
          </span>
          <ul className="res-check-list">
            <li
              className={`res-check${incompatible ? " is-fail" : isPack || !instance ? " is-skip" : " is-ok"}`}
            >
              <span className="res-check-mark">
                {incompatible ? <X size={13} /> : isPack || !instance ? <Info size={13} /> : <Check size={13} />}
              </span>
              <span className="res-check-text">
                <strong>实例兼容性</strong>
                <span>
                  {isPack
                    ? "整合包按清单新建实例，不校验现有实例"
                    : !instance
                      ? "选择实例后检查"
                      : incompatible
                        ? `该实例（MC ${instance.gameVersion || "未知"} · ${instance.loader}）没有兼容版本`
                        : `与 ${instance.id} 的 MC ${instance.gameVersion || "未知"} · ${instance.loader} 匹配`}
                </span>
              </span>
            </li>

            <li
              className={`res-check${
                missingCount > 0
                  ? " is-warn"
                  : isPack || kind !== "mod" || !instance || project?.source !== "modrinth"
                    ? " is-skip"
                    : " is-ok"
              }`}
            >
              <span className="res-check-mark">
                {missingCount > 0 ? (
                  <Info size={13} />
                ) : isPack || kind !== "mod" || !instance || project?.source !== "modrinth" ? (
                  <Info size={13} />
                ) : (
                  <Check size={13} />
                )}
              </span>
              <span className="res-check-text">
                <strong>前置依赖</strong>
                <span>
                  {isPack
                    ? "整合包按清单自建实例，不解析前置"
                    : kind !== "mod" || !instance
                      ? "该类型没有依赖解析"
                      : project?.source !== "modrinth"
                        ? "该来源不提供依赖信息，需按项目页手动补齐"
                        : depsLoading
                          ? "正在解析前置模组"
                          : deps.length === 0
                            ? "没有前置依赖"
                            : `可自动安装 ${pending.length} 个，已安装跳过 ${deps.length - pending.length - missingCount} 个${
                                missingCount > 0 ? `，${missingCount} 个缺失需手动补` : ""
                              }`}
                </span>
              </span>
            </li>

            <li className={`res-check${conflict ? " is-warn" : mainFile ? " is-ok" : " is-skip"}`}>
              <span className="res-check-mark">
                {conflict ? <Info size={13} /> : mainFile ? <Check size={13} /> : <Info size={13} />}
              </span>
              <span className="res-check-text">
                <strong>同名文件</strong>
                <span>
                  {conflict
                    ? `${mainFile?.fileName} 已在该实例里，安装会覆盖`
                    : mainFile
                      ? "目标目录没有同名文件"
                      : "当前版本没有可下载文件"}
                </span>
              </span>
            </li>

            <li
              className={`res-check${
                spaceShort ? " is-fail" : freeBytes === null || totalBytes === 0 ? " is-skip" : " is-ok"
              }`}
            >
              <span className="res-check-mark">
                {spaceShort ? (
                  <X size={13} />
                ) : freeBytes === null || totalBytes === 0 ? (
                  <Info size={13} />
                ) : (
                  <Check size={13} />
                )}
              </span>
              <span className="res-check-text">
                <strong>磁盘空间</strong>
                <span>
                  {isPack
                    ? "整合包在新建实例后写入游戏目录，未做空间预检"
                    : freeBytes === null
                      ? "未检测（非 Windows 或读取失败）"
                      : totalBytes === 0
                        ? `剩余 ${formatBytes(freeBytes)}，当前版本没有可下载文件`
                        : spaceShort
                          ? `剩余 ${formatBytes(freeBytes)} 小于本次 ${formatBytes(totalBytes)}，请先清理磁盘`
                          : `剩余 ${formatBytes(freeBytes)}，本次需要 ${formatBytes(totalBytes)}`}
                </span>
              </span>
            </li>
          </ul>
        </div>

        {error && (
          <div className="res-install-error" data-modal-item>
            {error}
          </div>
        )}
        <div className="res-install-actions" data-modal-item>
          <button
            type="button"
            className="btn outline"
            onClick={() => {
              if (starting) return;
              onClose();
            }}
          >
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={blocked}
            onClick={() => void handleInstall()}
          >
            {starting
              ? isPack
                ? "正在开始安装"
                : "正在加入下载队列"
              : isPack
                ? "安装整合包"
                : "安装"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
