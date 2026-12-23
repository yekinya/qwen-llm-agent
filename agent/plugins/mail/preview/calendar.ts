import { getDb, withTransaction } from "@/services/db/connection";
import { upsertCalendar } from "@/services/db/calendars";
import { loadCalendar, localAccount, saveEvent, savePreferences } from "@/suite/calendar/store";
import { addDays, defaults, newEvent, type CalendarEvent, type View } from "@/suite/calendar/model";
import { fromDisplay } from "@/suite/calendar/time";
import { copyBirthdays } from "@/suite/calendar/birthdays";

const timeZone = "Asia/Seoul";
export const calendarNow = fromDisplay(new Date(2026, 11, 19, 13, 25), timeZone);
export const calendarViews: Record<string, View> = {
  "calendar-day": "day", "calendar-week": "week", "calendar-month": "month",
  "calendar-year": "year", "calendar-event": "week",
  "calendar-popover": "week", "calendar-create": "week", "calendar-month-more": "month",
  "calendar-day-detail": "day", "calendar-week-narrow": "week", "calendar-quick": "week",
};
export const selectedEventId = "sample-1";

export async function seedCalendar() {
  const { calendars } = await loadCalendar();
  await savePreferences({ ...defaults, timeZone });
  const ids = [calendars[0]!.id];
  for (const [displayName, color] of [
    ["스튜디오", "#9b58df"], ["가족", "#2eaf63"], ["문화생활", "#f18a19"], ["운동", "#00a5bc"],
  ] as const) {
    ids.push(await upsertCalendar({ displayName, color, accountId: localAccount, provider: "local",
      remoteId: displayName, isPrimary: false }));
  }
  // The hub also sends guests without birthdays to the calendar's local directory.
  await copyBirthdays({ entries: [
    { id: "park", name: "박도현", emails: ["dohyun@example.org"] },
    { id: "choi", name: "최유진", emails: ["yujin@example.com"] },
  ] });
  const events: CalendarEvent[] = [];
  function add(cal: number, title: string, day: number, hour: number, duration: number, location = "",
    repeat: CalendarEvent["repeat"] = "", month = 11) {
    const local = new Date(2026, month, day, Math.floor(hour), Math.round(hour % 1 * 60));
    const start = hour === 0 ? local : fromDisplay(local, timeZone);
    const end = hour === 0 ? addDays(start, duration) : new Date(+start + duration * 60000);
    const event = { ...newEvent(ids[cal]!, { start, end, allDay: hour === 0 }), title, location,
      tzid: hour === 0 ? undefined : timeZone, repeat, id: "sample-" + (events.length + 1) };
    events.push(event);
    return event;
  }
  const visit = add(1, "봄 전시 답사", 19, 10, 90, "북촌 갤러리");
  visit.attendees = ["dohyun@example.org", "yujin@example.com"];
  visit.reminder = 30;
  visit.url = "https://example.org/gallery";
  visit.notes = "1층 안내 데스크 앞에서 만나요.\n작품 배치도와 조명 견본을 가져갑니다.";
  add(3, "겨울 공예전", 17, 0, 3, "시립미술관");
  add(2, "아버지 생신", 15, 0, 1, "", "YEARLY");
  add(0, "도서 반납일", 13, 0, 1);
  add(4, "아침 수영", 1, 8.5, 60, "체육센터", "WEEKLY");
  add(1, "주간 회의", 7, 10, 60, "큰 회의실", "WEEKLY");
  add(3, "수채화 수업", 2, 14, 120, "문화센터", "WEEKLY");
  add(0, "관리비 납부", 18, 0, 1, "", "MONTHLY", 0);
  add(2, "가족과 점심", 13, 12, 90, "연희동");
  add(4, "강변 걷기", 13, 15.5, 60);
  add(1, "도록 교정", 14, 13, 120, "작업실");
  add(0, "치과 예약", 14, 16, 45);
  add(1, "인쇄소 미팅", 15, 11, 90, "을지로");
  add(2, "케이크 픽업", 15, 16.5, 45);
  add(0, "유진과 커피", 16, 10.5, 60, "카페 숲");
  add(1, "편집 회의", 16, 14.5, 60);
  add(4, "필라테스", 17, 9, 60, "한강로");
  add(1, "표지 시안 검토", 17, 13.5, 90);
  add(0, "안경 찾기", 17, 16.25, 30);
  add(1, "사진 촬영", 18, 9.5, 120, "스튜디오");
  add(3, "독서 모임", 18, 15, 90, "동네 책방");
  add(0, "민서와 점심", 19, 12, 60, "삼청동");
  add(3, "작가와의 대화", 19, 14, 90, "전시장 2층");
  add(0, "자료 전달", 19, 14.5, 45, "안내 데스크");
  add(4, "저녁 산책", 19, 17, 60, "서울숲");
  add(2, "가족 저녁 식사", 19, 19, 90, "연남동");
  add(2, "가족 여행", 24, 0, 4, "강릉");
  add(3, "송년 음악회", 30, 19, 120);
  const names = ["필름 인화", "기획 회의", "가족 저녁", "사진전 관람", "테니스",
    "도서관", "원고 마감", "장보기", "도예 수업", "등산"];
  for (const day of [1, 3, 4, 5, 6, 8, 10, 11, 12, 20, 21, 22, 23, 27, 28, 29, 31]) {
    const index = events.length % names.length;
    add(index % 5, names[index]!, day, 9 + day % 10, 90);
  }
  for (let i = 0; events.length < 100; i++) {
    add(i % 5, names[i % names.length]!, 1 + (i * 9) % 28, 9 + i % 9, 60, "", "", i % 11);
  }
  await withTransaction(async () => {
    for (const event of events) await saveEvent(event);
  });
  const [result] = await (await getDb()).select<{ count: number }[]>("SELECT count(*) AS count FROM calendar_events");
  if (result?.count !== 100) throw new Error("미리보기 일정 수를 확인하세요.");
  const scene = document.documentElement.dataset.scene?.replace(/-dark$/, "");
  if (scene && !location.search) prepareReview(scene);
}

