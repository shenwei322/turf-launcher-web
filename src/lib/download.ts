import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export const PROGRESS_EVENT = "download://progress";

export type TaskPhase =
  | "prepare"
  | "download"
  | "natives"
  | "done"
  | "error"
  | "paused"
  | "cancelled";

export interface TaskProgress {
  taskId: string;
  versionId: string;
  instanceId: string;
  phase: TaskPhase;
  doneBytes: number;
  totalBytes: number;
  doneFiles: number;
  totalFiles: number;
  speed: number;
  message: string;
  error: string;
}

export interface VersionEntry {
  id: string;
  kind: string;
  releaseTime: string;
}

export interface ManifestView {
  latestRelease: string;
  latestSnapshot: string;
  versions: VersionEntry[];
  source: string;
  cached: boolean;
}

export interface InstalledVersion {
  id: string;
  loader: string;
  hasJar: boolean;
  modified: number;
}

export interface LauncherSettings {
  gameDir: string;
  mirror: "official" | "bmclapi" | "custom";
  customMirror: string;
  autoMirror: boolean;
  connections: number;
  verifyFiles: boolean;
  javaPath: string;
  username: string;
  memoryMb: number;
}

export type MirrorId = LauncherSettings["mirror"];

export interface MirrorProbe {
  id: MirrorId;
  label: string;
  latencyMs: number;
  ok: boolean;
}

export interface JavaInfo {
  path: string;
  version: string;
  major: number;
}

export interface GameStatus {
  versionId: string;
  pid: number;
  startedAt: number;
}

export interface AccountInfo {
  id: string;
  username: string;
  uuid: string;
  accountType: string;
  expiresAt: number;
}

export interface DeviceCode {
  userCode: string;
  verificationUri: string;
  deviceCode: string;
  expiresIn: number;
  interval: number;
}

export interface ResourceFile {
  id: string;
  name: string;
  path: string;
  size: number;
  enabled: boolean;
  modified: number;
  version: string;
  description: string;
}

export interface WorldInfo {
  id: string;
  name: string;
  path: string;
  size: number;
  modified: number;
  mode: string;
  version: string;
}

export interface InstanceOverview {
  versionId: string;
  path: string;
  size: number;
  modified: number;
  loader: string;
  hasJar: boolean;
}

export interface InstanceResources {
  mods: ResourceFile[];
  resourcepacks: ResourceFile[];
  shaders: ResourceFile[];
  datapacks: ResourceFile[];
  worlds: WorldInfo[];
  logs: string[];
  options: Record<string, string>;
}

export interface LoaderVersion {
  version: string;
  stable: boolean;
}

export function isDesktop() {
  return "__TAURI_INTERNALS__" in window;
}

export function toLoader(loader: string): "Vanilla" | "Fabric" | "Forge" {
  const value = loader.trim().toLowerCase();
  if (value === "fabric" || value === "quilt") return "Fabric";
  if (value === "forge" || value === "neoforge") return "Forge";
  return "Vanilla";
}

export const downloadApi = {
  listVersions(force = false) {
    return invoke<ManifestView>("list_versions", { force });
  },
  listInstalled() {
    return invoke<InstalledVersion[]>("list_installed");
  },
  probeMirrors() {
    return invoke<MirrorProbe[]>("probe_mirrors");
  },
  start(versionId: string, instanceId?: string) {
    return invoke<void>("start_download", { versionId, instanceId });
  },
  pause(taskId: string) {
    return invoke<void>("pause_download", { taskId });
  },
  resume(taskId: string) {
    return invoke<void>("resume_download", { taskId });
  },
  cancel(taskId: string) {
    return invoke<void>("cancel_download", { taskId });
  },
  listTasks() {
    return invoke<TaskProgress[]>("list_downloads");
  },
  clearFinished() {
    return invoke<void>("clear_finished_downloads");
  },
  startFile(payload: {
    taskId: string;
    label: string;
    url: string;
    destDir: string;
    fileName: string;
    sha1?: string;
    size?: number;
  }) {
    return invoke<void>("start_file_download", payload);
  },
  getSettings() {
    return invoke<LauncherSettings>("get_settings");
  },
  saveSettings(settings: LauncherSettings) {
    return invoke<LauncherSettings>("save_settings", { settings });
  },
  openGameDir() {
    return invoke<void>("open_game_dir");
  },
  detectJava() {
    return invoke<JavaInfo[]>("detect_java");
  },
  startGame(versionId: string) {
    return invoke<GameStatus>("start_game", { versionId });
  },
  stopGame() {
    return invoke<void>("stop_game");
  },
  gameStatus() {
    return invoke<GameStatus | null>("game_status");
  },
  openQueueWindow() {
    return invoke<void>("open_download_window");
  },
  listAccounts() {
    return invoke<{ accounts: AccountInfo[]; activeId: string }>("list_accounts");
  },
  addOfflineAccount(username: string) {
    return invoke<AccountInfo>("add_offline_account", { username });
  },
  selectAccount(id: string) {
    return invoke<void>("select_account", { id });
  },
  removeAccount(id: string) {
    return invoke<void>("remove_account", { id });
  },
  startMicrosoftLogin() {
    return invoke<DeviceCode>("start_microsoft_login");
  },
  finishMicrosoftLogin(device: DeviceCode) {
    return invoke<AccountInfo>("finish_microsoft_login", { device });
  },
  instanceOverview(versionId: string) {
    return invoke<InstanceOverview>("instance_overview", { versionId });
  },
  instanceResources(versionId: string) {
    return invoke<InstanceResources>("instance_resources", { versionId });
  },
  setResourceEnabled(path: string, enabled: boolean) {
    return invoke<string>("set_resource_enabled", { path, enabled });
  },
  deleteResource(path: string) {
    return invoke<void>("delete_resource", { path });
  },
  deleteInstance(versionId: string) {
    return invoke<void>("delete_instance", { versionId });
  },
  openPath(path: string) {
    return invoke<void>("open_path", { path });
  },
  readInstanceLog(name: string) {
    return invoke<string[]>("read_instance_log", { name });
  },
  gameMemory() {
    return invoke<number | null>("game_memory");
  },
  listLoaderVersions(loader: string) {
    return invoke<LoaderVersion[]>("list_loader_versions", { loader });
  },
  installLoader(loader: string, gameVersion: string, loaderVersion: string, instanceName?: string) {
    return invoke<string>("install_loader", {
      loader,
      gameVersion,
      loaderVersion,
      instanceName,
    });
  },
};

