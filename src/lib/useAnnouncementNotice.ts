import { useEffect, useRef, useState } from "react";
import { downloadApi, isDesktop, type Announcement } from "./download";

const SEEN_PREFIX = "turf.notice.seen.";

/// 启动时取一条未读公告；只弹最新一条，避免连续弹窗。
export function useAnnouncementNotice() {
  const [notice, setNotice] = useState<Announcement | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!isDesktop() || started.current) return;
    started.current = true;

    downloadApi
      .fetchAnnouncements()
      .then((items) => {
        const unseen = items.find((item) => {
          try {
            return window.localStorage.getItem(`${SEEN_PREFIX}${item.id}`) !== "1";
          } catch {
            return true;
          }
        });
        if (unseen) setNotice(unseen);
      })
      .catch(() => undefined);
  }, []);

  const dismiss = () => {
    if (notice) {
      try {
        window.localStorage.setItem(`${SEEN_PREFIX}${notice.id}`, "1");
      } catch {
        // localStorage 不可写时忽略，下次启动仍会提示。
      }
    }
    setNotice(null);
  };

  return { notice, dismiss };
}
