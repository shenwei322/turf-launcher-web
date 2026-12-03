import { UpdateDialog } from "./UpdateDialog";
import { AnnouncementDialog } from "./AnnouncementDialog";
import { useLauncherUpdate } from "../lib/useLauncherUpdate";
import { useAnnouncementNotice } from "../lib/useAnnouncementNotice";
import type { ToastKind } from "../lib/toast";

interface LauncherNoticesProps {
  onToast: (text: string, kind?: ToastKind) => void;
}

/// 启动提醒：先处理更新，更新弹窗关闭后再显示未读公告。
export function LauncherNotices({ onToast }: LauncherNoticesProps) {
  const update = useLauncherUpdate(onToast);
  const { notice, dismiss } = useAnnouncementNotice();

  return (
    <>
      <UpdateDialog state={update} />
      {!update.visible && notice && <AnnouncementDialog notice={notice} onClose={dismiss} />}
    </>
  );
}
