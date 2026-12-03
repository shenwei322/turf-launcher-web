import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { hasCjk, projectAlias, projectCandidates } from "./resource-zh";

export const PROGRESS_EVENT = "download://progress";

export type TaskPhase =
  | "prepare"
  | "resolve"
  | "download"
  | "extract"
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
  /// 实例对应的 Minecraft 版本，社区资源安装时按它筛选版本。
  gameVersion: string;
  loader: string;
  hasJar: boolean;
  modified: number;
  /// 整合包资源图标；原版或未声明时为 null。
  iconUrl: string | null;
}

export type TranslateApi = "mymemory" | "google" | "bing" | "youdao";
export type LogLevel = "error" | "warn" | "info" | "debug";
export type ProxyMode = "auto" | "direct" | "manual";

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
  listMode: "paged" | "infinite";
  language: "zh" | "en";
  translateApi: TranslateApi;
  errorReport: boolean;
  telemetry: boolean;
  logLevel: LogLevel;
  memoryAuto: boolean;
  javaArgs: string;
  proxyMode: ProxyMode;
  proxyUrl: string;
  curseforgeApiKey: string;
  isolated: boolean;
  updateUrl: string;
}

export type MirrorId = LauncherSettings["mirror"];

export interface LauncherLayout {
  baseDir: string;
  configDir: string;
  gameDir: string;
  portableConfig: boolean;
  portableGame: boolean;
}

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

export interface JavaEntry extends JavaInfo {
  vendor: string;
  valid: boolean;
}

export interface JavaInstallProgress {
  phase: string;
  downloaded: number;
  total: number;
  percent: number;
  speed: number;
  message: string;
}

export interface MemoryInfo {
  totalMb: number;
  availableMb: number;
}

export interface LauncherSystemInfo {
  appVersion: string;
  buildHash: string;
  osName: string;
  osVersion: string;
  arch: string;
  totalMb: number;
  availableMb: number;
}

/// 目标目录所在盘的容量；非 Windows 或读取失败时为 null。
export interface DiskSpace {
  totalBytes: number;
  freeBytes: number;
}

export interface GameStatus {
  versionId: string;
  pid: number;
  startedAt: number;
}

export interface CheckItem {
  id: string;
  label: string;
  status: "ok" | "warn" | "missing";
  detail: string;
  fixable: boolean;
}

export interface PreflightReport {
  versionId: string;
  items: CheckItem[];
  missingFiles: number;
  missingBytes: number;
  canLaunch: boolean;
}

export interface UpdateInfo {
  current: string;
  latest: string;
  hasUpdate: boolean;
  url: string;
  notes: string;
  mandatory: boolean;
  publishedAt: number;
}

