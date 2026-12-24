import { upsertAttachment } from "@/services/db/attachments";
import { encodeBytes } from "@/suite/mail/attachmentData";
import { processIncoming } from "@/suite/mail/events/calendarMail";
import { mailCommand } from "@/suite/mail/events/engine";
import { listChanges } from "@/suite/mail/spoke/feed";

export const datesText = `민서 님, 안녕하세요.

봄 전시 준비팀과 함께 전시장 동선을 확인하려고 합니다.

전시장 답사　2027년 3월 12일 오후 2시부터 3시까지
장소: 북촌 갤러리

작품 소개문은 2027년 3월 14일 오전 11시까지 보내 주세요.
답사 당일에는 1층 안내 데스크 앞에서 뵙겠습니다.

박도현 드림`;
export const inviteText = "민서 님, 봄 전시 답사에 초대합니다.\n\n북촌 갤러리 1층 안내 데스크 앞에서 만나 작품 배치와 조명을 함께 확인해요.\n참석 여부를 알려 주세요.\n\n박도현 드림";
export const cancelText = "민서 님, 갤러리 공사로 이번 전시장 답사가 취소되었습니다.\n\n새 일정이 정해지면 다시 초대장을 보내드리겠습니다.\n\n박도현 드림";

export async function addInvite(accountId: string, messageId: string, cancelled: boolean) {
  const method = cancelled ? "CANCEL" : "REQUEST";
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Studio//Exhibition//KO", "METHOD:" + method,
    "BEGIN:VEVENT", "UID:visit@example.org", "DTSTAMP:20261219T013000Z", cancelled ? "SEQUENCE:2" : "SEQUENCE:1",
    "SUMMARY:봄 전시 답사", "LOCATION:북촌 갤러리", "DTSTART;TZID=Asia/Seoul:20270312T140000",
    "DTEND;TZID=Asia/Seoul:20270312T150000", "ORGANIZER:mailto:dohyun@example.org",
    "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:minseo@example.org", cancelled ? "STATUS:CANCELLED" : "STATUS:CONFIRMED",
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
  const bytes = new TextEncoder().encode(ics);
  await upsertAttachment({ id: messageId + "-ics", accountId, messageId, filename: "봄 전시 답사.ics",
    mimeType: "text/calendar; method=" + method, size: bytes.length, gmailAttachmentId: "calendar:1",
    contentId: null, isInline: false, calendarData: encodeBytes(bytes) });
}

// Consume the mail feed as the hub would. Only its reply is simulated.
export async function linkInvite(scene: string) {
  await processIncoming();
  const cancelled = scene === "reader-invite-cancel";
  let cursor: number | undefined;
  do {
    const page = await listChanges(cursor);
    const invite = page.changes.find(row => row.kind === "mail.invite")?.fields;
    if (invite?.ics && invite.method === (cancelled ? "CANCEL" : "REQUEST")) {
      await mailCommand("invite_status_set", { message_id: invite.message_id, event_ref: "event:visit",
        status: cancelled ? "cancelled" : scene === "reader-invite-accepted" ? "ACCEPTED" : "invited" });
      return;
    }
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor !== undefined);
  throw Error("초대 메일의 변경 피드를 확인하세요.");
}

export const conversation = [
  "답사 날짜를 12일로 정해도 될까요? 안내 데스크 앞에서 만나면 좋겠습니다.",
  "네, 12일에 가능합니다. 오전보다 오후가 편합니다.",
  "도록에 들어갈 사진도 가져가겠습니다. 현장에서 같이 골라 보시죠.",
  "민서 님, 답사 시간은 12일 오후 2시로 확정했어요.\n현장에서 작품 배치와 도록 표지를 함께 확인하겠습니다.\n\n그럼 목요일에 뵙겠습니다.\n박도현 드림\n\n> 도록에 들어갈 사진도 가져가겠습니다.",
];
export const filesText = "민서 님, 안녕하세요.\n\n봄 전시 준비 자료 다섯 개를 보냅니다.\n작품 소개문과 전시 일정은 수정하신 뒤 금요일까지 회신 부탁드려요.\n\n표지에는 지난번 함께 고른 강변 풍경을 넣었습니다.\n\n감사합니다.\n박도현 드림";
export const htmlBody = `<body style="background:#fffaf1;color:#254959;font:14px/1.6 system-ui">
  <img src="cid:river@example.org" alt="강변의 봄" style="width:100%;height:144px;object-fit:cover">
  <div style="padding:16px 24px"><strong style="font:600 22px Georgia,serif">강변의 봄</strong>
  <p>민서 님, 봄 전시 준비 일정을 알려드립니다.</p>
  <table width="100%" style="border-collapse:collapse" cellpadding="6">
  <tr bgcolor="#dce9e3"><th align="left">날짜</th><th align="left">시간</th><th align="left">일정</th></tr>
  <tr><td>3월 12일</td><td>오후 2시</td><td>전시장 답사</td></tr>
  <tr><td>3월 14일</td><td>오전 11시</td><td>작품 소개문 마감</td></tr>
  <tr><td>3월 18일</td><td>오후 3시</td><td>도록 인쇄 시작</td></tr>
  </table><img src="https://example.org/map.png" alt="전시장 풍경" style="width:100%;height:auto">
  <blockquote>안내 데스크 앞에서 뵙겠습니다.</blockquote></div></body>`;

export async function addFiles(accountId: string, messageId: string, inline: boolean) {
  const names = inline ? ["강변의 봄.png"] : ["01 전시 일정.hwp", "02 작품 소개문.docx", "03 도록 시안.pdf", "04 강변의 봄.png", "05 인쇄 자료.zip"];
  for (const [i, filename] of names.entries()) {
    const ext = filename.split(".").pop();
    await upsertAttachment({ id: messageId + "-" + ext, messageId, accountId, filename,
      mimeType: ext === "png" ? "image/png" : ext === "pdf" ? "application/pdf" : "application/octet-stream",
      size: [46080, 86720, 1433500, 510000, 2300000][i]!, gmailAttachmentId: ext!,
      contentId: inline ? "river@example.org" : null, isInline: inline });
  }
}
