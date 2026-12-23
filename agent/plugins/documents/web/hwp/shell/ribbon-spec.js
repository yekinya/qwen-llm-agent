// The ribbon of the Hangul window, laid out like the current Hangul word processor:
// menu tabs on top, each tab a row of groups, big buttons for the main command of a
// group and small ones stacked in threes. Every button runs a studio command (`cmd`),
// or a window action of this app (`host`). The 표 and 그림 tabs appear only while
// the cursor is in a table or a picture is selected.

// icon names are lucide-static's; scripts/icons.mjs copies just these
export const ICONS={
  paste:'clipboard-paste',cut:'scissors',copy:'copy',formatCopy:'paintbrush',undo:'undo-2',redo:'redo-2',
  find:'search',replace:'replace',goto:'locate-fixed',selectAll:'text-select',history:'history',
  ctrlMark:'square-pilcrow',paraMark:'pilcrow',grid:'grid-3x3',transparent:'square-dashed',zoomIn:'zoom-in',zoomOut:'zoom-out',
  fitPage:'scan',fitWidth:'move-horizontal',zoom:'percent',formatBar:'panel-top-open',
  table:'table',image:'image',shape:'shapes',textbox:'square-dashed-text',equation:'sigma',symbols:'omega',link:'link',
  bookmark:'bookmark',field:'text-cursor-input',footnote:'square-asterisk',endnote:'asterisk',caption:'captions',
  charShape:'type',bold:'bold',italic:'italic',underline:'underline',strike:'strikethrough',sup:'superscript',sub:'subscript',
  bigger:'a-arrow-up',smaller:'a-arrow-down',paraShape:'pilcrow-right',alignLeft:'text-align-start',alignCenter:'text-align-center',
  alignRight:'text-align-end',alignJustify:'text-align-justify',distribute:'align-horizontal-space-around',spacingUp:'arrow-up-wide-narrow',
  spacingDown:'arrow-down-wide-narrow',numbering:'list-ordered',bullet:'list',levelUp:'indent-increase',levelDown:'indent-decrease',
  style:'swatch-book',outline:'list-tree',
  pageSetup:'file-cog',section:'layout-panel-top',pageBorder:'frame',pageBreak:'separator-horizontal',columnBreak:'separator-vertical',
  col1:'rectangle-vertical',col2:'columns-2',col3:'columns-3',colSettings:'settings-2',header:'panel-top',footer:'panel-bottom',
  pageNum:'hash',newNum:'list-restart',hide:'eye-off',
  rowAbove:'between-horizontal-start',rowBelow:'between-horizontal-end',colLeft:'between-vertical-start',colRight:'between-vertical-end',
  rowDelete:'rows-2',colDelete:'columns-2',merge:'table-cells-merge',split:'table-cells-split',sameHeight:'unfold-vertical',
  sameWidth:'unfold-horizontal',cellProps:'sliders-horizontal',borders:'paint-bucket',formula:'calculator',deleteTable:'trash-2',
  objProps:'settings',front:'bring-to-front',back:'send-to-back',forward:'arrow-up-from-line',backward:'arrow-down-to-line',
  rotateL:'rotate-ccw',rotateR:'rotate-cw',flipH:'flip-horizontal-2',flipV:'flip-vertical-2',group:'group',ungroup:'ungroup',
  deletePicture:'trash-2',
  save:'save',pdf:'file-down',versions:'folder-clock',focus:'notebook-pen',ai:'sparkles',mark:'pen-line',options:'settings',
  more:'chevron-down',
}

const b=(label,icon,cmd,extra={})=>({label,icon,cmd,...extra})
const host=(label,icon,action,extra={})=>({label,icon,host:action,...extra})

