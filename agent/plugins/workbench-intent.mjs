// Owner messages only. Connections require owner input. Judgment and editing stay with the main thread.
const providers=new Map([
  ['구글메일','gmail'],['지메일','gmail'],['gmail','gmail'],['googlemail','gmail'],
  ['네이버메일','naver'],['naver메일','naver'],['카카오메일','kakao'],['kakao메일','kakao'],
  ['다음메일','daum'],['한메일','hanmail'],['아이클라우드메일','icloud'],['아웃룩','outlook'],
  ['아웃룩메일','outlook'],['회사메일','imap'],['메일','all'],['이메일','all']
])
export function workbenchIntent(text){
  if(typeof text!=='string'||text.length>250)return
  const paragraphs=text.trim().normalize('NFC').toLowerCase().replace(/\s+/g,'')
  if(/^(?:(?:내|제)?(?:pc|피씨|맥|맥북|컴퓨터|데스크[탑톱])의?)?(?:디스크|저장공간)분석좀?해(?:줘|주세요)[.,]?(?:(?:쓸데없는|불필요한)파일이얼마나있는지,?)?(?:용량을많이차지하는(?:파일|것)도?찾아(?:줘|주세요)[.,]?)?html로(?:예쁘게)?(?:표현해봐|표현해줘|보여줘|출력해줘)[.!]?$/.test(paragraphs))
    return {op:'workbench',tool:'disk',action:'scan'}
  if(/[\r\n]/.test(text))return
  const phrase=text.trim().normalize('NFC').toLowerCase().replace(/[ \t]/g,'')
    .replace(/^(?:지금|이제)?(?:내|제)?/,'').replace(/[.!]$/,'')
  const mail=(action,provider)=>({op:'workbench',tool:'mail',action,...(provider?{provider}:{})})
  const disk=action=>({op:'workbench',tool:'disk',action})
  const match=phrase.match(/^(.+?)(?:계정)?(?:을|를)?(?:좀)?(?:연결|연동|추가)(?:(?:을|를)?(?:좀)?해(?:줘|주세요|줄래|주라))?$/)
  if(match&&providers.has(match[1]))return mail('connect',providers.get(match[1]))
  if(/^(?:이?메일(?:함)?|지메일|구글메일|받은편지함|qwenmail)(?:앱|창)?[을를]?(?:좀)?(?:보여|열어|띄워)(?:줘|주세요|줄래)$/.test(phrase))return mail('open')
  const window=phrase.match(/^(연락처|주소록|캘린더|달력)(?:앱|창)?[을를]?(?:좀)?(?:보여|열어|띄워)(?:줘|주세요|줄래)$/)
  if(window)return mail(['연락처','주소록'].includes(window[1])?'contacts':'calendar')
  if(/^(?:(?:pc|피씨|맥|맥북|컴퓨터|데스크[탑톱])(?:의)?)?(?:디스크|저장공간|디스크용량)(?:을|를)?(?:좀)?(?:분석|검사|확인)(?:을|를)?(?:좀)?해(?:줘|주세요|줄래)(?:[.,]?(?:html로)?(?:예쁘게)?(?:보여|표현해|출력해)줘)?$/.test(phrase))return disk('scan')
  if(/^(?:불필요한|쓸데없는)?캐시(?:파일)?[을를]?(?:좀)?(?:정리|제거|검토|삭제)해(?:줘|주세요|줄래)$/.test(phrase))return disk('review')
  if(/^(?:유니티|unity)(?:게임)?(?:캐시|리소스|에셋)[을를]?(?:좀)?백업해(?:줘|주세요|줄래)$/.test(phrase))return disk('backup')
}