export interface Announcement {
  id: number;
  title: string;
  content: string;
  pinned: boolean;
  level?: "info" | "warning" | "important";
  createdAt: number;
  expiresAt?: number;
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
  mcRequirement: string;
  compatible: boolean;
  /// 资源安装时记录的项目图标；本地已有文件为 null。
  iconUrl: string | null;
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
  /// 版本隔离：实例使用独立 gameDir，mod / 存档互不干扰。
  isolated: boolean;
  /// 整合包资源图标；原版实例为 null。
  iconUrl: string | null;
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
  start(versionId: string, instanceId?: string, isolated = true) {
    return invoke<void>("start_download", { versionId, instanceId, isolated });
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
  launcherLayout() {
    return invoke<LauncherLayout>("launcher_layout");
  },
  saveSettings(settings: LauncherSettings) {
    return invoke<LauncherSettings>("save_settings", { settings });
  },
  openGameDir() {
    return invoke<void>("open_game_dir");
  },
  detectJava(deep = false) {
    return invoke<JavaEntry[]>("detect_java", { deep });
  },
  probeJava(path: string) {
    return invoke<JavaEntry>("probe_java", { path });
  },
  installJava(feature: number) {
    return invoke<JavaEntry>("install_java", { feature });
  },
  systemMemory() {
    return invoke<MemoryInfo>("system_memory");
  },
  systemInfo() {
    return invoke<LauncherSystemInfo>("system_info");
  },
  diskSpace(path: string) {
    return invoke<DiskSpace | null>("disk_space", { path });
  },
  openUrl(url: string) {
    return invoke<void>("open_url", { url });
  },
  checkUpdate() {
    return invoke<UpdateInfo>("check_update");
  },
  fetchAnnouncements() {
    return invoke<Announcement[]>("fetch_announcements");
  },
  reportLaunch() {
    return invoke<void>("report_launch");
  },
  preflight(versionId: string) {
    return invoke<PreflightReport>("preflight", { versionId });
  },
  repairVersion(versionId: string) {
    return invoke<void>("repair_version", { versionId });
  },
  startGame(versionId: string) {
    return invoke<GameStatus>("start_game", { versionId });
  },
  stopGame(pid: number) {
    return invoke<void>("stop_game", { pid });
  },
  gameStatus() {
    return invoke<GameStatus[]>("game_status");
  },
  listAccounts() {
    return invoke<{ accounts: AccountInfo[]; activeId: string }>("list_accounts");
  },
  addAuthlibAccount(server: string, username: string, password: string) {
    return invoke<AccountInfo>("add_authlib_account", {
      server,
      username,
      password,
    });
  },  addOfflineAccount(username: string) {
    return invoke<AccountInfo>("add_offline_account", { username });
  },
  offlineUuid(username: string) {
    return invoke<string>("offline_uuid", { username });
  },
  selectAccount(id: string) {
    return invoke<void>("select_account", { id });
  },
  removeAccount(id: string) {
    return invoke<void>("remove_account", { id });
  },
  updateAccount(id: string, username?: string, uuid?: string) {
    return invoke<AccountInfo>("update_account", { id, username, uuid });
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
  setInstanceIsolated(versionId: string, isolated: boolean) {
    return invoke<void>("set_instance_isolated", { versionId, isolated });
  },
  effectiveSettings(versionId: string) {
    return invoke<{ memoryMb: number; javaPath: string }>("effective_settings", {
      versionId,
    });
  },  instanceSettings(versionId: string) {
    return invoke<InstanceSettingsOverride>("instance_settings", { versionId });
  },
  setInstanceSettings(versionId: string, value: InstanceSettingsOverride) {
    return invoke<void>("set_instance_settings", {
      versionId,
      memoryMb: value.memoryMb ?? null,
      javaPath: value.javaPath ?? null,
      javaArgs: value.javaArgs ?? null,
    });
  },
  previewModpack(path: string) {
    return invoke<ModpackPreview>("preview_modpack", { path });
  },
  /// 基础版本由后端按整合包清单自动准备，前端只负责传实例名（可留空用整合包名）。
  importModpack(path: string, instanceName?: string, iconUrl?: string) {
    return invoke<ModpackImportReport>("import_modpack", {
      path,
      instanceName: instanceName ?? null,
      iconUrl: iconUrl ?? null,
    });
  },
  /// 下载中心安装整合包：下载文件 + 自动安装清单要求的游戏版本与加载器 + 导入。
  installModpackUrl(request: {
    url: string;
    fileName: string;
    sha1?: string;
    size?: number;
    instanceName?: string;
    iconUrl?: string;
  }) {
    return invoke<ModpackImportReport>("install_modpack_url", {
      url: request.url,
      fileName: request.fileName,
      sha1: request.sha1 ?? null,
      size: request.size ?? 0,
      instanceName: request.instanceName ?? null,
      iconUrl: request.iconUrl ?? null,
    });
  },
  /// 导入任务的 taskId 就是实例 id（后端按实例 id 注册进任务表），复用同一条取消命令。
  cancelImport(instanceId: string) {
    return invoke<void>("cancel_download", { taskId: instanceId });
  },
  setResourceEnabled(path: string, enabled: boolean) {
    return invoke<string>("set_resource_enabled", { path, enabled });
  },
  /// 实例接收某类社区资源的目录：隔离实例在 versions/<id>/ 下，未隔离落全局 gameDir。
  resourceInstallDir(versionId: string, kind: string) {
    return invoke<string>("resource_install_dir", { versionId, kind });
  },
  setResourceIcon(versionId: string, fileName: string, iconUrl: string | null) {
    return invoke<void>("set_resource_icon", {
      versionId,
      fileName,
      iconUrl: iconUrl ?? null,
    });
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
  readInstanceLog(name: string, versionId?: string) {
    return invoke<string[]>("read_instance_log", {
      name,
      versionId: versionId ?? null,
    });
  },
  analyzeLog(versionId: string) {
    return invoke<LogAnalysis>("analyze_instance_log", { versionId });
  },
  launchLogTail(limit: number) {
    return invoke<string[]>("launch_log_tail", { limit });
  },
  translateText(text: string) {
    return invoke<string>("translate_text", { text });
  },
  gameMemory(pid: number) {
    return invoke<number | null>("game_memory", { pid });
  },
  listLoaderVersions(loader: string, gameVersion?: string) {
    return invoke<LoaderVersion[]>("list_loader_versions", { loader, gameVersion });
  },
  installLoader(
    loader: string,
    gameVersion: string,
    loaderVersion: string,
    instanceName?: string,
    isolated = true
  ) {
    return invoke<string>("install_loader", {
      loader,
      gameVersion,
      loaderVersion,
      instanceName,
      isolated,
    });
  },
  lookupProjectZh(titles: string[]) {
    return invoke<Record<string, ProjectZh>>("lookup_project_zh", { titles });
  },
};

export function watchProgress(handler: (payload: TaskProgress) => void): Promise<UnlistenFn> {
  return listen<TaskProgress>(PROGRESS_EVENT, (event) => handler(event.payload));
}

export const PREFLIGHT_EVENT = "preflight://step";

export interface PreflightStep {
  step: number;
  total: number;
  label: string;
}

export function watchPreflight(handler: (payload: PreflightStep) => void): Promise<UnlistenFn> {
  return listen<PreflightStep>(PREFLIGHT_EVENT, (event) => handler(event.payload));
}

export const GAME_LOG_EVENT = "game://log";

export interface GameLogLine {
  versionId: string;
  pid: number;
  line: string;
  stream: string;
}

export interface InstanceSettingsOverride {
  memoryMb?: number | null;
  javaPath?: string | null;
  javaArgs?: string | null;
}

export interface ModpackPreview {
  format: string;
  name: string;
  version: string;
  gameVersion: string;
  loader: string;
  files: number;
  overrides: number;
  importable: boolean;
  requiresApiKey: boolean;
}

export interface ModpackImportReport {
  instanceId: string;
  files: number;
  overrides: number;
  skipped: number;
  skippedFiles: string[];
}

export interface LogIssue {
  severity: string;
  title: string;
  detail: string;
  suggestion: string;
  line: number;
}

export interface LogAnalysis {
  source: string;
  scanned: number;
  issues: LogIssue[];
}

export const GAME_STAGE_EVENT = "game://stage";
export interface GameStage {
  versionId: string;
  stage: string;
  label: string;
  progress: number;
  error: string;
}

export function watchGameStage(handler: (payload: GameStage) => void): Promise<UnlistenFn> {
  return listen<GameStage>(GAME_STAGE_EVENT, (event) => handler(event.payload));
}

export function watchGameLog(handler: (payload: GameLogLine) => void): Promise<UnlistenFn> {
  return listen<GameLogLine>(GAME_LOG_EVENT, (event) => handler(event.payload));
}

export type ProjectSource = "modrinth" | "curseforge" | "mcmod";

export interface ProjectHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  iconUrl: string;
  categories: string[];
  gameVersions: string[];
  source: ProjectSource;
  pageUrl: string;
  /// ISO 8601 时间，缺省为空串。
  updatedAt: string;
}

export interface ProjectFile {
  url: string;
  fileName: string;
  sha1: string;
  size: number;
  versionNumber: string;
  gameVersions: string[];
}

export interface ProjectZh {
  name: string;
  summary: string;
}

export type SearchSort = "relevance" | "downloads" | "follows" | "newest" | "updated";

export interface SearchFilters {
  category?: string;
  gameVersion?: string;
  loader?: string;
  sort?: SearchSort;
  offset?: number;
  limit?: number;
  clientSide?: string;
  serverSide?: string;
  openSource?: boolean;
}

export interface SearchResult {
  hits: ProjectHit[];
  totalHits: number;
  /// CurseForge 单独失败（未配置 Key、Key 失效）时记一条，搜索结果仍然可用。
  warnings: string[];
}

const MODRINTH = "https://api.modrinth.com/v2";
/// MCIM 国内镜像：官方 API 被墙或超时时自动改用，不需要用户开代理。
const MODRINTH_MIRROR = "https://mod.mcimirror.top/modrinth/v2";

const MODRINTH_TIMEOUT = 8000;

async function fetchOnce(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), MODRINTH_TIMEOUT);
  try {
    const response = await fetch(url, { signal: controller.signal });
    // 5xx 视为线路故障，交给另一条线路；4xx 属于业务结果，原样返回。
    if (response.status >= 500) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response;
  } finally {
    window.clearTimeout(timer);
  }
}