export function watchProgress(handler: (payload: TaskProgress) => void): Promise<UnlistenFn> {
  return listen<TaskProgress>(PROGRESS_EVENT, (event) => handler(event.payload));
}

export interface ProjectHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  iconUrl: string;
  categories: string[];
}

export interface ProjectFile {
  url: string;
  fileName: string;
  sha1: string;
  size: number;
  versionNumber: string;
  gameVersions: string[];
}

const MODRINTH = "https://api.modrinth.com/v2";

const PROJECT_TYPE: Record<string, string> = {
  mod: "mod",
  resourcepack: "resourcepack",
  shader: "shader",
  modpack: "modpack",
  datapack: "datapack",
};

export async function searchProjects(kind: string, query: string, limit = 24): Promise<ProjectHit[]> {
  const type = PROJECT_TYPE[kind];
  if (!type) return [];

  const params = new URLSearchParams({
    query,
    limit: String(limit),
    index: query.trim() ? "relevance" : "downloads",
  });
  params.set("facets", JSON.stringify([[`project_type:${type}`]]));

  const response = await fetch(`${MODRINTH}/search?${params.toString()}`);
  if (!response.ok) throw new Error(`Modrinth 搜索失败：HTTP ${response.status}`);

  const data = (await response.json()) as {
    hits?: {
      project_id: string;
      slug: string;
      title: string;
      description: string;
      author: string;
      downloads: number;
      icon_url?: string;
      categories?: string[];
    }[];
  };

  return (data.hits ?? []).map((hit) => ({
    id: hit.project_id,
    slug: hit.slug,
    title: hit.title,
    description: hit.description,
    author: hit.author,
    downloads: hit.downloads,
    iconUrl: hit.icon_url ?? "",
    categories: hit.categories ?? [],
  }));
}

export async function latestFile(projectId: string, gameVersion?: string): Promise<ProjectFile> {
  const response = await fetch(`${MODRINTH}/project/${projectId}/version`);
  if (!response.ok) throw new Error(`获取文件列表失败：HTTP ${response.status}`);

  const versions = (await response.json()) as {
    version_number: string;
    game_versions: string[];
    files: {
      url: string;
      filename: string;
      size: number;
      primary: boolean;
      hashes: { sha1?: string };
    }[];
  }[];

  if (!versions.length) throw new Error("该项目没有可下载文件");

  const preferred =
    (gameVersion &&
      versions.find(
        (version) =>
          version.game_versions.includes(gameVersion) &&
          version.files.some((file) => file.primary)
      )) ||
    versions.find((version) => version.files.some((file) => file.primary)) ||
    versions[0];

  const file = preferred.files.find((entry) => entry.primary) ?? preferred.files[0];

  return {
    url: file.url,
    fileName: file.filename,
    sha1: file.hashes.sha1 ?? "",
    size: file.size,
    versionNumber: preferred.version_number,
    gameVersions: preferred.game_versions,
  };
}

export function formatBytes(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatSpeed(bytesPerSecond: number) {
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatEta(remainingBytes: number, speed: number) {
  if (!speed || remainingBytes <= 0) return "";
  const seconds = Math.round(remainingBytes / speed);
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`;
  return `${(seconds / 3600).toFixed(1)} 小时`;
}
