import { conversation, filesText, htmlBody, addFiles, datesText, inviteText, cancelText, addInvite, linkInvite } from "./reader";
import { insertImapAccount, getAllAccounts } from "@/services/db/accounts";
import { upsertLabel } from "@/services/db/labels";
import { upsertThread, setThreadLabels } from "@/services/db/threads";
import { upsertMessage } from "@/services/db/messages";
import { upsertAttachment } from "@/services/db/attachments";
import { setThreadCategory } from "@/services/db/threadCategories";
import { addVipSender } from "@/services/db/notificationVips";
import { setSetting } from "@/services/db/settings";
import { getDb, withTransaction } from "@/services/db/connection";
import { useAccountStore } from "@/stores/accountStore";
import { colorKey } from "@/suite/mail/mailData";
import { mapFolderToLabel } from "@/services/imap/folderMapper";

const accounts = [
  { id: "home", email: "minseo@example.org", displayName: "이민서",
    folders: ["INBOX", "Drafts", "Sent", "Junk", "Trash", "Archive", "&rBzHeA-", "&rBzHeA-/전시"] },
  { id: "work", email: "studio@example.com", displayName: "디자인 스튜디오",
    folders: ["INBOX", "Sent", "프로젝트", "프로젝트.도록", "회의록"] },
  { id: "web", email: "post@example.org", displayName: "Gmail",
    folders: ["INBOX", "[Gmail]/Sent Mail", "[Gmail]/All Mail", "[Gmail]/Important", "[Gmail]/Starred", "[Gmail]/Spam", "[Gmail]/Trash"] },
];

function mapping(path: string) {
  return mapFolderToLabel({ path, raw_path: path, name: path.split(/[/.]/).pop()!, delimiter: "/",
    special_use: null, exists: 0, unseen: 0 });
}
export const folder = { id: mapping("&rBzHeA-/전시").labelId, name: "전시", accountId: "home" };

const stories = [
  ["김지윤", "금요일 저녁 모임", "예약 시간을 7시로 변경했어요. 지난번에 이야기한 대로 역 앞에서 만나 같이 걸어갈까요?", "jiyun"],
  ["박도현", "봄 전시 준비 일정", "봄 전시 준비 일정이 확정되어 공유드립니다. 인쇄 전에 전시장에서 함께 동선을 확인하려고 합니다.", "dohyun"],
  ["시립도서관", "예약 도서 도착 안내", "예약하신 『빛의 기록』이 도착했습니다. 이번 주 토요일까지 2층 자료실에서 찾아가세요.", "library"],
  ["최유진", "사진 골라봤어요", "어제 이야기한 사진 중 세 장을 골랐어요. 첫 장은 흑백으로 인화하면 어떨까요?", "yujin"],
  ["정하늘", "주말 산책 코스", "강변을 따라 걷는 길이 좋을 것 같아요. 다리 아래쪽으로 내려가면 작은 커피 가게도 있어요.", "haneul"],
  ["한서준", "원고 검토 부탁드립니다", "두 번째 문단과 마지막 단락에 설명을 더했습니다. 변경한 곳은 파란색으로 표시해 두었어요.", "seojun"],
  ["동네 책방", "이달의 독서 모임", "이번 주에는 여행 에세이를 함께 읽어요. 기억에 남는 풍경이 있다면 한 장씩 가져와 주세요.", "books"],
  ["윤정원", "지난 회의 메모", "지난 회의에서 정한 판형과 종이 견본을 정리했습니다. 다음 주에 인쇄소에 전달할 예정입니다.", "jungwon"],
  ["이수현", "작업실 열쇠", "오늘은 조금 일찍 나갈게요. 현관 옆 서랍에 여분 열쇠를 넣어 두었습니다.", "suhyeon"],
  ["강현우", "여름 호 표지 시안", "두 번째 사진을 표지에 넣어 봤어요. 뒷표지까지 이어지는 구도를 확인해 주세요.", "hyeonu"],
  ["오후 문구점", "주문한 상품을 발송했습니다", "노트와 연필을 한 상자에 담아 보냈습니다. 배송 상황은 주문 내역에서 확인하실 수 있습니다.", "store"],
  ["문화센터", "강의실 변경 안내", "수요일 수채화 수업은 본관 3층에서 진행됩니다. 준비물은 지난 시간과 같습니다.", "center"],
  ["작은 극장", "정기 회원 예매 혜택", "올해의 마지막 기획전 상영작을 미리 만나 보세요. 동반 1인까지 할인 혜택을 드립니다.", "cinema"],
] as const;
const body = `민서 님, 안녕하세요.

봄 전시 준비 일정이 확정되어 공유드립니다.
이번에는 인쇄 전에 전시장에서 함께 동선을 확인하려고 합니다.

3월 12일 오후 2시　전시장 답사
3월 14일 오전 11시　작품 소개문 마감
3월 18일 오후 3시　도록 인쇄 시작

답사 당일에는 1층 안내 데스크 앞에서 뵙겠습니다.
참석 가능하신지 이번 주 금요일까지 알려주세요.

감사합니다.
박도현 드림`;

