import UseAnimations from "react-useanimations";
import type { Interaction } from "react-useanimations";
import activity from "react-useanimations/lib/activity";
import arrowLeft from "react-useanimations/lib/arrowLeft";
import checkCircle from "react-useanimations/lib/checkCircle";
import coffee from "react-useanimations/lib/coffee";
import copy from "react-useanimations/lib/copy";
import download from "react-useanimations/lib/download";
import externalLink from "react-useanimations/lib/externalLink";
import fileText from "react-useanimations/lib/fileText";
import folder from "react-useanimations/lib/folder";
import globe from "react-useanimations/lib/globe";
import home from "react-useanimations/lib/home";
import info from "react-useanimations/lib/info";
import layers from "react-useanimations/lib/layers";
import monitor from "react-useanimations/lib/monitor";
import playPause from "react-useanimations/lib/playPause";
import plusCircle from "react-useanimations/lib/plusCircle";
import refresh from "react-useanimations/lib/refresh";
import save from "react-useanimations/lib/save";
import searchToX from "react-useanimations/lib/searchToX";
import settings from "react-useanimations/lib/settings";
import trash from "react-useanimations/lib/trash";
import user from "react-useanimations/lib/user";

const ICONS = {
  activity,
  arrowLeft,
  checkCircle,
  coffee,
  copy,
  download,
  externalLink,
  fileText,
  folder,
  globe,
  home,
  info,
  layers,
  monitor,
  playPause,
  plusCircle,
  refresh,
  save,
  searchToX,
  settings,
  trash,
  user,
};

export type AppIconName = keyof typeof ICONS;

interface AnimatedIconProps {
  name: AppIconName;
  size?: number;
  className?: string;
  interaction?: Interaction;
}

/// useAnimations 的 Lottie 图标；默认悬停播放，颜色跟随父级文字色。
export function AnimatedIcon({
  name,
  size = 16,
  className,
  interaction = "hover",
}: AnimatedIconProps) {
  return (
    <UseAnimations
      animation={ICONS[name]}
      size={size}
      strokeColor="currentColor"
      interaction={interaction}
      className={className}
      aria-hidden
    />
  );
}