// Standalone HTML opens at the requested review state. The capture script
// drives index.html itself, and interaction tests use the manual entry point.
function prepareReview(scene: string) {
  if (!["calendar-day-detail", "calendar-popover", "calendar-month-more", "calendar-create", "calendar-quick"].includes(scene)) return;
  const root = document.getElementById("root")!;
  const observer = new MutationObserver(() => {
    const visit = root.querySelector<HTMLElement>('.cal-block[data-id="sample-1"]');
    const more = root.querySelector<HTMLElement>('[data-date="2026-12-19"] .fc-daygrid-more-link');
    if (scene === "calendar-month-more" ? !more : !visit) return;
    observer.disconnect();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (scene === "calendar-month-more") more!.click();
      if (scene === "calendar-day-detail") visit!.click();
      if (scene === "calendar-popover") {
        visit!.click();
        visit!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 }));
      }
      if (scene === "calendar-create") {
        const col = root.querySelector<HTMLElement>('.fc-timegrid-col[data-date="2026-12-16"]')!;
        const lane = root.querySelector<HTMLElement>('.fc-timegrid-slot-lane[data-time="12:00:00"]')!;
        const box = col.getBoundingClientRect(), start = lane.parentElement!.getBoundingClientRect();
        const mouse = (type: string, clientY: number) => col.dispatchEvent(new MouseEvent(type,
          { clientX: box.left + box.width / 2, clientY, bubbles: true, cancelable: true }));
        mouse("mousedown", start.top + 2);
        mouse("mousemove", start.top + start.height * 4 - 2);
        mouse("mouseup", start.top + start.height * 4 - 2);
      }
      if (scene === "calendar-quick") {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true, altKey: true }));
        requestAnimationFrame(() => {
          const field = root.querySelector<HTMLInputElement>(".cal-quick input")!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "내일 오후 3시 치과");
          field.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    }));
  });
  observer.observe(root, { childList: true, subtree: true });
}
