/// Modrinth 只返回英文元数据（title / description / categories），界面需要中文。
/// 这里维护常用资源与分类的本地对照：title 归一化后精确匹配，slug 兜底；
/// 未命中返回 null，调用方回退英文原文，再按设置里的翻译接口补一份译文。

export interface ZhProject {
  zh: string;
  note?: string;
}

interface Entry {
  title: string;
  slug: string;
  zh: string;
  note?: string;
}

const ENTRIES: Entry[] = [
  { title: "Sodium", slug: "sodium", zh: "钠", note: "渲染优化，显著提升帧数" },
  { title: "Lithium", slug: "lithium", zh: "锂", note: "通用逻辑与服务端性能优化" },
  { title: "Iris Shaders", slug: "iris", zh: "虹膜光影加载器", note: "让 Sodium 支持光影" },
  { title: "Indium", slug: "indium", zh: "铟", note: "Sodium 渲染接口兼容层" },
  { title: "Sodium Extra", slug: "sodium-extra", zh: "钠：扩展", note: "为钠补足原版视频设置" },
  { title: "Krypton", slug: "krypton", zh: "氪", note: "网络传输优化，降低联机延迟" },
  { title: "FerriteCore", slug: "ferritecore", zh: "FerriteCore 内存优化", note: "降低内存占用" },
  { title: "Entity Culling", slug: "entityculling", zh: "实体剔除", note: "跳过看不见的实体渲染" },
  { title: "ImmediatelyFast", slug: "immediatelyfast", zh: "即时渲染优化", note: "优化界面与文本渲染" },
  { title: "ModernFix", slug: "modernfix", zh: "ModernFix", note: "缩短启动时间并修复内存问题" },
  { title: "Memory Leak Fix", slug: "memoryleakfix", zh: "内存泄漏修复" },
  { title: "LazyDFU", slug: "lazydfu", zh: "LazyDFU", note: "推迟数据修复器初始化" },
  {
    title: "Concurrent Chunk Management Engine (Fabric)",
    slug: "c2me-fabric",
    zh: "C2ME 并发区块生成",
  },
  { title: "Noisium", slug: "noisium", zh: "Noisium", note: "世界生成噪声优化" },
  { title: "Very Many Players (Fabric)", slug: "vmp-fabric", zh: "VMP 高玩家数优化" },
  { title: "BadOptimizations", slug: "badoptimizations", zh: "BadOptimizations", note: "杂项渲染与逻辑优化" },
  { title: "Embeddium", slug: "embeddium", zh: "Embeddium", note: "Forge 端的钠" },
  { title: "Rubidium", slug: "rubidium", zh: "Rubidium", note: "Forge 端渲染优化" },
  { title: "Oculus", slug: "oculus", zh: "Oculus", note: "Forge 端光影加载器" },
  { title: "Nvidium", slug: "nvidium", zh: "Nvidium", note: "针对 N 卡的区块渲染" },
  { title: "Exordium", slug: "exordium", zh: "Exordium", note: "把 HUD 渲染降到低帧率" },

  { title: "Fabric API", slug: "fabric-api", zh: "Fabric API", note: "绝大多数 Fabric 模组的前置" },
  { title: "Architectury API", slug: "architectury-api", zh: "Architectury API", note: "跨加载器前置库" },
  { title: "Cloth Config API", slug: "cloth-config", zh: "Cloth Config API", note: "配置界面前置库" },
  { title: "Balm", slug: "balm", zh: "Balm", note: "跨加载器前置库" },
  { title: "GeckoLib", slug: "geckolib", zh: "GeckoLib", note: "生物动画前置库" },
  { title: "Kotlin for Forge", slug: "kotlin-for-forge", zh: "Kotlin for Forge" },
  { title: "Fzzy Config", slug: "fzzy-config", zh: "Fzzy Config" },

  { title: "Mod Menu", slug: "modmenu", zh: "Mod 菜单", note: "游戏内查看与管理已装模组" },
  { title: "Jade", slug: "jade", zh: "Jade 顶部信息", note: "准星指向方块时显示信息" },
  { title: "WTHIT", slug: "wthit", zh: "WTHIT 顶部信息" },
  { title: "Roughly Enough Items (REI)", slug: "rei", zh: "REI 物品管理器" },
  { title: "Just Enough Items (JEI)", slug: "jei", zh: "JEI 物品管理器" },
  { title: "EMI", slug: "emi", zh: "EMI 配方查看器" },
  { title: "AppleSkin", slug: "appleskin", zh: "苹果皮", note: "显示饥饿值与饱和度" },
  { title: "Xaero's Minimap", slug: "xaeros-minimap", zh: "Xaero 的小地图" },
  { title: "Xaero's World Map", slug: "xaeros-world-map", zh: "Xaero 的世界地图" },
  { title: "JourneyMap", slug: "journeymap", zh: "旅行地图" },
  { title: "Mouse Tweaks", slug: "mouse-tweaks", zh: "鼠标微调" },
  { title: "Controlling", slug: "controlling", zh: "Controlling 按键搜索" },
  { title: "BetterF3", slug: "betterf3", zh: "BetterF3 调试屏" },
  { title: "Inventory Profiles Next", slug: "inventory-profiles-next", zh: "背包整理" },
  { title: "Shulker Box Tooltip", slug: "shulkerboxtooltip", zh: "潜影盒提示" },
  { title: "Zoomify", slug: "zoomify", zh: "缩放", note: "可配置的望远镜" },

  { title: "Create", slug: "create", zh: "机械动力", note: "齿轮与机械自动化" },
  { title: "Create Crafts & Additions", slug: "createaddition", zh: "机械动力：附加" },
  { title: "Create Fabric", slug: "create-fabric", zh: "机械动力（Fabric）" },
  { title: "Immersive Engineering", slug: "immersive-engineering", zh: "沉浸工程" },
  { title: "Mekanism", slug: "mekanism", zh: "通用机械" },
  { title: "Thermal Expansion", slug: "thermal-expansion", zh: "热力膨胀" },
  { title: "Applied Energistics 2", slug: "ae2", zh: "应用能源2", note: "大型存储与自动化网络" },
  { title: "Refined Storage", slug: "refined-storage", zh: "精炼存储" },
  { title: "Botania", slug: "botania", zh: "植物魔法" },
  { title: "Ars Nouveau", slug: "ars-nouveau", zh: "新生魔艺" },
  { title: "Blood Magic", slug: "blood-magic", zh: "血魔法" },
  { title: "Occultism", slug: "occultism", zh: "神秘学" },
  { title: "Powah!", slug: "powah", zh: "Powah 能源" },
  { title: "Modern Industrialization", slug: "modern-industrialization", zh: "现代工业化" },
  { title: "GregTech CEu Modern", slug: "gregtechceu-modern", zh: "格雷科技现代版" },

  { title: "Twilight Forest", slug: "twilightforest", zh: "暮色森林" },
  { title: "Alex's Mobs", slug: "alexsmobs", zh: "Alex 的生物" },
  { title: "Alex's Caves", slug: "alexs-caves", zh: "Alex 的洞穴" },
  { title: "Terralith", slug: "terralith", zh: "Terralith 地形" },
  { title: "Tectonic", slug: "tectonic", zh: "Tectonic 地形" },
  { title: "Dungeons and Taverns", slug: "dungeons-and-taverns", zh: "地牢与酒馆" },
  { title: "YUNG's Better Dungeons", slug: "yungs-better-dungeons", zh: "YUNG 的更好的地牢" },
  { title: "When Dungeons Arise", slug: "when-dungeons-arise", zh: "地牢崛起" },
  { title: "Cobblemon", slug: "cobblemon", zh: "宝可梦" },
  { title: "Farmer's Delight", slug: "farmers-delight", zh: "农夫乐事" },
  { title: "Farmer's Respite", slug: "farmers-respite", zh: "农夫暇息" },
  { title: "Quark", slug: "quark", zh: "夸克" },
  { title: "Supplementaries", slug: "supplementaries", zh: "附属品" },
  { title: "Waystones", slug: "waystones", zh: "传送石碑" },
  { title: "Sophisticated Backpacks", slug: "sophisticated-backpacks", zh: "精致背包" },
  { title: "Serene Seasons", slug: "serene-seasons", zh: "静谧四季" },

  {
    title: "Complementary Reimagined",
    slug: "complementary-reimagined",
    zh: "补全重制版光影",
    note: "写实向，兼容性与帧数均衡",
  },
  { title: "Complementary Shaders - Unbound", slug: "complementary-unbound", zh: "补全光影 Unbound" },
  { title: "BSL Shaders", slug: "bsl-shaders", zh: "BSL 光影" },
  { title: "Photon Shader", slug: "photon-shader", zh: "Photon 光影" },
  { title: "Sildur's Vibrant Shaders", slug: "sildurs-vibrant-shaders", zh: "Sildur 鲜艳光影" },
  { title: "MakeUp - Ultra Fast", slug: "makeup-ultra-fast-shaders", zh: "MakeUp 超快光影" },
  { title: "Bliss Shader", slug: "bliss-shader", zh: "Bliss 光影" },
  { title: "Rethinking Voxels", slug: "rethinking-voxels", zh: "重塑体素光影" },
  { title: "Nostalgia Shaders", slug: "nostalgia-shaders", zh: "怀旧光影" },
  { title: "Solas Shader", slug: "solas-shader", zh: "Solas 光影" },

  { title: "Faithful 32x", slug: "faithful-32x", zh: "Faithful 32x 忠实材质" },
  { title: "Stay True", slug: "stay-true", zh: "Stay True 原版增强" },
  { title: "Fresh Animations", slug: "fresh-animations", zh: "Fresh Animations 生物动画" },
  { title: "Better Leaves", slug: "better-leaves", zh: "更好的树叶" },
  { title: "Excalibur", slug: "excalibur", zh: "Excalibur 中世纪材质" },

  { title: "Fabulously Optimized", slug: "fabulously-optimized", zh: "极致优化整合包" },
  { title: "Simply Optimized", slug: "simply-optimized", zh: "简单优化整合包" },
  { title: "All the Mods 9", slug: "all-the-mods-9", zh: "ATM9 全模组整合包" },
  { title: "All of Fabric 6", slug: "all-of-fabric-6", zh: "All of Fabric 6" },
  { title: "Create: Above and Beyond", slug: "create-above-and-beyond", zh: "机械动力：超越" },
  { title: "Better MC [FORGE]", slug: "better-mc-forge", zh: "Better MC 整合包" },
  { title: "All the Mods 10", slug: "all-the-mods-10", zh: "ATM10 全模组整合包" },
  { title: "DawnCraft", slug: "dawncraft", zh: "破晓之艺", note: "RPG 风格，战斗与任务重做" },
  { title: "Prominence II RPG", slug: "prominence-2-rpg", zh: "卓越 2 RPG 整合包" },
  { title: "Rad 2", slug: "rad-2", zh: "冒险与地牢 2" },

  { title: "JEI - Just Enough Items", slug: "jei", zh: "JEI 物品管理器" },
  { title: "Roughly Enough Items", slug: "roughly-enough-items", zh: "REI 物品管理器" },
  { title: "Just Enough Resources (JER)", slug: "just-enough-resources-jer", zh: "JER 资源查询" },
  { title: "EMI Loot", slug: "emi-loot", zh: "EMI 战利品查询" },
  { title: "Polymorph", slug: "polymorph", zh: "多态合成", note: "解决配方冲突" },
  { title: "Jade Addons", slug: "jade-addons", zh: "Jade 附加信息" },
  { title: "Waila", slug: "waila", zh: "Waila 顶部信息" },

  { title: "Terralith Biomesaplings", slug: "terralith-biomesaplings", zh: "Terralith 群系树苗" },
  { title: "Biomes O' Plenty", slug: "biomes-o-plenty", zh: "超多生物群系" },
  { title: "Oh The Biomes You'll Go", slug: "oh-the-biomes-youll-go", zh: "你将去的生物群系" },
  { title: "The Aether", slug: "the-aether", zh: "以太", note: "天堂维度" },
  { title: "Deeper and Darker", slug: "deeper-and-darker", zh: "深邃黑暗", note: "深暗之域扩展" },
  { title: "Galosphere", slug: "galosphere", zh: "晶洞群系" },

  { title: "Iron's Spells 'n Spellbooks", slug: "irons-spells-n-spellbooks", zh: "Iron 的法术与法术书" },
  { title: "Mahou Tsukai", slug: "mahou-tsukai", zh: "魔法使" },
  { title: "Hex Casting", slug: "hexcasting", zh: "符文施法" },
  { title: "Spectrum", slug: "spectrum", zh: "光谱魔法" },

  { title: "Supplementaries Squared", slug: "supplementaries-squared", zh: "附属品：平方" },
  { title: "Chipped", slug: "chipped", zh: "雕琢方块" },
  { title: "Rechiseled", slug: "rechiseled", zh: "再雕琢" },
  { title: "Macaw's Furniture", slug: "macaws-furniture", zh: "Macaw 的家具" },
  { title: "Macaw's Doors", slug: "macaws-doors", zh: "Macaw 的门" },
  { title: "Macaw's Windows", slug: "macaws-windows", zh: "Macaw 的窗户" },
  { title: "Handcrafted", slug: "handcrafted", zh: "手工家具" },
  { title: "Another Furniture", slug: "another-furniture", zh: "另一种家具" },

  { title: "Simple Voice Chat", slug: "simple-voice-chat", zh: "简单语音聊天" },
  { title: "Essential Mod", slug: "essential", zh: "Essential 联机" },
  { title: "e4mc", slug: "e4mc", zh: "e4mc 内网联机", note: "免端口映射开服" },
  { title: "Open Parties and Claims", slug: "open-parties-and-claims", zh: "队伍与领地" },

  { title: "FallingTree", slug: "fallingtree", zh: "连锁砍树" },
  { title: "Vein Mining", slug: "vein-mining", zh: "连锁挖矿" },
  { title: "Ore Excavation", slug: "ore-excavation", zh: "矿石连锁挖掘" },
  { title: "FTB Ultimine", slug: "ftb-ultimine", zh: "FTB 连锁采集" },
  { title: "Tree Harvester", slug: "tree-harvester", zh: "砍树收割" },

  { title: "Corpse", slug: "corpse", zh: "尸体", note: "死亡后物品留在尸体里" },
  { title: "Gravestone Mod", slug: "gravestone-mod", zh: "墓碑" },
  { title: "Totem of Undying", slug: "totem-of-undying", zh: "不死图腾扩展" },

  { title: "Sodium Extra Information", slug: "sodium-extra-information", zh: "钠：扩展信息" },
  { title: "Reese's Sodium Options", slug: "reeses-sodium-options", zh: "Reese 的钠视频设置" },
  { title: "Iris & Sodium Flywheel Compat", slug: "iris-flywheel-compat", zh: "光影飞轮兼容" },
  { title: "Effective", slug: "effective", zh: "生效特效", note: "瀑布与火焰粒子" },
  { title: "Visuality", slug: "visuality", zh: "视觉特效" },
  { title: "Particles Rain", slug: "particles-rain", zh: "粒子雨" },
  { title: "Physics Mod", slug: "physics-mod", zh: "物理效果" },
  { title: "Sound Physics Remastered", slug: "sound-physics-remastered", zh: "音效物理重制" },
  { title: "AmbientSounds 6", slug: "ambientsounds", zh: "环境音效" },
  { title: "Presence Footsteps", slug: "presence-footsteps", zh: "脚步声音效" },
  { title: "Dynamic FPS", slug: "dynamic-fps", zh: "动态帧率", note: "切后台时降帧省电" },
  { title: "Better Clouds", slug: "better-clouds", zh: "更好的云" },
  { title: "Particle Core", slug: "particle-core", zh: "粒子核心优化" },

  { title: "Epic Fight", slug: "epic-fight", zh: "史诗战斗", note: "动作化战斗系统" },
  { title: "Better Combat", slug: "better-combat", zh: "更好的战斗" },
  { title: "Simply Swords", slug: "simply-swords", zh: "简朴刀剑" },
  { title: "Minecraft Dungeons Weapons", slug: "mcdw", zh: "地下城武器" },
  { title: "Spell Engine", slug: "spell-engine", zh: "法术引擎" },
  { title: "RPG Series", slug: "rpg-series", zh: "RPG 系列" },

  { title: "Bountiful", slug: "bountiful", zh: "悬赏任务" },
  { title: "FTB Quests", slug: "ftb-quests", zh: "FTB 任务" },
  { title: "HQM - Hardcore Questing Mode", slug: "hardcore-questing-mode", zh: "极限任务模式" },

  { title: "Puzzles Lib", slug: "puzzles-lib", zh: "Puzzles 前置库" },
  { title: "Bookshelf", slug: "bookshelf", zh: "Bookshelf 前置库" },
  { title: "Forgified Fabric API", slug: "forgified-fabric-api", zh: "Forge 版 Fabric API" },
  { title: "Sinytra Connector", slug: "connector", zh: "Sinytra 连接器", note: "Forge 上跑 Fabric Mod" },
  { title: "Kiwi Library", slug: "kiwi", zh: "Kiwi 前置库" },
  { title: "Moonlight Lib", slug: "moonlight", zh: "月光前置库" },
  { title: "Curios API", slug: "curios", zh: "Curios 饰品栏 API" },
  { title: "Trinkets", slug: "trinkets", zh: "Trinkets 饰品栏" },

  { title: "Replay Mod", slug: "replay-mod", zh: "回放 Mod", note: "录制与回放游戏" },
  { title: "Flashback", slug: "flashback", zh: "闪回录像" },
  { title: "Do a Barrel Roll", slug: "do-a-barrel-roll", zh: "翻滚飞行" },
  { title: "Elytra Trims", slug: "elytra-trims", zh: "鞘翅纹饰" },
  { title: "Not Enough Animations", slug: "not-enough-animations", zh: "动作不足动画" },
  { title: "First-person Model", slug: "first-person-model", zh: "第一人称模型" },
  { title: "Better Third Person", slug: "better-third-person", zh: "更好的第三人称" },
  { title: "Shoulder Surfing Reloaded", slug: "shoulder-surfing-reloaded", zh: "越肩视角" },
  { title: "Camera Utils", slug: "camera-utils", zh: "相机工具" },
  { title: "Freecam", slug: "freecam", zh: "自由相机" },
  { title: "Tweakeroo", slug: "tweakeroo", zh: "Tweakeroo 微调" },
  { title: "Litematica", slug: "litematica", zh: "投影", note: "建筑蓝图投影" },
  { title: "MiniHUD", slug: "minihud", zh: "MiniHUD 信息显示" },
  { title: "MaLiLib", slug: "malilib", zh: "MaLiLib 前置库" },
  { title: "Item Scroller", slug: "item-scroller", zh: "物品滚轮" },
  { title: "WorldEdit", slug: "worldedit", zh: "创世神", note: "WorldEdit 建筑编辑" },
  { title: "Axiom", slug: "axiom", zh: "Axiom 建筑编辑器" },
];

