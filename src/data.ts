export type Loader = "Vanilla" | "Fabric" | "Forge";

export interface GameVersion {
  id: string;
  loader: Loader;
  channel: "正式版" | "快照";
  date: string;
  note: string;
}

export interface ModItem {
  id: string;
  name: string;
  version: string;
  file: string;
  size: string;
  tag: "优化" | "光影" | "前置" | "界面" | "辅助";
  enabled: boolean;
  update?: boolean;
}

export const loaderLabel: Record<Loader, string> = {
  Vanilla: "原版",
  Fabric: "Fabric",
  Forge: "Forge",
};

export const versions: GameVersion[] = [
  { id: "1.21.4", loader: "Fabric", channel: "正式版", date: "2025-03-11", note: "Fabric 0.16.10" },
  { id: "1.21.4", loader: "Vanilla", channel: "正式版", date: "2025-03-11", note: "最新正式版" },
  { id: "1.20.1", loader: "Forge", channel: "正式版", date: "2023-06-12", note: "Forge 47.4.0" },
  { id: "1.20.1", loader: "Vanilla", channel: "正式版", date: "2023-06-12", note: "长期稳定" },
  { id: "1.19.2", loader: "Fabric", channel: "正式版", date: "2022-08-05", note: "Fabric 0.15.11" },
  { id: "1.18.2", loader: "Forge", channel: "正式版", date: "2022-02-28", note: "Forge 40.2.21" },
  { id: "1.16.5", loader: "Forge", channel: "正式版", date: "2021-01-14", note: "模组兼容性最好" },
  { id: "25w07a", loader: "Vanilla", channel: "快照", date: "2025-02-12", note: "实验性快照" },
];

export const mods: ModItem[] = [
  { id: "sodium", name: "Sodium", version: "0.6.9", file: "sodium-fabric-0.6.9.jar", size: "1.2 MB", tag: "优化", enabled: true },
  { id: "iris", name: "Iris Shaders", version: "1.8.1", file: "iris-1.8.1.jar", size: "9.4 MB", tag: "光影", enabled: true },
  { id: "modmenu", name: "Mod Menu", version: "11.0.3", file: "modmenu-11.0.3.jar", size: "1.1 MB", tag: "界面", enabled: true },
  { id: "lithium", name: "Lithium", version: "0.14.3", file: "lithium-0.14.3.jar", size: "1.6 MB", tag: "优化", enabled: true, update: true },
  { id: "fabric-api", name: "Fabric API", version: "0.115.0", file: "fabric-api-0.115.0.jar", size: "2.3 MB", tag: "前置", enabled: true, update: true },
  { id: "jei", name: "JEI", version: "19.21.0", file: "jei-1.21.4-19.21.0.jar", size: "1.8 MB", tag: "辅助", enabled: false },
];

export interface Account {
  id: string;
  name: string;
  type: "微软账户" | "离线账户";
  uuid: string;
  tone: number;
  active?: boolean;
  status?: string;
}

export const accounts: Account[] = [
  {
    id: "steve",
    name: "Steve",
    type: "离线账户",
    uuid: "069a79f4-44e9-4726-a5be-fca90e38aaf5",
    tone: 0,
    active: true,
  },
  {
    id: "alex",
    name: "Alex",
    type: "微软账户",
    uuid: "6c1c9a0b-3f8f-4b8f-9f11-2f4a3e5d7c01",
    tone: 1,
    status: "令牌有效至 2026-04-18",
  },
  {
    id: "notch",
    name: "Notch",
    type: "微软账户",
    uuid: "b50ad385-829d-3141-a216-7e7d7527f9e4",
    tone: 2,
    status: "令牌已过期",
  },
];

export type DownloadKind = "game" | "mod" | "shader" | "modpack" | "resourcepack" | "datapack";

export interface DownloadItem {
  id: string;
  kind: DownloadKind;
  name: string;
  version: string;
  desc: string;
  meta: string;
  tag?: string;
}

