import { VERSION_GROUP_ICON, groupOfVersionId, type VersionGroup } from "../lib/version-block";

interface McVersionIconProps {
  size?: number;
  className?: string;
  version?: string;
  group?: VersionGroup;
}

/// 官方启动器风格的版本图标：按版本分组取方块，见 lib/version-block。
export function McVersionIcon({ size = 24, className, version = "", group }: McVersionIconProps) {
  const key = group ?? groupOfVersionId(version);

  return (
    <img
      src={VERSION_GROUP_ICON[key]}
      width={size}
      height={size}
      className={className}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
