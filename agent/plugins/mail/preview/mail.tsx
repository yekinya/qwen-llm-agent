import SettingsWindow from "@/suite/settings/SettingsWindow";
import { insertFilter } from "@/services/db/filters";
import { useEffect, useState } from "react";
import { useThreadStore } from "@/stores/threadStore";
import { MailWindow } from "@/suite/mail/MailWindow";
import { arrive, folder, seed } from "./seed";
import { ComposePreview } from "./compose";
import { showDemo } from "./ai";
import { mailCommand } from "@/suite/mail/events/engine";

const scene = document.documentElement.dataset.scene || location.search.slice(1) || "empty";
const base = scene.replace(/-dark$/, "");
const reader = base.startsWith("reader-") || base === "quicklook";
function Preview() {
  const [current, progress] = useState(23);
  useEffect(() => {
    if (base === "ai-panel") return showDemo();
    if (scene.startsWith("inbox")) document.querySelector<HTMLElement>('[role="listbox"]')?.focus();
    if (base === "quicklook" || base === "reader-dates") {
      const selector = base === "quicklook" ? '[aria-label$=".png 미리보기"]' : '.reader-text a[title="캘린더에 추가"]';
      const observer = new MutationObserver(() => {
        const target = document.querySelector<HTMLElement>(selector);
        if (target) { observer.disconnect(); target.click(); }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      return () => observer.disconnect();
    }
    if (scene !== "syncing") return;
    let index = 0;
    const timer = setInterval(async () => {
      await arrive(index++);
      progress(23 + index);
      if (index === 55) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return <MailWindow revision={0} sync={() => {}} onAdded={() => {}}
    status={scene === "syncing" && current < 78 ? {status:"syncing", progress:{phase:"messages",current,total:78,folder:"받은 편지함"}} : undefined}
    initialBox={scene === "folder" ? folder : undefined} initialQuery={scene === "search" ? "전시" : ""}/>;
}

export async function mailPreview() {
  if (scene !== "empty") await mailCommand("directory_sync", { entries: [
    { id: "kang", name: "강민서", emails: ["minseo.kang@example.org"], vip: true },
    { id: "park", name: "박도현", emails: ["dohyun@example.org"] },
    { id: "choi", name: "최유진", emails: ["yujin@example.com", "yujin@example.org"] },
  ] });
  if (scene.startsWith("compose-")) return <ComposePreview scene={scene}/>;
  if (scene !== "empty") await seed(base);
  if (base.startsWith("settings-")) {
    await insertFilter({ accountId: "home", name: "전시 일정에 깃발 표시", criteria: { subject: "전시" }, actions: { star: true } });
    await insertFilter({ accountId: "home", name: "도서관 알림 읽음 처리", criteria: { from: "library@example.org" }, actions: { markRead: true } });
    await insertFilter({ accountId: "home", name: "지난 소식지 보관", criteria: { subject: "소식지" }, actions: { archive: true }, isEnabled: false });
    return <SettingsWindow initial={base.slice(9)} preview/>;
  }
  if (base === "ai-panel" || reader || scene.startsWith("inbox") || scene === "search") useThreadStore.getState().selectThread("t1");
  return <Preview/>;
}