async function modrinthFetch(url: string): Promise<Response> {
  const path = url.startsWith(MODRINTH) ? url.slice(MODRINTH.length) : "";
  if (!path) return fetchOnce(url);

  // 官方与镜像竞速：谁先返回有效响应就用谁，国内不开代理也能命中镜像。
  try {
    return await Promise.any([fetchOnce(url), fetchOnce(`${MODRINTH_MIRROR}${path}`)]);
  } catch {
    throw new Error("Modrinth 连接失败，官方与镜像均不可达，请检查网络");
  }
}

const PROJECT_TYPE: Record<string, string> = {
  mod: "mod",
  resourcepack: "resourcepack",
  shader: "shader",
  modpack: "modpack",
  datapack: "datapack",
};

/// Modrinth 项目页路径与 project_type 一致，直接复用。
const PROJECT_SITE: Record<string, string> = PROJECT_TYPE;

interface CurseForgeHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  iconUrl: string;
  categories: string[];
  gameVersions: string[];
  pageUrl: string;
  updatedAt: string;
}

/// Modrinth 的索引与描述只有英文，中文关键词原样提交基本查不到结果。
/// 这里把常见资源术语替换成英文再检索，未命中的中文原样保留。
/// 多字词排在前面，"小地图" 必须先于 "地图" 命中。
const ZH_TERMS: [string, string][] = [
  ["小地图", "minimap"],
  ["世界地图", "world map"],
  ["光影加载器", "shader loader"],
  ["光影包", "shaders"],
  ["光影", "shader"],
  ["着色器", "shader"],
  ["光追", "raytracing"],
  ["材质包", "resourcepack"],
  ["资源包", "resourcepack"],
  ["高清材质", "hd resource pack"],
  ["材质", "resource pack"],
  ["整合包", "modpack"],
  ["数据包", "datapack"],
  ["模组包", "modpack"],
  ["模组", "mod"],
  ["连锁挖矿", "vein mining"],
  ["连锁砍树", "tree harvest"],
  ["连锁采集", "ultimine"],
  ["砍树", "tree harvest"],
  ["挖矿", "mining"],
  ["一键挖矿", "vein miner"],
  ["优化", "optimization"],
  ["性能", "performance"],
  ["帧数", "fps"],
  ["帧率", "fps"],
  ["内存", "memory"],
  ["加速", "performance"],
  ["流畅", "fps boost"],
  ["卡顿修复", "lag fix"],
  ["物品管理", "item manager"],
  ["背包整理", "inventory sort"],
  ["背包", "inventory"],
  ["物品栏", "inventory"],
  ["物品", "item"],
  ["配方查询", "recipe viewer"],
  ["配方", "recipe"],
  ["合成表", "crafting"],
  ["合成", "crafting"],
  ["任务", "quest"],
  ["悬赏", "bounty"],
  ["魔法", "magic"],
  ["法术", "spell"],
  ["科技", "tech"],
  ["工业", "industrial"],
  ["机械动力", "create"],
  ["机械", "machine"],
  ["齿轮", "gear"],
  ["自动化", "automation"],
  ["管道", "pipe"],
  ["能源", "energy"],
  ["电力", "electric"],
  ["发电机", "generator"],
  ["存储", "storage"],
  ["仓库", "storage"],
  ["终端", "terminal"],
  ["农业", "farming"],
  ["种植", "farming"],
  ["作物", "crop"],
  ["食物", "food"],
  ["烹饪", "cooking"],
  ["农夫", "farmer"],
  ["建筑", "building"],
  ["蓝图", "schematic"],
  ["投影", "schematic"],
  ["创世神", "worldedit"],
  ["装饰", "decoration"],
  ["家具", "furniture"],
  ["门", "door"],
  ["窗户", "window"],
  ["武器", "weapon"],
  ["刀剑", "sword"],
  ["盔甲", "armor"],
  ["装备", "equipment"],
  ["饰品", "accessory"],
  ["附魔", "enchant"],
  ["传送", "teleport"],
  ["传送门", "portal"],
  ["石碑", "waystone"],
  ["地图", "map"],
  ["生物", "mob"],
  ["怪物", "mob"],
  ["动物", "animal"],
  ["宠物", "pet"],
  ["宝可梦", "pokemon"],
  ["地牢", "dungeon"],
  ["地下城", "dungeon"],
  ["结构", "structure"],
  ["遗迹", "ruin"],
  ["村庄", "village"],
  ["群系", "biome"],
  ["生态", "biome"],
  ["维度", "dimension"],
  ["天堂", "aether"],
  ["暮色", "twilight"],
  ["森林", "forest"],
  ["洞穴", "cave"],
  ["矿洞", "cave"],
  ["下界", "nether"],
  ["末地", "end"],
  ["经济", "economy"],
  ["商店", "shop"],
  ["交易", "trade"],
  ["界面", "ui"],
  ["菜单", "menu"],
  ["汉化", "translation"],
  ["中文", "chinese"],
  ["音效", "sound"],
  ["声音", "sound"],
  ["音乐", "music"],
  ["环境音", "ambient sound"],
  ["天气", "weather"],
  ["季节", "season"],
  ["红石", "redstone"],
  ["动画", "animation"],
  ["动作", "animation"],
  ["特效", "particles"],
  ["粒子", "particles"],
  ["物理", "physics"],
  ["写实", "realistic"],
  ["幻想", "fantasy"],
  ["中世纪", "medieval"],
  ["现代", "modern"],
  ["科幻", "scifi"],
  ["简约", "simple"],
  ["原版风", "vanilla"],
  ["高清", "hd"],
  ["工具", "tool"],
  ["实用", "utility"],
  ["信息显示", "hud"],
  ["信息", "info"],
  ["按键", "keybind"],
  ["视角", "camera"],
  ["相机", "camera"],
  ["第三人称", "third person"],
  ["第一人称", "first person"],
  ["回放", "replay"],
  ["录像", "recording"],
  ["语音", "voice"],
  ["聊天", "chat"],
  ["联机", "multiplayer"],
  ["多人", "multiplayer"],
  ["领地", "claim"],
  ["队伍", "party"],
  ["墓碑", "gravestone"],
  ["尸体", "corpse"],
  ["死亡", "death"],
  ["经验", "experience"],
  ["附魔台", "enchanting"],
  ["钓鱼", "fishing"],
  ["坐骑", "mount"],
  ["载具", "vehicle"],
  ["火车", "train"],
  ["飞机", "plane"],
  ["船", "boat"],
  ["电梯", "elevator"],
  ["滑梯", "slide"],
  ["背包宠物", "backpack"],
  ["潜影盒", "shulker"],
  ["末影箱", "ender chest"],
  ["战利品", "loot"],
  ["掉落", "loot"],
  ["稀有度", "rarity"],
  ["成就", "advancement"],
  ["进度", "advancement"],
  ["统计", "statistics"],
  ["皮肤", "skin"],
  ["披风", "cape"],
  ["动作表情", "emote"],
  ["画质", "graphics"],
  ["云", "cloud"],
  ["天空", "sky"],
  ["太阳", "sun"],
  ["月亮", "moon"],
  ["星星", "star"],
  ["雨", "rain"],
  ["雪", "snow"],
  ["水", "water"],
  ["海洋", "ocean"],
  ["树叶", "leaves"],
  ["草", "grass"],
  ["花", "flower"],
];

