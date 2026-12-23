import { createContact, createGroup, setGroupMember, type ContactInput } from "@/suite/contacts/store";
import { getDb } from "@/services/db/connection";

const family = [..."강김권남노류문박서신안윤이장정최한"];
const given = ["민서","정우","유진","시우","민준","현우","예린","주원","세영","지윤","민지","유나","하늘","선우","가람","주연","도현","수빈"];
const last = "Adams Brown Chen Davis Evans Foster Green Hall Irving Jones King Lee Moore Nelson Owens Park Quinn Reed Smith Taylor Underwood Vega Wilson Xu Young Zhang".split(" ");
const first = "Maya Alex Robin Olivia Sam Jamie Noah Emma".split(" ");
const companies = ["모래빛 스튜디오","한길 출판사","어울 건축","세모 사진관","나무 도서관","북촌 갤러리","해솔 디자인","라온 문화재단"];
const titles = ["아트 디렉터","편집장","건축가","사진작가","사서","큐레이터","디자이너","기획자"];

// Original local illustrations. No network, font or canvas dependency.
function portrait(i: number) {
  const [bg, shirt, hair] = [
    ["#ffe0bf","#32505b","#3f302d"],["#bcdedc","#f2a653","#573525"],["#cad2ec","#506593","#312f41"],
  ][i % 3]!;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
    <rect width="128" height="128" fill="${bg}"/>
    <path fill="${hair}" d="M27 84Q15 13 62 13T99 89Q62 103 27 84Z"/>
    <path fill="${shirt}" d="M10 133Q14 93 64 93T118 133"/>
    <path fill="#ea9776" d="M52 80H76V98Q64 110 52 98Z"/>
    <path fill="#ffc099" d="M34 53Q54 47 63 28Q70 45 94 52Q94 90 64 91T34 53"/>
    <g stroke="${hair}" stroke-width="3" stroke-linecap="round" fill="none">
      <path d="M51 58v3M77 58v3M58 74q6 5 12 0"/>
      ${i % 2 ? "" : '<circle cx="51" cy="59" r="10"/><circle cx="77" cy="59" r="10"/><path d="M61 58h6"/>'}
    </g><path d="M53 113v15m22-15v15" stroke="#ffffff" stroke-width="3"/></svg>`;
  return new TextEncoder().encode(svg);
}

export const importSample = `Name,E-mail 1 - Value,Phone 1 - Value,Organization 1 - Name
강민서,minseo.kang@example.org,010-0000-7112,모래빛 스튜디오
오도윤,doyun@example.org,010-0000-7113,꽃담 공방
박연우,yeonwoo@example.com,010-0000-7114,라온 문화재단
Maya Adams,maya.adams@example.org,010-0000-7115,한길 출판사
고나연,nayeon@example.org,010-0000-7116,해솔 디자인
정준호,junho@example.org,010-0000-7117,북촌 갤러리`;

export async function seedContacts() {
  const groups = await Promise.all(["가족","친구","봄 전시 준비팀"].map(name => createGroup(name)));
  const db = await getDb();
  const at = Date.UTC(2026,11,7,5) / 1000;
  for (let i = 0; i < 200; i++) {
    const remote = i >= 105 && i < 150;
    const email = i === 0 ? "minseo.kang@example.org" : i === 140 ? "maya.adams@example.org" : "person" + i + "@example.org";
    const job = i % companies.length;
    const data: ContactInput = {
      family_name: i < 140 ? family[i % family.length] : last[(i-140) % last.length],
      given_name: i < 140 ? given[(Math.floor(i / family.length) + 3 * (i % family.length)) % given.length] : first[Math.floor((i-140) / last.length)],
      organization: companies[job], job_title: titles[job],
      source_kind: i >= 150 ? "harvested" : remote ? "carddav" : "local",
      sources: remote ? [{ account_id: "스튜디오 CardDAV", remote_href: "/people/" + i + ".vcf" }] : [],
      is_vip: i % 13 === 0,
      fields: [
        {kind:"tel", label:"cell", value:"010-0000-" + (1000+i)},
        {kind:"email", label:"work", value:email},
      ],
    };
    if (i % 7 === 0) {
      data.photo = portrait(i);
      data.photo_mime = "image/svg+xml";
    }
    if (i % 5 === 0) {
      data.fields!.push({kind:"adr",label:"work",value:"서울시 종로구 모래빛길 24, 3층"},
        {kind:"url",label:"homepage",value:"https://example.org/studio"},
        {kind:"related",label:"assistant",value:"윤정원"});
      data.birthday = "1992-04-16";
      data.note = "봄 전시 도록 제작 담당. 오후에 통화 가능.";
    }
    const c = await createContact(data);
    if (i % 23 === 1) await setGroupMember(groups[0]!.id, c.id, true);
    if (i % 6 === 2) await setGroupMember(groups[1]!.id, c.id, true);
    if (i % 11 === 0) await setGroupMember(groups[2]!.id, c.id, true);
    await db.execute(`INSERT INTO ab_contact_mail_stats
      (email_norm,contact_id,name_seen,first_at,last_at,sent_count,received_count,is_automated) VALUES (?,?,?,?,?,?,?,?)`,
      [email,c.id,c.display_name,at-86400*300,at-i*86400,11+i%8,17+i%20,0]);
  }
}
