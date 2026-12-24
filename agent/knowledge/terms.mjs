// Keep identifiers, including short Korean nouns, searchable alongside natural language.
const stop = new Set('the a i to is and in of for on this please with how do it 해 줘 해줘 해주세요 다시 작업 처리 방법 이번 지금 좀 어떻게 만들어 알려줘 진행 정말 주세요 때 사용 경우 확인 예시'.split(' '))
const groups = [
  ['추적성','추적불가능','추적','traceability'],['레이어','계층','layer','layers'],
  ['응집도','쪼개기','분할','cohesion'],['안티패턴','antipattern'],
  ['서체','폰트','타이포그래피','typography'],['색감','색상','배색','팔레트','palette'],
  ['차트','그래프','통계','chart','charts'],['여백','간격','spacing'],
  ['python','파이썬','pytest','py'], ['typescript','타입스크립트','tsx','ts'],
  ['java','자바','jdk'], ['cplusplus','cpp','clangplusplus','gplusplus'],
  ['javascript','자바스크립트','js'], ['상속','inheritance','extends','override','재정의','부모클래스','하위클래스'],
  ['macos','맥','맥북','mac','darwin'], ['linux','리눅스','우분투','ubuntu'],
  ['패키지','설치','install','깔다','깔아','재설치'], ['빌드','build','컴파일','compile'],
  ['오류','실패','멈춰','멈춤','에러','error','failed','중단'],
  ['절전','잠자기','자버려','깨워','sleep','caffeinate'], ['스킬','skill','확장기능'],
  ['비밀번호','암호','패스워드','password'],['분실','잃어','잊어','forgot'],
  ['텍스처','텍스쳐','texture','textures'],['초원','풀잎','식생','grass','잔디'],
  ['조명','라이팅','lighting'],['커밋','commit'],['되돌리기','rollback','revert']
]
const synonyms = new Map(groups.flatMap(g=>g.map(s=>[s,g[0]])))
export function terms(s){
  const out=new Set()
  const text=s.normalize('NFKC').toLowerCase().replaceAll('++','plusplus').replaceAll('c#','csharp')
    .replace(/확장\s*기능/g,'확장기능').replace(/(부모|하위)\s*클래스/g,'$1클래스')
  for(const raw of text.match(/[a-z0-9]+|[가-힣]+|[\p{L}]+/gu)??[]){
    if(stop.has(raw)||raw.length>80)continue
    const word=raw.replace(/^(.{2,}?)(?:으로부터|에서는|에서도|으로|에서|하고|처럼|까지|만큼|에는|에도|이나|하는|하게|하다|할때|이랑|를|을|와|과|에|의|이|가|은|는|로|도|만)$/u,'$1')
    if(stop.has(word)||word.length<2&&!synonyms.has(word))continue
    out.add(synonyms.get(word)??word)
    if(/^[가-힣]{3,}$/.test(word)){
      for(let i=0;i<word.length-1;i++){
        const pair=word.slice(i,i+2)
        if(!stop.has(pair))out.add(synonyms.get(pair)??pair)
      }
    }
  }
  return [...out]
}