export function translateQuery(query: string): string {
  const text = query.trim();
  if (!text) return "";

  let output = text;
  for (const [zh, en] of ZH_TERMS) {
    if (output.includes(zh)) output = output.split(zh).join(` ${en} `);
  }
  return output.replace(/\s+/g, " ").trim();
}

/// 翻译接口的英文结果缓存，避免每次输入都请求。
/// 成功的译文整个会话有效；失败/空结果只缓存 60 秒，换了翻译接口或网络恢复后能自动重试。
interface QueryTranslation {
  value: string;
  at: number;
}
const queryTranslateCache = new Map<string, QueryTranslation>();
const TRANSLATE_FAIL_TTL = 60_000;

/// 中文查询翻译成英文，供 Modrinth / CurseForge 检索。
/// 仅在本地对照与术语表都没覆盖到（译文中仍含中文）时调用；
/// 翻译失败返回空串，调用方回退原查询。
async function translateQueryRemote(query: string): Promise<string> {
  const key = query.trim();
  if (!key || !isDesktop()) return "";
  const cached = queryTranslateCache.get(key);
  if (cached) {
    const fresh = cached.value !== "" || Date.now() - cached.at < TRANSLATE_FAIL_TTL;
    if (fresh) return cached.value;
  }

  try {
    const out = await invoke<string>("translate_query", { text: key });
    const cleaned = out.trim().replace(/[.。!！?？]+$/, "");
    // 译文里仍含中文说明翻译失败或本就无对应英文，放弃这次替换。
    const usable = cleaned && !hasCjk(cleaned) ? cleaned : "";
    queryTranslateCache.set(key, { value: usable, at: Date.now() });
    return usable;
  } catch {
    queryTranslateCache.set(key, { value: "", at: Date.now() });
    return "";
  }
}