async function store(i: number, arrival = false, scene = "") {
  const a = accounts[arrival || i === 1 ? 0 : i % 3]!;
  const path = a.folders[arrival || i < 20 || i % 10 < 6 ? 0 : 1 + Math.floor(i / 3) % (a.folders.length - 1)]!;
  const label = mapping(path).labelId;
  const threadId = "t" + i;
  const category = i < 10 || arrival ? null : [null, "Primary", "Shopping", "Updates", "Promotions", null, "Primary"][i % 7];
  const story = category === "Shopping" ? 10 : category === "Updates" ? 11 : category === "Promotions" ? 12 : i % 10;
  const [name, title, excerpt, local] = stories[story]!;
  const sample = i === 1 && (scene.startsWith("reader-") || scene === "quicklook");
  const invite = sample && scene.startsWith("reader-invite");
  const cancelled = scene === "reader-invite-cancel";
  const subject = invite ? (cancelled ? "취소: " : "초대: ") + "봄 전시 답사" :
    (arrival ? "새 소식 " + (i - 269) + " · " : label === folder.id ? "전시 준비 · " : "") + title;
  const date = new Date();
  if (!arrival) {
    if (i >= 220) date.setFullYear(date.getFullYear() - 1);
    date.setDate(date.getDate() - (i < 5 ? 0 : i < 9 ? 1 : 2 + Math.floor((i - 9) / 7)));
    date.setHours(i < 5 ? 16 - i : 18 - i % 7, [42, 18, 3, 50, 25, 16, 10][i % 7]!, 0, 0);
    if (+date >= Date.now()) date.setTime(Date.now() - (i + 1) * 60000);
  }
  const thread = scene === "reader-thread";
  const html = sample && scene === "reader-html";
  const files = sample && (scene === "reader-attachments" || scene === "quicklook");
  const sampleText = invite ? (cancelled ? cancelText : inviteText) :
    sample && scene === "reader-dates" ? datesText : files ? filesText : undefined;
  const count = thread && i === 1 ? 4 : thread && [3, 12, 21].includes(i) ? 1 : !arrival && i % 9 === 3 ? 2 : 1;
  const sent = label === "SENT";
  const isRead = sent || (!arrival && ![0, 2, 3, 6].includes(i % 8));
  const isStarred = label === "STARRED" || i % 5 === 3;
  const hasAttachments = sample ? files || invite : i % 4 === 1 || i % 11 === 3;
  await upsertThread({ id: threadId, accountId: a.id, subject, snippet: sampleText?.slice(0,80) ?? excerpt,
    lastMessageAt: +date, messageCount: count, isRead, isStarred, hasAttachments, isImportant: label === "IMPORTANT" });
  await setThreadLabels(a.id, threadId, [label, ...(isStarred ? ["STARRED"] : []), ...(!isRead ? ["UNREAD"] : [])]);
  if (category) await setThreadCategory(a.id, threadId, category);
  if (isStarred) await setSetting(colorKey(a.id, threadId), String(i % 7));
  for (let j = 0; j < count; j++) {
    const earlier = j < count - 1;
    const time = +date - (count - 1 - j) * 3600000;
    const id = threadId + "-" + j;
    const outgoing = sample && thread ? j === 1 || j === 2 : sent || earlier;
    const text = sampleText ?? (sample && thread ? conversation[j]! : earlier ? "지난번에 말씀드린 내용을 확인해 주시겠어요?" : i === 1 ? body : excerpt);
    await upsertMessage({ id, threadId, accountId: a.id,
      fromAddress: outgoing ? a.email : local + "@example.org", fromName: outgoing ? a.displayName : name,
      toAddresses: outgoing ? name + " <" + local + "@example.org>" : sample ? "이민서 <" + a.email + ">" : i % 7 === 6 ? "team@example.com" : a.email,
      ccAddresses: sample && !outgoing ? "최유진 <yujin@example.org>" : null, bccAddresses: null, replyTo: null,
      messageIdHeader: "<" + id + "@example.org>", authResults: "spf=pass; dkim=pass; dmarc=pass", subject: earlier ? "Re: " + subject : subject,
      snippet: text.slice(0, 100), date: time, isRead: earlier || isRead, isStarred,
      bodyText: text, bodyHtml: html ? htmlBody : i % 3 ? null : "<p>" + text + "</p>", rawSize: 800 + i * 53,
      imapUid: i * 2 + j + 1, imapFolder: sample && outgoing ? "Sent" : path, internalDate: time });
    if (invite) await addInvite(a.id, id, cancelled);
    else if (html || files) await addFiles(a.id, id, html);
    else if (hasAttachments && !earlier) {
      const ext = ["pdf", "docx", "png", "hwp"][Math.floor(i / 4) % 4]!;
      await upsertAttachment({ id: id + "-file", messageId: id, accountId: a.id,
        filename: title + "." + ext, mimeType: ext === "pdf" ? "application/pdf" : "application/octet-stream",
        size: 12288 + i * 300, gmailAttachmentId: ext, contentId: null, isInline: false });
    }
  }
}

