import { ComposeView } from "@/suite/mail/compose/ComposeView";
import { initialMessage, type Sender } from "@/suite/mail/compose/model";
import type { Letter } from "@/services/mailbox";

const senders: Sender[] = [
  { id: "home", email: "minseo@example.org", displayName: "이민서", signatures: [
    { id: "studio", account_id: "home", name: "스튜디오", is_default: 1, sort_order: 0,
      body_html: "<strong>이민서</strong><br>모래빛 스튜디오 · 전시 기획<br>minseo@example.org" },
    { id: "personal", account_id: "home", name: "개인", is_default: 0, sort_order: 1, body_html: "이민서 드림" },
  ] },
  { id: "work", email: "studio@example.com", displayName: "디자인 스튜디오", signatures: [] },
  { id: "web", email: "post@example.org", displayName: "이민서", signatures: [] },
];

const text = "3월 12일 오후 2시에 전시장에서 함께 동선을 확인하려고 합니다.\n참석 가능하신지 이번 주 금요일까지 알려주세요.";
const source: Letter = {
  id: "m1", account_id: "home", thread_id: "t1", from_address: "dohyun@example.org", from_name: "박도현",
  date: new Date(2026, 2, 5, 15, 18).getTime(), subject: "봄 전시 준비 일정",
  to_addresses: "이민서 <minseo@example.org>, 김지윤 <jiyun@example.org>", cc_addresses: "최유진 <yujin@example.com>",
  text, body_text: text, body_html: null, body_cached: 1, snippet: text, attachments: [],
  is_read: 1, is_starred: 0, bcc_addresses: null, reply_to: null, raw_size: null, internal_date: null,
  list_unsubscribe: null, list_unsubscribe_post: null, auth_results: null, message_id_header: null,
  references_header: null, in_reply_to_header: null, imap_uid: 1, imap_folder: "INBOX",
};

export function ComposePreview({ scene }: { scene: string }) {
  const empty = scene === "compose-new";
  const format = scene === "compose-format";
  const self = senders.map(s => s.email);
  const initial = empty ? initialMessage({ mode: "새 메일" }, self) :
    initialMessage({ mode: "전체 답장", body: "도현 님, 안녕하세요.\n\n목요일 답사에 참석하겠습니다. 1층 안내 데스크 앞에서 뵙겠습니다." }, self, source);
  if (format) {
    initial.html = "<p>도현 님, 안녕하세요.</p><p><br>목요일에 <strong>전시장 동선</strong>을 확인한 뒤 아래 두 가지를 정하면 어떨까요?</p>" +
      "<ul><li>입구 안내판 위치와 크기</li><li>작품 소개문 배치 순서</li></ul>";
    initial.attachments.push(new File([new Uint8Array(184320)], "전시장 평면도.pdf", { type: "application/pdf" }));
  }
  return <ComposeView senders={senders} initial={initial} format={format}/>;
}