/// 解析搜索词：本地项目对照 > 本地术语表 > 远程翻译，返回最终用于检索的英文。
/// 浏览器环境没有翻译接口，走前两级后就返回。
export async function resolveQuery(query: string): Promise<string> {
  const text = query.trim();
  if (!text) return "";
  if (!hasCjk(text)) return text;

  // 1. 本地中文名反查：「机械动力」-> "Create"
  const alias = projectAlias(text);
  if (alias) return alias;

  // 2. 术语表替换：「小地图 模组」-> "minimap mod"
  const replaced = translateQuery(text);
  if (replaced && !hasCjk(replaced)) return replaced;

  // 3. 远程翻译兜底：「连锁砍树」这类未收录词
  const remote = await translateQueryRemote(text);
  if (remote) return remote;

  // 4. 本地候选标题兜底：命中多个中文名时取第一个英文名。
  const candidates = projectCandidates(text, 1);
  if (candidates.length) return candidates[0];

  // 5. 都没命中则返回替换后的文本（可能混有中文，交给搜索引擎自己处理）。
  return replaced || text;
}

/// 搜索结果缓存：同一关键词 / 筛选 / 分页在 3 分钟内直接复用，
/// 切换分类再切回来、翻页回退都不会重新打网络。
const SEARCH_CACHE_TTL = 3 * 60 * 1000;
const searchCache = new Map<string, { at: number; value: SearchResult }>();
/// CurseForge 网络不可用时熔断 60 秒，避免每次搜索都等一次连接超时。
let curseForgeDownUntil = 0;
/// MCMOD 百科结果缓存：百科更新频率低，5 分钟内同一关键词直接复用。
const MCMOD_CACHE_TTL = 5 * 60 * 1000;
const mcmodCache = new Map<string, { at: number; value: ProjectHit[] }>();