export async function seed(scene = "") {
  for (const a of accounts) {
    await insertImapAccount({ ...a, avatarUrl: null, imapHost: "imap.example.org", imapPort: 993,
      imapSecurity: "tls", smtpHost: "smtp.example.org", smtpPort: 465, smtpSecurity: "tls", authMethod: "password", password: "" });
    for (const path of a.folders) {
      const label = mapping(path);
      await upsertLabel({ id: label.labelId, accountId: a.id, name: label.labelName,
        type: label.type, imapFolderPath: path, imapSpecialUse: label.labelId === "SPAM" ? "\\Junk" : null });
    }
    await addVipSender(a.id, "jiyun@example.org", "김지윤");
  }
  // 270 threads, 30 with a second message. Keep transaction sizes below 200.
  for (let start = 0; start < 270; start += 90) {
    await withTransaction(async () => {
      for (let i = start; i < start + 90; i++) await store(i, false, scene);
    });
  }
  if (scene.startsWith("reader-invite")) await linkInvite(scene);
  const [totals] = await (await getDb()).select<{ accounts: number; folders: number; messages: number }[]>(`
    SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM labels) AS folders,
      (SELECT count(*) FROM messages) AS messages`);
  if (totals?.accounts !== 3 || totals.folders !== 20 || totals.messages !== 300) {
    throw new Error("미리보기 계정, 폴더 또는 메시지 수를 확인하세요.");
  }
  useAccountStore.getState().setAccounts((await getAllAccounts()).map(a => ({
    id:a.id, email:a.email, displayName:a.display_name, avatarUrl:null, isActive:true, provider:a.provider,
  })));
}

export async function arrive(index: number) {
  await withTransaction(() => store(270 + index, true));
  window.dispatchEvent(new CustomEvent("mail-stored", {detail:{accountId:"home",labelIds:["INBOX"],count:1}}));
}
