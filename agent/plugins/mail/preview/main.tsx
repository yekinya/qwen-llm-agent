import { createRoot } from "react-dom/client";
import { runMigrations } from "@/services/db/migrations";
import "./preview.css";

// Vite removes the other window imports before inlining each offline build.
async function preview() {
  await runMigrations();
  const base = (document.documentElement.dataset.scene || location.search.slice(1)).replace(/-dark$/, "");
  if (import.meta.env.VITE_SUITE_APP === "calendar") {
    const { CalendarWindow } = await import("@/suite/calendar/CalendarWindow");
    const { calendarNow, calendarViews, seedCalendar, selectedEventId } = await import("./calendar");
    await seedCalendar();
    return <CalendarWindow now={calendarNow} initialView={calendarViews[base]}
      initialEventId={base === "calendar-event" ? selectedEventId : undefined}/>;
  }
  if (import.meta.env.VITE_SUITE_APP === "contacts") {
    const { ContactsWindow } = await import("@/suite/contacts/ContactsWindow");
    const { seedContacts, importSample } = await import("./contacts");
    await seedContacts();
    return <ContactsWindow initialEdit={base === "contacts-edit"}
      initialQuery={base === "contacts-search" ? "ㄱㅁ" : ""}
      initialImport={base === "contacts-import" ? importSample : undefined}/>;
  }
  return (await import("./mail")).mailPreview();
}

const root = document.getElementById("root")!;
void preview().then(view => createRoot(root).render(view)).catch(error => {
  console.error(error);
  root.textContent = "미리보기를 준비하지 못했습니다.";
});
