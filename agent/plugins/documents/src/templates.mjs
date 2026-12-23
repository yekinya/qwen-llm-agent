// Standard Korean office forms. A template only lays out the form; every value
// comes from the owner's request. Missing values stay blank for handwriting.
import {requireThat as check} from './workspace.mjs'

const L=(text,extra={})=>({text,label:true,...extra})
const blankDate='        년      월      일'
function koreanDate(value,today){
  if(value==='오늘'||value==='today')value=today
  if(value instanceof Date)return value.getFullYear()+'년 '+(value.getMonth()+1)+'월 '+value.getDate()+'일'
  return value||''
}
const has=v=>typeof v==='string'?v.trim().length>0:v!=null
const won=n=>Number.isFinite(n)?Math.round(n).toLocaleString('ko-KR'):''
const num=v=>{
  if(typeof v==='number')return v
  const s=String(v??'').replace(/[,원\s]/g,'')
  return /^-?\d+(\.\d+)?$/.test(s)?Number(s):NaN
}
function signature(company,title,name){
  const who=[title,name].filter(has).join('  ')
  return [company||'회사명', (who||'대표이사')+'  (인)']
}
function issued(v,today){return koreanDate(v.발급일??v.작성일??v.날짜,today)||koreanDate(today,today)}

export const templates=[
  {name:'재직증명서',aliases:['재직 증명서','재직증명'],
    fields:['성명','생년월일','주소','회사명','부서','직위','입사일','재직기간','담당업무','용도','발급번호','발급일','대표자','회사주소','사업자등록번호','연락처'],
    build(v,today){
      const period=v.재직기간||(has(v.입사일)?v.입사일+' ~ 현재':'')
      return {blocks:[
        ...(has(v.발급번호)?[{type:'paragraph',text:'발급번호: '+v.발급번호,size:10}]:[]),
        {type:'title',text:'재직증명서'},
        {type:'table',widths:[13,14,27,14,32],rowHeight:10,rows:[
          [L('인적사항',{rowspan:2}),L('성 명'),v.성명??'',L('생년월일'),v.생년월일??''],
          [L('주 소'),{text:v.주소??'',colspan:3}],
          [L('재직사항',{rowspan:has(v.담당업무)?4:3}),L('회 사 명'),v.회사명??'',L('부 서'),v.부서??''],
          [L('직 위'),v.직위??'',L('재직기간'),period],
          ...(has(v.담당업무)?[[L('담당업무'),{text:v.담당업무,colspan:3}]]:[]),
          [L('용 도'),{text:v.용도??'',colspan:3}]]},
        {type:'blank',lines:3},
        {type:'paragraph',text:'위 사람은 당사에 재직하고 있음을 증명합니다.',align:'center',size:14},
        {type:'blank',lines:3},
        {type:'paragraph',text:issued(v,today)||blankDate,align:'center',size:13},
        {type:'blank',lines:3},
        ...(has(v.회사주소)||has(v.사업자등록번호)||has(v.연락처)?[{type:'table',widths:[20,80],rowHeight:8,after:6,rows:[
          ...(has(v.회사주소)?[[L('회사 주소'),v.회사주소]]:[]),
          ...(has(v.사업자등록번호)?[[L('사업자등록번호'),v.사업자등록번호]]:[]),
          ...(has(v.연락처)?[[L('연 락 처'),v.연락처]]:[])]}]:[]),
        {type:'signature',lines:signature(v.회사명,'대표이사',v.대표자)}]}
    }},
  {name:'경력증명서',aliases:['경력 증명서','경력증명'],
    fields:['성명','생년월일','주소','회사명','부서','직위','근무기간','담당업무','퇴직사유','용도','발급일','대표자','회사주소','연락처'],
    build(v,today){
      return {blocks:[
        {type:'title',text:'경력증명서'},
        {type:'table',widths:[13,14,27,14,32],rowHeight:10,rows:[
          [L('인적사항',{rowspan:2}),L('성 명'),v.성명??'',L('생년월일'),v.생년월일??''],
          [L('주 소'),{text:v.주소??'',colspan:3}],
          [L('경력사항',{rowspan:3}),L('회 사 명'),v.회사명??'',L('부 서'),v.부서??''],
          [L('직 위'),v.직위??'',L('근무기간'),v.근무기간??''],
          [L('담당업무'),{text:v.담당업무??'',colspan:3}],
          [L('기 타',{colspan:2}),L('퇴직사유'),v.퇴직사유??'',L('용 도'),v.용도??'']]},
        {type:'blank',lines:3},
        {type:'paragraph',text:'위와 같이 경력을 증명합니다.',align:'center',size:14},
        {type:'blank',lines:3},
        {type:'paragraph',text:issued(v,today)||blankDate,align:'center',size:13},
        {type:'blank',lines:3},
        {type:'signature',lines:signature(v.회사명,'대표이사',v.대표자)}]}
    }},
  {name:'위임장',aliases:['위임 장'],
    fields:['위임인 성명','위임인 생년월일','위임인 주소','위임인 연락처','수임인 성명','수임인 생년월일','수임인 주소','수임인 연락처','위임인과의 관계','위임 내용','제출처','작성일'],
    build(v,today){
      const person=(role)=>[
        [L(role,{rowspan:3}),L('성 명'),v[role+' 성명']??'',L('생년월일'),v[role+' 생년월일']??''],
        [L('주 소'),{text:v[role+' 주소']??'',colspan:3}],
        [L('연 락 처'),v[role+' 연락처']??'',L(role==='수임인'?'관 계':'비 고'),role==='수임인'?v['위임인과의 관계']??'':'']]
      return {blocks:[
        {type:'title',text:'위임장'},
        {type:'table',widths:[13,14,27,14,32],rowHeight:10,rowHeights:[10,10,10,10,10,10,34],rows:[...person('위임인'),...person('수임인'),
          [L('위임 내용',{colspan:2}),{text:v['위임 내용']??'',colspan:3}]]},
        {type:'blank',lines:2},
        {type:'paragraph',text:'본인은 위 수임인에게 위 사항에 관한 권한을 위임합니다.',align:'center',size:13},
        {type:'blank',lines:2},
        {type:'paragraph',text:koreanDate(v.작성일,today)||blankDate,align:'center',size:13},
        {type:'blank',lines:2},
        {type:'paragraph',text:'위임인   '+(v['위임인 성명']||'            ')+'   (서명 또는 인)',align:'right',size:13},
        {type:'blank',lines:2},
        {type:'paragraph',text:(v.제출처||'')+'  귀하',align:'left',size:14,bold:true}]}
    }},
  {name:'사직서',aliases:['사직 서','퇴직원'],
    fields:['소속','직위','성명','입사일','퇴사예정일','사직사유','작성일','회사명','대표자'],
    build(v,today){
      return {blocks:[
        {type:'title',text:'사직서'},
        {type:'table',widths:[18,32,18,32],rowHeight:11,rows:[
          [L('소 속'),v.소속??'',L('직 위'),v.직위??''],
          [L('성 명'),v.성명??'',L('입 사 일'),v.입사일??''],
          [L('퇴사 예정일'),{text:v.퇴사예정일??'',colspan:3}],
          [L('사직 사유'),{text:v.사직사유??'',colspan:3}]]},
        {type:'blank',lines:2},
        {type:'paragraph',text:'본인은 위와 같은 사유로 사직하고자 하오니 허락하여 주시기 바랍니다.',align:'center',size:13},
        {type:'blank',lines:3},
        {type:'paragraph',text:koreanDate(v.작성일,today)||blankDate,align:'center',size:13},
        {type:'blank',lines:2},
        {type:'paragraph',text:'위 본인   '+(v.성명||'            ')+'   (서명 또는 인)',align:'right',size:13},
        {type:'blank',lines:3},
        {type:'paragraph',text:(v.회사명?v.회사명+' ':'')+'대표이사'+(v.대표자?' '+v.대표자:'')+'  귀하',align:'left',size:14,bold:true}]}
    }},
  {name:'휴가신청서',aliases:['휴가 신청서','연차신청서','휴가원'],
    fields:['소속','직위','성명','휴가종류','기간','일수','사유','비상연락처','업무대행자','작성일'],
    build(v,today){
      return {blocks:[
        {type:'table',position:'right',width:46,widths:[11,30,30,30],rowHeights:[7,18],after:4,rows:[
          [L('결\n재',{rowspan:2,size:10}),L('담 당'),L('팀 장'),L('대 표')],
          ['','','']]},
        {type:'title',text:'휴가신청서'},
        {type:'table',widths:[18,32,18,32],rowHeight:11,rows:[
          [L('소 속'),v.소속??'',L('직 위'),v.직위??''],
          [L('성 명'),v.성명??'',L('휴가 종류'),v.휴가종류??'□ 연차  □ 반차  □ 병가  □ 경조  □ 기타'],
          [L('기 간'),{text:v.기간??'          년    월    일  ~      년    월    일',colspan:2},v.일수?v.일수+'일간':'(     일간)'],
          [L('사 유'),{text:v.사유??'',colspan:3}],
          [L('비상 연락처'),v.비상연락처??'',L('업무 대행자'),v.업무대행자??'']]},
        {type:'blank',lines:2},
        {type:'paragraph',text:'위와 같이 휴가를 신청하오니 허락하여 주시기 바랍니다.',align:'center',size:13},
        {type:'blank',lines:2},
        {type:'paragraph',text:koreanDate(v.작성일,today)||blankDate,align:'center',size:13},
        {type:'blank',lines:1},
        {type:'paragraph',text:'신청인   '+(v.성명||'            ')+'   (서명 또는 인)',align:'right',size:13}]}
    }},
  {name:'견적서',aliases:['견적 서'],
    fields:['수신','견적일','유효기간','공급자 상호','공급자 대표','공급자 사업자등록번호','공급자 주소','공급자 연락처','품목','비고'],
    note:'품목은 [{"품명","규격","수량","단가"}] 배열이며 금액·공급가액·부가세·합계는 자동 계산합니다.',
    build(v,today){
      const items=Array.isArray(v.품목)?v.품목.slice(0,40):[]
      let total=0
      const rows=items.map((it,i)=>{
        const q=num(it.수량),u=num(it.단가),amount=Number.isFinite(q)&&Number.isFinite(u)?q*u:num(it.금액)
        if(Number.isFinite(amount))total+=amount
        return [{text:String(i+1),align:'center'},it.품명??'',{text:it.규격??'',align:'center'},
          {text:Number.isFinite(q)?won(q):'',align:'right'},{text:Number.isFinite(u)?won(u):'',align:'right'},
          {text:Number.isFinite(amount)?won(amount):'',align:'right'}]
      })
      while(rows.length<Math.max(5,items.length))rows.push(['','','','','',''])
      const vat=Math.round(total*0.1)
      return {blocks:[
        {type:'title',text:'견적서'},
        {type:'table',widths:[47,13,40],rowHeight:9,rows:[
          [{text:(v.수신||'            ')+'  귀하',bold:true,size:13},L('상 호'),v['공급자 상호']??''],
          [{text:'견적일: '+(koreanDate(v.견적일,today)||koreanDate(today,today))},L('대 표 자'),v['공급자 대표']?v['공급자 대표']+'  (인)':''],
          [{text:'유효기간: '+(v.유효기간??'견적일로부터 30일')},L('사업자번호'),v['공급자 사업자등록번호']??''],
          [{text:'아래와 같이 견적합니다.'},L('주 소'),v['공급자 주소']??''],
          [{text:''},L('연 락 처'),v['공급자 연락처']??'']]},
        {type:'blank',lines:1},
        {type:'table',widths:[24,76],rowHeight:11,rows:[[L('합계 금액\n(부가세 포함)'),{text:total?'일금 '+won(total+vat)+'원정 (₩'+won(total+vat)+')':'',bold:true,size:13,align:'center'}]]},
        {type:'table',widths:[7,35,14,10,16,18],rowHeight:8,header:true,rows:[
          ['번호','품명','규격','수량','단가','금액'],...rows,
          [L('공급가액',{colspan:5}),{text:won(total),align:'right'}],
          [L('부가세 (10%)',{colspan:5}),{text:won(vat),align:'right'}],
          [L('합 계',{colspan:5}),{text:won(total+vat),align:'right',bold:true}]]},
        ...(has(v.비고)?[{type:'paragraph',text:'비고: '+v.비고,size:10}]:[])]}
    }},
  {name:'회의록',aliases:['회의 록','회의 결과'],
    fields:['회의명','일시','장소','작성자','참석자','안건','논의 내용','결정 사항','향후 일정'],
    build(v){
      const lines=x=>Array.isArray(x)?x.map(s=>'• '+s).join('\n'):x??''
      return {blocks:[
        {type:'title',text:'회의록'},
        {type:'table',widths:[16,34,16,34],rowHeight:9,rows:[
          [L('회 의 명'),{text:v.회의명??'',colspan:3}],
          [L('일 시'),v.일시??'',L('장 소'),v.장소??''],
          [L('참 석 자'),{text:lines(v.참석자),colspan:1},L('작 성 자'),v.작성자??''],
          [L('안 건'),{text:lines(v.안건),colspan:3}],
          [L('논의 내용'),{text:lines(v['논의 내용']),colspan:3}],
          [L('결정 사항'),{text:lines(v['결정 사항']),colspan:3}],
          [L('향후 일정'),{text:lines(v['향후 일정']),colspan:3}]]}]}
    }},
]

export function findTemplate(name){
  const key=String(name??'').replace(/\s+/g,'')
  return templates.find(t=>t.name===key||t.aliases.some(a=>a.replace(/\s+/g,'')===key))
}
export function describeTemplates(){
  return templates.map(t=>t.name+' · 항목: '+t.fields.join(', ')+(t.note?' · '+t.note:'')).join('\n')
}
export function templateSpec(name,values={},today=new Date()){
  const t=findTemplate(name)
  check(t,'서식 이름을 확인하세요. 사용 가능: '+templates.map(t=>t.name).join(', '))
  check(values&&typeof values==='object'&&!Array.isArray(values),'서식 값은 {"항목":"값"} 객체입니다.')
  const unknown=Object.keys(values).filter(k=>!t.fields.includes(k))
  check(!unknown.length,t.name+'에 없는 항목입니다: '+unknown.join(', ')+' · 사용 가능: '+t.fields.join(', '))
  return t.build(values,today)
}