export async function searchProjects(
  kind: string,
  query: string,
  filters: SearchFilters = {}
): Promise<SearchResult> {
  const type = PROJECT_TYPE[kind];
  if (!type) return { hits: [], totalHits: 0, warnings: [] };

  const limit = filters.limit ?? 20;
  const offset = filters.offset ?? 0;
  const share = Math.max(1, Math.ceil(limit / 2));

  const cacheKey = `${kind}|${query.trim()}|${offset}|${JSON.stringify(filters)}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL) {
    return cached.value;
  }

  // 中英文统一在这里解析成英文检索词，两个来源共用一份结果。
  const resolved = await resolveQuery(query);

  const curseforgeEnabled = Date.now() >= curseForgeDownUntil;

  const [modrinth, curseforge] = await Promise.allSettled([
    searchModrinth(type, resolved, filters, offset, share),
    curseforgeEnabled
      ? searchCurseforge(kind, resolved, filters, offset, share)
      : Promise.reject(new Error("CurseForge 暂时不可用，已跳过本次请求")),
  ]);

  const warnings: string[] = [];
  const hits: ProjectHit[] = [];
  let totalHits = 0;

  if (modrinth.status === "fulfilled") {
    hits.push(...modrinth.value.hits);
    totalHits += modrinth.value.totalHits;
  } else if (curseforge.status !== "fulfilled") {
    // 两个下载来源都失败才算整体失败；只有一个挂时降级显示另一个。
    throw modrinth.reason;
  } else {
    warnings.push("Modrinth 暂时不可用，当前显示 CurseForge 结果");
  }

  if (curseforge.status === "fulfilled") {
    hits.push(...curseforge.value.hits);
    totalHits += curseforge.value.totalHits;
  } else if (curseforgeEnabled) {
    const text =
      curseforge.reason instanceof Error ? curseforge.reason.message : String(curseforge.reason);
    // 网络错误后本会话 60 秒内不再等超时，让 Modrinth 结果先出来。
    curseForgeDownUntil = Date.now() + 60_000;
    warnings.push(
      text.includes("未配置 CurseForge API Key")
        ? "未配置 CurseForge API Key，当前只显示 Modrinth 结果，可在设置里填写"
        : text
    );
  }

  // 两个下载来源各按自己的规则排过序，直接拼接会让 CurseForge 永远排在后面。
  hits.sort((left, right) => right.downloads - left.downloads);

  const result: SearchResult = { hits, totalHits, warnings };
  searchCache.set(cacheKey, { at: Date.now(), value: result });
  if (searchCache.size > 60) {
    const first = searchCache.keys().next().value;
    if (first) searchCache.delete(first);
  }
  return result;
}

/// MCMOD 百科源码：作为主列表之外的补充来源，单独异步请求，
/// 不阻塞 Modrinth / CurseForge 的结果展示。失败时返回空数组。
export async function searchMcmodProjects(
  kind: string,
  query: string,
  limit = 12
): Promise<ProjectHit[]> {
  if (!isDesktop() || !query.trim()) return [];
  // 百科没有按资源类型拆分，只有模组/整合包能用。
  if (kind !== "mod" && kind !== "modpack") return [];

  const cacheKey = `${kind}|${query.trim().toLowerCase()}`;
  const cached = mcmodCache.get(cacheKey);
  if (cached && Date.now() - cached.at < MCMOD_CACHE_TTL) {
    return cached.value;
  }

  try {
    const rows = await invoke<{
      id: string;
      title: string;
      subTitle: string;
      summary: string;
      category: string;
      pageUrl: string;
    }[]>("search_mcmod", { query: query.trim(), limit: Math.min(limit, 12) });

    const hits = (rows ?? []).map((row) => ({
      id: row.id,
      slug: row.id,
      title: row.title,
      description: row.summary,
      author: row.subTitle,
      downloads: 0,
      iconUrl: "",
      categories: row.category ? [row.category] : [],
      gameVersions: [],
      source: "mcmod" as const,
      pageUrl: row.pageUrl,
      updatedAt: "",
    }));

    mcmodCache.set(cacheKey, { at: Date.now(), value: hits });
    if (mcmodCache.size > 30) {
      const first = mcmodCache.keys().next().value;
      if (first) mcmodCache.delete(first);
    }
    return hits;
  } catch {
    return [];
  }
}

/// 把百科条目并入已展示的列表：同一模组已被 Modrinth 以英文名返回时跳过。
export function mergeMcmodHits(existing: ProjectHit[], extra: ProjectHit[]): ProjectHit[] {
  if (extra.length === 0) return existing;
  const seenTitles = new Set(existing.map((hit) => hit.title.trim().toLowerCase()));
  const merged = [...existing];
  for (const item of extra) {
    const aliases = [item.title, item.author]
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (aliases.some((value) => seenTitles.has(value))) continue;
    if (merged.some((hit) => hit.id === item.id)) continue;
    merged.push(item);
    aliases.forEach((value) => seenTitles.add(value));
  }
  return merged;
}

async function searchModrinth(
  type: string,
  query: string,
  filters: SearchFilters,
  offset: number,
  limit: number
): Promise<SearchResult> {
  /// 传入的 query 已经过 resolveQuery 解析（本地对照 / 术语表 / 翻译接口）。
  const translated = query.trim();

  const params = new URLSearchParams({
    query: translated,
    limit: String(limit),
    offset: String(offset),
    index: filters.sort ?? (translated ? "relevance" : "downloads"),
  });

  const facets: string[][] = [[`project_type:${type}`]];
  if (filters.category && filters.category !== type) {
    facets.push([`categories:${filters.category}`]);
  }
  if (filters.gameVersion) facets.push([`versions:${filters.gameVersion}`]);
  if (filters.loader) facets.push([`categories:${filters.loader}`]);
  if (filters.clientSide) facets.push([`client_side:${filters.clientSide}`]);
  if (filters.serverSide) facets.push([`server_side:${filters.serverSide}`]);
  if (filters.openSource) facets.push(["open_source:true"]);
  params.set("facets", JSON.stringify(facets));

  const response = await modrinthFetch(`${MODRINTH}/search?${params.toString()}`);
  if (!response.ok) throw new Error(`Modrinth 搜索失败：HTTP ${response.status}`);

  const data = (await response.json()) as {
    total_hits?: number;
    hits?: {
      project_id: string;
      slug: string;
      title: string;
      description: string;
      author: string;
      downloads: number;
      icon_url?: string;
      categories?: string[];
      versions?: string[];
      date_modified?: string;
    }[];
  };

  const hits = (data.hits ?? []).map((hit) => ({
    id: hit.project_id,
    slug: hit.slug,
    title: hit.title,
    description: hit.description,
    author: hit.author,
    downloads: hit.downloads,
    iconUrl: hit.icon_url ?? "",
    categories: hit.categories ?? [],
    gameVersions: hit.versions ?? [],
    source: "modrinth" as const,
    pageUrl: `https://modrinth.com/${PROJECT_SITE[type] ?? "mod"}/${hit.slug}`,
    updatedAt: hit.date_modified ?? "",
  }));

  return { hits, totalHits: data.total_hits ?? hits.length, warnings: [] };
}

async function searchCurseforge(
  kind: string,
  query: string,
  filters: SearchFilters,
  offset: number,
  limit: number
): Promise<SearchResult> {
  if (!isDesktop()) return { hits: [], totalHits: 0, warnings: [] };

  const rows = await invoke<CurseForgeHit[]>("search_curseforge", {
    kind,
    query: query.trim(),
    gameVersion: filters.gameVersion || undefined,
    loader: filters.loader || undefined,
    sort: filters.sort,
    offset,
    limit,
  });

  const hits = rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    author: row.author,
    downloads: row.downloads,
    iconUrl: row.iconUrl,
    categories: row.categories,
    gameVersions: row.gameVersions,
    source: "curseforge" as const,
    pageUrl: row.pageUrl,
    updatedAt: row.updatedAt,
  }));

  return { hits, totalHits: hits.length, warnings: [] };
}