export const downloadItems: DownloadItem[] = [
  // 游戏版本
  { id: "g-1.21.4", kind: "game", name: "1.21.4", version: "正式版", desc: "最新正式版 · 原版客户端，包含全部资源文件", meta: "378 MB", tag: "推荐" },
  { id: "g-1.21.4-fabric", kind: "game", name: "1.21.4 Fabric", version: "Fabric 0.16.10", desc: "预装 Fabric 加载器，适合安装优化与功能 Mod", meta: "412 MB" },
  { id: "g-1.20.1-forge", kind: "game", name: "1.20.1 Forge", version: "Forge 47.4.0", desc: "模组生态最完整的长期版本", meta: "386 MB", tag: "热门" },
  { id: "g-1.21.3", kind: "game", name: "1.21.3", version: "正式版", desc: "上一个正式版本，兼容部分尚未更新的 Mod", meta: "371 MB" },
  { id: "g-1.19.2-fabric", kind: "game", name: "1.19.2 Fabric", version: "Fabric 0.15.11", desc: "老版本整合包常用，性能模组齐全", meta: "352 MB" },
  { id: "g-25w07a", kind: "game", name: "25w07a", version: "快照", desc: "实验性快照，仅供测试新特性", meta: "366 MB" },

  // Mod
  { id: "m-sodium", kind: "mod", name: "Sodium", version: "0.6.9", desc: "渲染优化，显著提升帧率", meta: "1.2 MB · Fabric 1.21.4", tag: "热门" },
  { id: "m-iris", kind: "mod", name: "Iris Shaders", version: "1.8.1", desc: "光影加载器，兼容 OptiFine 光影包", meta: "9.4 MB · Fabric 1.21.4" },
  { id: "m-lithium", kind: "mod", name: "Lithium", version: "0.14.3", desc: "服务端与客户端逻辑优化", meta: "1.6 MB · Fabric 1.21.4" },
  { id: "m-fabric-api", kind: "mod", name: "Fabric API", version: "0.115.0", desc: "大多数 Fabric Mod 的前置依赖", meta: "2.3 MB · Fabric 1.21.4", tag: "前置" },
  { id: "m-create", kind: "mod", name: "Create", version: "6.0.4", desc: "机械动力，自动化与齿轮装置", meta: "8.7 MB · Forge 1.20.1", tag: "热门" },
  { id: "m-jei", kind: "mod", name: "JEI", version: "19.21.0", desc: "物品配方查询", meta: "1.8 MB · Fabric 1.21.4" },

  // 光影
  { id: "s-complementary", kind: "shader", name: "Complementary Reimagined", version: "r5.3", desc: "自然光感，性能与画质平衡", meta: "4.1 MB", tag: "推荐" },
  { id: "s-bsl", kind: "shader", name: "BSL Shaders", version: "8.2.4", desc: "柔和色调，夜晚与水体表现优秀", meta: "3.6 MB" },
  { id: "s-seus", kind: "shader", name: "SEUS PTGI HRR", version: "3.0", desc: "路径追踪风格，对显卡要求较高", meta: "2.8 MB" },
  { id: "s-photon", kind: "shader", name: "Photon", version: "1.1", desc: "体积光与云层细节丰富", meta: "5.2 MB" },
  { id: "s-makeup", kind: "shader", name: "MakeUp Ultra Fast", version: "8.7", desc: "轻量光影，适合低配设备", meta: "1.1 MB" },

  // 资源包
  { id: "r-bdcraft", kind: "resourcepack", name: "BDcraft", version: "1.21", desc: "卡通风格材质，方块与界面整体重绘", meta: "48 MB · 128x", tag: "热门" },
  { id: "r-fresh", kind: "resourcepack", name: "Fresh Animations", version: "1.9", desc: "生物动作重做，需 OptiFine 或实体模型支持", meta: "12 MB · 64x" },
  { id: "r-staytrue", kind: "resourcepack", name: "Stay True", version: "1.21.4", desc: "保留原版观感的轻度材质优化", meta: "9 MB · 16x" },
  { id: "r-xali", kind: "resourcepack", name: "Xali's Enchanted Books", version: "3.2", desc: "附魔书图标区分，方便整理", meta: "2 MB · 32x" },
  { id: "r-barebones", kind: "resourcepack", name: "Bare Bones", version: "1.21", desc: "极简风格，贴近宣传片画面", meta: "6 MB · 16x" },

  // 整合包
  { id: "p-fabulously", kind: "modpack", name: "Fabulously Optimized", version: "6.5.0", desc: "以优化为主的轻量整合，接近原版体验", meta: "42 个 Mod · 1.2 GB", tag: "热门" },
  { id: "p-bettermc", kind: "modpack", name: "Better MC [Fabric]", version: "39", desc: "冒险向整合，新增大量结构与生物", meta: "186 个 Mod · 3.8 GB" },
  { id: "p-dawncraft", kind: "modpack", name: "DawnCraft", version: "2.0.6", desc: "RPG 风格，战斗与任务线重做", meta: "213 个 Mod · 5.1 GB" },
  { id: "p-atm10", kind: "modpack", name: "All the Mods 10", version: "2.4.0", desc: "科技与魔法全家桶，适合长期游玩", meta: "372 个 Mod · 6.4 GB" },
];

