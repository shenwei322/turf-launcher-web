import { useState } from "react";

interface InstanceIconProps {
  version: string;
  iconUrl?: string | null;
  loader?: string | null;
  size: number;
}

const LOADER_ICONS: Record<string, string> = {
  Fabric: "Fabric",
  Forge: "Anvil",
  NeoForge: "NeoForge",
  Quilt: "Quilt",
  原版: "Grass",
};

/// 实例图标沿用 Qomicex 的像素图标：优先实例图标，其次按加载器取默认图标。
export function InstanceIcon({ iconUrl, loader, size }: InstanceIconProps) {
  const [failed, setFailed] = useState(false);
  const icon = LOADER_ICONS[(loader ?? "").trim()] ?? "Grass";
  const source = iconUrl && !failed ? iconUrl : `/instances-icons/${icon}.png`;

  return (
    <img
      className="inst-icon"
      src={source}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