export const TABS=[
  {id:'file',label:'파일',groups:[
    {label:'저장',items:[host('저장하기','save','save',{size:'large',key:'⌘S'}),host('PDF로 저장','pdf','pdf',{size:'large'})]},
    {label:'기록',items:[host('버전 기록','versions','versions',{size:'large'})]},
    {label:'문서',items:[b('편집 용지','pageSetup','file:page-setup',{size:'large'})]},
  ]},
  {id:'edit',label:'편집',groups:[
    {label:'클립보드',items:[b('붙이기','paste','edit:paste',{size:'large'}),b('오려 두기','cut','edit:cut'),b('복사하기','copy','edit:copy'),b('모양 복사','formatCopy','edit:format-copy')]},
    {label:'실행',items:[b('되돌리기','undo','edit:undo',{size:'large'}),b('다시 실행','redo','edit:redo',{size:'large'})]},
    {label:'찾기',items:[b('찾기','find','edit:find',{size:'large'}),b('찾아 바꾸기','replace','edit:find-replace'),b('찾아가기','goto','edit:goto'),b('모두 선택','selectAll','edit:select-all')]},
    {label:'이력',items:[b('문서 이력','history','edit:document-history',{size:'large'})]},
  ]},
  {id:'view',label:'보기',groups:[
    {label:'표시',items:[b('조판 부호','ctrlMark','view:ctrl-mark'),b('문단 부호','paraMark','view:para-mark'),b('격자','grid','view:toggle-grid'),b('투명 선','transparent','view:border-transparent')]},
    {label:'화면 확대',items:[b('확대','zoomIn','view:zoom-in',{size:'large'}),b('축소','zoomOut','view:zoom-out',{size:'large'}),b('쪽 맞춤','fitPage','view:zoom-fit-page'),b('폭 맞춤','fitWidth','view:zoom-fit-width'),b('배율','zoom','view:zoom-dialog')]},
    {label:'도구 상자',items:[b('서식 도구 상자','formatBar','view:toolbox-format',{size:'large'})]},
  ]},
  {id:'insert',label:'입력',groups:[
    {label:'표',items:[b('표','table','table:create',{size:'large',menu:true})]},
    {label:'개체',items:[b('그림','image','insert:image',{size:'large'}),b('도형','shape','insert:shape',{size:'large',menu:true}),b('글상자','textbox','insert:textbox'),b('수식','equation','insert:equation')]},
    {label:'기호',items:[b('문자표','symbols','insert:symbols',{size:'large'}),b('하이퍼링크','link','insert:hyperlink'),b('책갈피','bookmark','insert:bookmark'),b('누름틀','field','insert:field')]},
    {label:'주석',items:[b('각주','footnote','insert:footnote'),b('미주','endnote','insert:endnote'),b('캡션','caption','insert:caption-toggle')]},
  ]},
  {id:'format',label:'서식',groups:[
    {label:'글자',items:[b('글자 모양','charShape','format:char-shape',{size:'large'}),b('진하게','bold','format:bold',{compact:true}),b('기울임','italic','format:italic',{compact:true}),
      b('밑줄','underline','format:underline',{compact:true}),b('취소선','strike','format:strikethrough',{compact:true}),b('위 첨자','sup','format:superscript',{compact:true}),
      b('아래 첨자','sub','format:subscript',{compact:true}),b('글자 크게','bigger','format:font-size-increase',{compact:true}),b('글자 작게','smaller','format:font-size-decrease',{compact:true})]},
    {label:'문단',items:[b('문단 모양','paraShape','format:para-shape',{size:'large'}),b('왼쪽 정렬','alignLeft','format:align-left',{compact:true}),b('가운데 정렬','alignCenter','format:align-center',{compact:true}),
      b('오른쪽 정렬','alignRight','format:align-right',{compact:true}),b('양쪽 정렬','alignJustify','format:align-justify',{compact:true}),b('배분 정렬','distribute','format:align-distribute',{compact:true}),
      b('줄 간격 넓게','spacingUp','format:line-spacing-increase',{compact:true}),b('줄 간격 좁게','spacingDown','format:line-spacing-decrease',{compact:true})]},
    {label:'번호',items:[b('문단 번호','numbering','format:toggle-numbering'),b('글머리표','bullet','format:toggle-bullet'),b('한 수준 증가','levelUp','format:level-increase'),b('한 수준 감소','levelDown','format:level-decrease')]},
    {label:'스타일',items:[b('스타일','style','format:style-dialog',{size:'large'}),b('개요 번호','outline','format:outline')]},
  ]},
  {id:'page',label:'쪽',groups:[
    {label:'쪽 설정',items:[b('편집 용지','pageSetup','page:setup',{size:'large'}),b('구역 설정','section','page:section-settings'),b('쪽 테두리','pageBorder','page:page-border')]},
    {label:'나누기',items:[b('쪽 나누기','pageBreak','page:break',{size:'large'}),b('단 나누기','columnBreak','page:column-break')]},
    {label:'단',items:[b('1단','col1','page:col-1'),b('2단','col2','page:col-2'),b('3단','col3','page:col-3'),b('단 설정','colSettings','page:col-settings',{size:'large'})]},
    {label:'머리말·꼬리말',items:[b('머리말','header','page:header-create',{size:'large'}),b('꼬리말','footer','page:footer-create',{size:'large'}),b('쪽 번호','pageNum','page:insert-field-pagenum'),b('새 번호','newNum','page:new-page-num'),b('감추기','hide','page:hide')]},
  ]},
  {id:'table',label:'표',context:'table',groups:[
    {label:'줄·칸',items:[b('위에 줄 추가','rowAbove','table:insert-row-above'),b('아래에 줄 추가','rowBelow','table:insert-row-below'),b('왼쪽에 칸 추가','colLeft','table:insert-col-left'),
      b('오른쪽에 칸 추가','colRight','table:insert-col-right'),b('줄 지우기','rowDelete','table:delete-row'),b('칸 지우기','colDelete','table:delete-col')]},
    {label:'셀',items:[b('셀 합치기','merge','table:cell-merge',{size:'large'}),b('셀 나누기','split','table:cell-split',{size:'large'}),b('높이 같게','sameHeight','table:cell-height-equal'),b('너비 같게','sameWidth','table:cell-width-equal')]},
    {label:'속성',items:[b('셀 속성','cellProps','table:cell-props',{size:'large'}),b('테두리·배경','borders','table:border-each',{size:'large'}),b('계산식','formula','table:formula')]},
    {label:'표',items:[b('캡션','caption','table:caption-toggle'),b('표 지우기','deleteTable','table:delete')]},
  ]},
  {id:'picture',label:'그림',context:'picture',groups:[
    {label:'속성',items:[b('개체 속성','objProps','format:object-properties',{size:'large'})]},
    {label:'배치',items:[b('맨 앞으로','front','insert:arrange-front'),b('맨 뒤로','back','insert:arrange-back'),b('앞으로','forward','insert:arrange-forward'),b('뒤로','backward','insert:arrange-backward')]},
    {label:'회전·대칭',items:[b('왼쪽으로 회전','rotateL','insert:rotate-ccw'),b('오른쪽으로 회전','rotateR','insert:rotate-cw'),b('좌우 대칭','flipH','insert:flip-horz'),b('상하 대칭','flipV','insert:flip-vert')]},
    {label:'묶기',items:[b('개체 묶기','group','insert:group-shapes'),b('개체 풀기','ungroup','insert:ungroup-shapes'),b('그림 지우기','deletePicture','insert:picture-delete')]},
  ]},
  {id:'review',label:'검토',groups:[
    {label:'AI',items:[host('AI 도우미','ai','ai',{size:'large'}),host('집중 편집','focus','focus',{size:'large'}),host('화면 표시','mark','mark',{size:'large'})]},
    {label:'이력',items:[b('문서 이력','history','edit:document-history',{size:'large'}),host('버전 기록','versions','versions',{size:'large'})]},
  ]},
  {id:'tools',label:'도구',groups:[
    {label:'설정',items:[b('환경 설정','options','tool:options',{size:'large'})]},
  ]},
]