export type McVersionType = "正式版" | "快照" | "旧版";

export interface McVersion {
  id: string;
  type: McVersionType;
  date: string;
  size: string;
}

export const mcVersions: McVersion[] = [
  { id: "1.21.4", type: "正式版", date: "2024-12-03", size: "378 MB" },
  { id: "1.21.3", type: "正式版", date: "2024-10-23", size: "371 MB" },
  { id: "1.21.1", type: "正式版", date: "2024-08-08", size: "369 MB" },
  { id: "1.21", type: "正式版", date: "2024-06-13", size: "368 MB" },
  { id: "1.20.6", type: "正式版", date: "2024-04-29", size: "365 MB" },
  { id: "1.20.4", type: "正式版", date: "2023-12-07", size: "362 MB" },
  { id: "1.20.1", type: "正式版", date: "2023-06-12", size: "360 MB" },
  { id: "1.19.4", type: "正式版", date: "2023-03-14", size: "356 MB" },
  { id: "1.19.2", type: "正式版", date: "2022-08-05", size: "352 MB" },
  { id: "1.18.2", type: "正式版", date: "2022-02-28", size: "348 MB" },
  { id: "1.17.1", type: "正式版", date: "2021-07-06", size: "341 MB" },
  { id: "1.16.5", type: "正式版", date: "2021-01-14", size: "336 MB" },
  { id: "1.15.2", type: "正式版", date: "2020-01-17", size: "318 MB" },
  { id: "1.14.4", type: "正式版", date: "2019-07-19", size: "284 MB" },
  { id: "1.12.2", type: "正式版", date: "2017-09-18", size: "186 MB" },
  { id: "1.8.9", type: "正式版", date: "2015-12-09", size: "132 MB" },
  { id: "25w07a", type: "快照", date: "2025-02-12", size: "366 MB" },
  { id: "25w03a", type: "快照", date: "2025-01-15", size: "364 MB" },
  { id: "24w46a", type: "快照", date: "2024-11-13", size: "372 MB" },
  { id: "24w33a", type: "快照", date: "2024-08-15", size: "370 MB" },
  { id: "1.7.10", type: "旧版", date: "2014-06-26", size: "98 MB" },
  { id: "1.6.4", type: "旧版", date: "2013-09-19", size: "88 MB" },
  { id: "1.5.2", type: "旧版", date: "2013-05-02", size: "76 MB" },
  { id: "1.2.5", type: "旧版", date: "2012-04-04", size: "62 MB" },
  { id: "b1.7.3", type: "旧版", date: "2011-07-08", size: "24 MB" },
  { id: "a1.2.6", type: "旧版", date: "2010-12-03", size: "9 MB" },
];

export interface ResourcePack {
  id: string;
  name: string;
  format: string;
  size: string;
  enabled: boolean;
}