/// 在系统浏览器里打开项目页，桌面环境走 opener 插件，浏览器预览退回新标签页。
export function openExternal(url: string) {
  if (!url) return;
  if (!isDesktop()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  void invoke("open_external", { url }).catch((error) => {
    console.error("打开外部链接失败", error);
  });
}

interface CurseForgeDetailRow {
  id: string;
  title: string;
  description: string;
  body: string;
  iconUrl: string;
  downloads: number;
  author: string;
  categories: string[];
  gameVersions: string[];
  loaders: string[];
  updatedAt: string;
  pageUrl: string;
}

interface CurseForgeFileRow {
  id: string;
  name: string;
  fileName: string;
  downloadUrl: string;
  size: number;
  gameVersions: string[];
  loaders: string[];
  date: string;
}

export async function latestFile(
  project: ProjectHit,
  gameVersion?: string,
  loader?: string
): Promise<ProjectFile> {
  if (project.source === "curseforge") {
    const rows = await invoke<CurseForgeFileRow[]>("curseforge_files", {
      modId: project.id,
      gameVersion: gameVersion || undefined,
      loader: loader || undefined,
    });
    const row =
      rows.find((entry) => entry.downloadUrl) ??
      rows.find((entry) => entry.fileName.endsWith(".jar")) ??
      rows[0];
    if (!row) throw new Error("该项目没有可下载文件");
    if (!row.downloadUrl) throw new Error("作者禁止第三方下载该文件，请到官网下载");
    return {
      url: row.downloadUrl,
      fileName: row.fileName,
      sha1: "",
      size: row.size,
      versionNumber: row.name,
      gameVersions: row.gameVersions,
    };
  }

  const response = await modrinthFetch(`${MODRINTH}/project/${project.id}/version`);
  if (!response.ok) throw new Error(`获取文件列表失败：HTTP ${response.status}`);

  const versions = (await response.json()) as {
    version_number: string;
    game_versions: string[];
    loaders: string[];
    files: {
      url: string;
      filename: string;
      size: number;
      primary: boolean;
      hashes: { sha1?: string };
    }[];
  }[];

  if (!versions.length) throw new Error("该项目没有可下载文件");

  const matches = (version: { game_versions: string[]; loaders: string[] }) =>
    (!gameVersion || version.game_versions.includes(gameVersion)) &&
    (!loader || version.loaders.includes(loader));

  const preferred =
    versions.find((version) => matches(version) && version.files.some((file) => file.primary)) ??
    versions.find((version) => matches(version)) ??
    versions.find((version) => version.files.some((file) => file.primary)) ??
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

export interface ProjectDetail {
  id: string;
  title: string;
  description: string;
  body: string;
  categories: string[];
  downloads: number;
  followers: number;
  iconUrl: string;
  sourceUrl: string;
  issuesUrl: string;
  gameVersions: string[];
  loaders: string[];
  updated: string;
}

export interface ProjectVersionFile {
  url: string;
  fileName: string;
  sha1: string;
  size: number;
  primary: boolean;
}

/// 上游声明的依赖：`kind` 为 required / optional / incompatible / embedded。
export interface ProjectDependency {
  projectId: string;
  versionId: string;
  kind: string;
}

export interface ProjectVersion {
  id: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
  datePublished: string;
  files: ProjectVersionFile[];
  dependencies: ProjectDependency[];
}

export function primaryFileOf(version: ProjectVersion): ProjectVersionFile | undefined {
  return version.files.find((file) => file.primary) ?? version.files[0];
}

export async function projectDetail(project: ProjectHit): Promise<ProjectDetail> {
  if (project.source === "curseforge") {
    const row = await invoke<CurseForgeDetailRow>("curseforge_detail", { modId: project.id });
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      body: row.body,
      categories: row.categories,
      downloads: row.downloads,
      followers: 0,
      iconUrl: row.iconUrl,
      sourceUrl: row.pageUrl,
      issuesUrl: "",
      gameVersions: row.gameVersions,
      loaders: row.loaders,
      updated: row.updatedAt,
    };
  }

  const response = await modrinthFetch(`${MODRINTH}/project/${project.id}`);
  if (!response.ok) throw new Error(`获取项目详情失败：HTTP ${response.status}`);

  const data = (await response.json()) as {
    id: string;
    title: string;
    description: string;
    body?: string;
    categories?: string[];
    downloads: number;
    followers: number;
    icon_url?: string;
    source_url?: string;
    issues_url?: string;
    game_versions?: string[];
    loaders?: string[];
    updated: string;
  };

  return {
    id: data.id,
    title: data.title,
    description: data.description,
    body: data.body ?? "",
    categories: data.categories ?? [],
    downloads: data.downloads,
    followers: data.followers,
    iconUrl: data.icon_url ?? "",
    sourceUrl: data.source_url ?? "",
    issuesUrl: data.issues_url ?? "",
    gameVersions: data.game_versions ?? [],
    loaders: data.loaders ?? [],
    updated: data.updated,
  };
}

export async function projectVersions(project: ProjectHit): Promise<ProjectVersion[]> {
  if (project.source === "curseforge") {
    const rows = await invoke<CurseForgeFileRow[]>("curseforge_files", { modId: project.id });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      versionNumber: row.name,
      gameVersions: row.gameVersions,
      loaders: row.loaders,
      datePublished: row.date,
      files: [
        {
          url: row.downloadUrl,
          fileName: row.fileName,
          sha1: "",
          size: row.size,
          primary: true,
        },
      ],
      dependencies: [],
    }));
  }

  const response = await modrinthFetch(`${MODRINTH}/project/${project.id}/version`);
  if (!response.ok) throw new Error(`获取版本列表失败：HTTP ${response.status}`);

  const data = (await response.json()) as {
    id: string;
    name: string;
    version_number: string;
    game_versions?: string[];
    loaders?: string[];
    date_published: string;
    files?: {
      url: string;
      filename: string;
      size: number;
      primary?: boolean;
      hashes?: { sha1?: string };
    }[];
    dependencies?: {
      project_id?: string;
      version_id?: string | null;
      dependency_type?: string;
    }[];
  }[];

  return data.map((version) => ({
    id: version.id,
    name: version.name,
    versionNumber: version.version_number,
    gameVersions: version.game_versions ?? [],
    loaders: version.loaders ?? [],
    datePublished: version.date_published,
    files: (version.files ?? []).map((file) => ({
      url: file.url,
      fileName: file.filename,
      sha1: file.hashes?.sha1 ?? "",
      size: file.size,
      primary: Boolean(file.primary),
    })),
    dependencies: (version.dependencies ?? [])
      .filter((dependency) => dependency.project_id)
      .map((dependency) => ({
        projectId: dependency.project_id ?? "",
        versionId: dependency.version_id ?? "",
        kind: dependency.dependency_type ?? "required",
      })),
  }));
}