const CATEGORY_ZH: Record<string, string> = {
  adventure: "冒险",
  cursed: "诡异",
  decoration: "装饰",
  economy: "经济",
  equipment: "装备",
  food: "食物",
  "game-mechanics": "游戏机制",
  library: "前置库",
  magic: "魔法",
  management: "管理",
  minigame: "小游戏",
  mobs: "生物",
  optimization: "优化",
  social: "社交",
  storage: "存储",
  technology: "科技",
  transportation: "交通",
  utility: "工具",
  worldgen: "世界生成",
  audio: "音效",
  blocks: "方块",
  combat: "战斗",
  entities: "实体",
  environment: "环境",
  fonts: "字体",
  gui: "界面",
  items: "物品",
  locale: "语言",
  models: "模型",
  realistic: "写实",
  simplistic: "简约",
  themed: "主题",
  tweaks: "微调",
  cartoon: "卡通",
  fantasy: "幻想",
  medieval: "中世纪",
  modern: "现代",
  bloom: "泛光",
  "semi-realistic": "半写实",
  shadows: "阴影",
  "vanilla-like": "原版风",
  challenge: "挑战",
  "kitchen-sink": "综合",
  multiplayer: "多人",
  quests: "任务",
};

function normalize(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ");
}

const BY_TITLE = new Map<string, ZhProject>();
const BY_SLUG = new Map<string, ZhProject>();