export const resourcePacks: ResourcePack[] = [
  { id: "rp-bdcraft", name: "BDcraft", format: "1.21.x", size: "48 MB", enabled: true },
  { id: "rp-staytrue", name: "Stay True", format: "1.21.x", size: "9 MB", enabled: true },
  { id: "rp-fresh", name: "Fresh Animations", format: "1.21.x", size: "12 MB", enabled: false },
  { id: "rp-barebones", name: "Bare Bones", format: "1.21.x", size: "6 MB", enabled: false },
  { id: "rp-xali", name: "Xali's Enchanted Books", format: "1.21.x", size: "2 MB", enabled: false },
];

export interface ShaderPack {
  id: string;
  name: string;
  version: string;
  size: string;
  enabled: boolean;
}

export const shaderPacks: ShaderPack[] = [
  { id: "sp-complementary", name: "Complementary Reimagined", version: "r5.3", size: "4.1 MB", enabled: true },
  { id: "sp-bsl", name: "BSL Shaders", version: "8.2.4", size: "3.6 MB", enabled: false },
  { id: "sp-photon", name: "Photon", version: "1.1", size: "5.2 MB", enabled: false },
  { id: "sp-makeup", name: "MakeUp Ultra Fast", version: "8.7", size: "1.1 MB", enabled: false },
];

export interface WorldItem {
  id: string;
  name: string;
  mode: "生存" | "创造" | "冒险";
  version: string;
  size: string;
  lastPlayed: string;
}

export const worlds: WorldItem[] = [
  { id: "w-main", name: "新的世界", mode: "生存", version: "1.21.4", size: "412 MB", lastPlayed: "2 小时前" },
  { id: "w-redstone", name: "红石试验场", mode: "创造", version: "1.21.4", size: "88 MB", lastPlayed: "昨天" },
  { id: "w-skyblock", name: "空岛生存", mode: "生存", version: "1.21.4", size: "96 MB", lastPlayed: "3 天前" },
  { id: "w-build", name: "建筑存档", mode: "创造", version: "1.21.4", size: "1.2 GB", lastPlayed: "上周" },
];

export const logLines: string[] = [
  "[17:02:41] [main/INFO] Loading Minecraft 1.21.4 with Fabric Loader 0.16.10",
  "[17:02:41] [main/INFO] Loading 6 mods:",
  "[17:02:41] [main/INFO] - sodium 0.6.9",
  "[17:02:41] [main/INFO] - iris 1.8.1",
  "[17:02:41] [main/INFO] - modmenu 11.0.3",
  "[17:02:41] [main/INFO] - lithium 0.14.3",
  "[17:02:41] [main/INFO] - fabric-api 0.115.0",
  "[17:02:42] [main/INFO] - jei 19.21.0 (disabled)",
  "[17:02:43] [Render thread/INFO] OpenGL 4.6, NVIDIA GeForce RTX 4070",
  "[17:02:44] [Render thread/INFO] Loading 128x resource pack BDcraft",
  "[17:02:45] [main/WARN] Shader pack Complementary Reimagined requires Iris 1.8.0+",
  "[17:02:46] [main/WARN] Mod jei is disabled by user",
  "[17:02:48] [main/ERROR] java.lang.NoClassDefFoundError: net/minecraft/class_310",
  "[17:02:48] [main/ERROR] at net.fabricmc.loader.impl.launch.knot.KnotClient.main(KnotClient.java:63)",
  "[17:02:48] [main/INFO] Game crashed after 7.2s",
];

