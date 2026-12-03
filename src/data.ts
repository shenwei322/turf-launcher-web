export type Loader = "Vanilla" | "Fabric" | "Forge";

export const loaderLabel: Record<Loader, string> = {
  Vanilla: "原版",
  Fabric: "Fabric",
  Forge: "Forge",
};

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
