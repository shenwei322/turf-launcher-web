export type VersionGroup = "release" | "snapshot" | "ancient" | "april";

/// 每个版本分组一个方块：正式版草方块、预览版命令方块、远古版基岩、愚人节版 TNT。
/// 素材来自红河素材站（honghemc.cn），1024px 原图缩到 192px 后放在 public/version-icons。
export const VERSION_GROUP_ICON: Record<VersionGroup, string> = {
  release: "/version-icons/grass-block.png",
  snapshot: "/version-icons/command-block.png",
  ancient: "/version-icons/bedrock.png",
  april: "/version-icons/tnt.png",
};

const APRIL_IDS = new Set([
  "15w14a",
  "1.rv-pre1",
  "3d shareware v1.34",
  "20w14infinite",
  "22w13oneblockatatime",
  "23w13a_or_b",
  "24w14potato",
  "25w14craftmine",
]);

/// 实例 id 允许是自定义实例名，认不出的按正式版处理。
export function groupOfVersionId(versionId: string): VersionGroup {
  const id = versionId.trim().toLowerCase();
  if (APRIL_IDS.has(id)) return "april";
  if (/^\d{2}w\d{2}[a-z]$/.test(id) || /-(pre|rc)\d*$/.test(id) || /pre-?release/.test(id)) {
    return "snapshot";
  }
  if (/^[abc]\d/.test(id) || /^(inf|rd)-/.test(id) || /^(alpha|beta)\b/.test(id)) {
    return "ancient";
  }
  return "release";
}