const forgeMods: ModItem[] = [
  { id: "create", name: "Create", version: "6.0.4", file: "create-1.20.1-6.0.4.jar", size: "8.7 MB", tag: "辅助", enabled: true },
  { id: "jei-forge", name: "JEI", version: "15.20.0", file: "jei-1.20.1-15.20.0.jar", size: "1.6 MB", tag: "辅助", enabled: true, update: true },
  { id: "embeddium", name: "Embeddium", version: "0.3.31", file: "embeddium-0.3.31+mc1.20.1.jar", size: "1.3 MB", tag: "优化", enabled: true },
  { id: "geckolib", name: "GeckoLib", version: "4.4.9", file: "geckolib-forge-1.20.1-4.4.9.jar", size: "1.1 MB", tag: "前置", enabled: true },
  { id: "ftb-quests", name: "FTB Quests", version: "2001.1.0", file: "ftb-quests-forge-2001.1.0.jar", size: "2.4 MB", tag: "界面", enabled: false },
];

const legacyFabricMods: ModItem[] = [
  { id: "sodium-119", name: "Sodium", version: "0.4.10", file: "sodium-fabric-mc1.19.2-0.4.10.jar", size: "970 KB", tag: "优化", enabled: true },
  { id: "iris-119", name: "Iris Shaders", version: "1.6.4", file: "iris-mc1.19.2-1.6.4.jar", size: "8.1 MB", tag: "光影", enabled: true },
  { id: "fabric-api-119", name: "Fabric API", version: "0.76.0", file: "fabric-api-0.76.0+1.19.2.jar", size: "1.9 MB", tag: "前置", enabled: true },
];

const vanillaPacks: ResourcePack[] = [
  { id: "rp-vanilla-bdcraft", name: "BDcraft", format: "1.21.x", size: "48 MB", enabled: true },
];

const vanillaWorlds: WorldItem[] = [
  { id: "w-vanilla", name: "原版世界", mode: "生存", version: "1.21.4", size: "268 MB", lastPlayed: "昨天" },
];

export interface InstanceResources {
  mods: ModItem[];
  packs: ResourcePack[];
  shaders: ShaderPack[];
  worlds: WorldItem[];
  memory: number;
  jvmArgs: string;
  preLaunch: string;
}

export const instanceResources: Record<string, InstanceResources> = {
  "1.21.4:Fabric": {
    mods,
    packs: resourcePacks,
    shaders: shaderPacks,
    worlds,
    memory: 4096,
    jvmArgs: "-XX:+UseG1GC -XX:+AlwaysPreTouch",
    preLaunch: "",
  },
  "1.20.1:Forge": {
    mods: forgeMods,
    packs: [],
    shaders: [],
    worlds: worlds.slice(0, 2),
    memory: 6144,
    jvmArgs: "-XX:+UseG1GC -XX:MaxGCPauseMillis=50",
    preLaunch: "",
  },
  "1.19.2:Fabric": {
    mods: legacyFabricMods,
    packs: [],
    shaders: shaderPacks.slice(0, 1),
    worlds: worlds.slice(2),
    memory: 3072,
    jvmArgs: "-XX:+UseG1GC",
    preLaunch: "",
  },
  "1.21.4:Vanilla": {
    mods: [],
    packs: vanillaPacks,
    shaders: [],
    worlds: vanillaWorlds,
    memory: 2048,
    jvmArgs: "",
    preLaunch: "",
  },
};

export function resourcesFor(versionId: string, loader: Loader): InstanceResources {
  return (
    instanceResources[`${versionId}:${loader}`] ?? {
      mods: [],
      packs: [],
      shaders: [],
      worlds: [],
      memory: 2048,
      jvmArgs: "",
      preLaunch: "",
    }
  );
}

export const LAUNCH_STEPS: [number, string][] = [
  [30, "正在检查版本文件"],
  [60, "正在检测 Java"],
  [85, "正在构建启动参数"],
  [100, "正在启动 Java 进程"],
];

export interface RunningGame {
  id: string;
  versionId: string;
  loader: Loader;
  pid: number;
  startedAt: number;
  memory: string;
  cpu: string;
}

export const initialRunning: RunningGame[] = [
  {
    id: "run-seed",
    versionId: "1.21.4",
    loader: "Fabric",
    pid: 18432,
    startedAt: Date.now() - 8 * 60 * 1000,
    memory: "1.6 GB",
    cpu: "18%",
  },
];