for (const entry of ENTRIES) {
  const value: ZhProject = entry.note ? { zh: entry.zh, note: entry.note } : { zh: entry.zh };
  BY_TITLE.set(normalize(entry.title), value);
  BY_SLUG.set(entry.slug, value);
}

const ALIASES = ENTRIES.filter((entry) => entry.zh.length >= 2).sort(
  (a, b) => b.zh.length - a.zh.length
);

export function projectZh(title: string, slug?: string): ZhProject | null {
  const hit = BY_TITLE.get(normalize(title));
  if (hit) return hit;
  if (slug) return BY_SLUG.get(slug) ?? null;
  return null;
}

export function projectTitle(title: string, slug?: string): string {
  return projectZh(title, slug)?.zh ?? title;
}

export function categoryZh(value: string): string {
  return CATEGORY_ZH[value] ?? value;
}

/// 中文名反查英文项目名，让「机械动力」这类输入能命中 Modrinth 的英文索引。
/// 单字中文名（钠、锂、氪）不参与，避免误伤其他关键词。
export function projectAlias(query: string): string {
  const text = query.trim();
  if (!text) return "";
  for (const entry of ALIASES) {
    if (text.includes(entry.zh)) return entry.title;
  }
  return "";
}

/// 输入是否含有中日韩文字（用于判断要不要走翻译接口兜底）。
export function hasCjk(text: string): boolean {
  return /[㐀-䶿一-鿿豈-﫿]/.test(text);
}

/// 中文查询在本地对照里命中多个项目时，取热度最高的一个的英文名。
/// 与 projectAlias 的区别：这里允许「背包」命中「精致背包」「背包整理」后取第一个。
export function projectCandidates(query: string, limit = 3): string[] {
  const text = query.trim();
  if (!text) return [];
  const out: string[] = [];
  for (const entry of ALIASES) {
    if (text.includes(entry.zh) || entry.zh.includes(text)) {
      out.push(entry.title);
      if (out.length >= limit) break;
    }
  }
  return out;
}