export interface ResolvedDependency {
  projectId: string;
  title: string;
  iconUrl: string;
  versionId: string;
  versionNumber: string;
  file: ProjectVersionFile | null;
  /// 上游声明了必需依赖，但目标实例的游戏版本 / 加载器上没有可用文件。
  missing: boolean;
}

interface ModrinthVersionRow {
  id: string;
  version_number?: string;
  files?: {
    url: string;
    filename: string;
    size: number;
    primary?: boolean;
    hashes?: { sha1?: string };
  }[];
}

function modrinthFile(row: ModrinthVersionRow) {
  const files = (row.files ?? []).map((file) => ({
    url: file.url,
    fileName: file.filename,
    sha1: file.hashes?.sha1 ?? "",
    size: file.size,
    primary: Boolean(file.primary),
  }));
  const file = files.find((entry) => entry.primary) ?? files[0];
  if (!file) return null;
  return { versionId: row.id, versionNumber: row.version_number ?? "", file };
}

async function modrinthProjectMeta(ids: string[]) {
  const meta = new Map<string, { title: string; iconUrl: string }>();
  if (ids.length === 0) return meta;
  const response = await modrinthFetch(
    `${MODRINTH}/projects?ids=${encodeURIComponent(JSON.stringify(ids))}`
  );
  if (!response.ok) return meta;
  const rows = (await response.json()) as {
    id: string;
    title: string;
    icon_url?: string;
  }[];
  for (const row of rows) meta.set(row.id, { title: row.title, iconUrl: row.icon_url ?? "" });
  return meta;
}

/// 依赖优先用上游钉住的 versionId；没有钉版本时按实例的游戏版本与加载器挑最新一条。
async function dependencyFile(
  dependency: ProjectDependency,
  gameVersion: string,
  loader: string
) {
  if (dependency.versionId) {
    const response = await modrinthFetch(`${MODRINTH}/version/${dependency.versionId}`);
    if (response.ok) return modrinthFile((await response.json()) as ModrinthVersionRow);
  }
  const query = new URLSearchParams();
  if (gameVersion) query.set("game_versions", JSON.stringify([gameVersion]));
  if (loader) query.set("loaders", JSON.stringify([loader]));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await modrinthFetch(
    `${MODRINTH}/project/${dependency.projectId}/version${suffix}`
  );
  if (!response.ok) return null;
  const rows = (await response.json()) as ModrinthVersionRow[];
  return rows.length > 0 ? modrinthFile(rows[0]) : null;
}

/// 解析必需依赖：批量取项目名与图标，再逐个挑与目标实例兼容的文件。
export async function resolveDependencies(
  version: ProjectVersion,
  gameVersion: string,
  loader: string
): Promise<ResolvedDependency[]> {
  const required = version.dependencies.filter(
    (dependency) => dependency.kind === "required" && dependency.projectId
  );
  if (required.length === 0) return [];

  const ids = Array.from(new Set(required.map((dependency) => dependency.projectId)));
  const meta = await modrinthProjectMeta(ids);

  return Promise.all(
    required.map(async (dependency) => {
      const resolved = await dependencyFile(dependency, gameVersion, loader).catch(() => null);
      return {
        projectId: dependency.projectId,
        title: meta.get(dependency.projectId)?.title ?? dependency.projectId,
        iconUrl: meta.get(dependency.projectId)?.iconUrl ?? "",
        versionId: resolved?.versionId ?? dependency.versionId,
        versionNumber: resolved?.versionNumber ?? "",
        file: resolved?.file ?? null,
        missing: !resolved?.file,
      };
    })
  );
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
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

/// 下载次数用中文计数单位，和文件体积的 formatBytes 是两回事。
export function formatCount(count: number) {
  if (!count) return "0";
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(2)} 亿`;
  if (count >= 10_000) return `${(count / 10_000).toFixed(1)} 万`;
  return String(count);
}

export function formatRelative(iso: string) {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return `${Math.floor(days / 365)} 年前`;
}

const LOADERS = ["fabric", "quilt", "neoforge", "forge"];

/// Modrinth 把加载器也塞进 categories，这里按固定顺序取出来。
export function loaderLabel(categories: string[]) {
  const found = LOADERS.filter((key) => categories.includes(key));
  return found.map((key) => key.charAt(0).toUpperCase() + key.slice(1)).join(" / ");
}

function versionRank(version: string) {
  return version.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

/// 只保留正式版号，取最低的一版拼成 `1.16+` 这样的区间写法。
export function versionRange(versions: string[]) {
  const releases = versions.filter((version) => /^\d+\.\d+(\.\d+)?$/.test(version));
  if (!releases.length) return "";
  releases.sort((left, right) => {
    const a = versionRank(left);
    const b = versionRank(right);
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const diff = (a[index] ?? 0) - (b[index] ?? 0);
      if (diff !== 0) return diff;
    }
    return 0;
  });
  return `${releases[0]}+`;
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
