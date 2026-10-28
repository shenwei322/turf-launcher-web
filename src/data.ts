export type Loader = "Vanilla" | "Fabric" | "Forge";

export interface GameVersion {
  id: string;
  loader: Loader;
  channel: "正式版" | "快照";
  date: string;
  note: string;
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

export interface Account {
  id: string;
  name: string;
  type: "微软账户" | "离线账户";
  uuid: string;
  tone: number;
  active?: boolean;
  status?: string;
}

export type DownloadKind = "game" | "mod" | "shader" | "modpack" | "resourcepack" | "datapack";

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
}
