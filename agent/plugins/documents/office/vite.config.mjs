import {copyFileSync,cpSync,existsSync,mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from '../.local/ieum-cli/node_modules/vite/dist/node/index.js'
import react from '../.local/ieum-cli/node_modules/@vitejs/plugin-react/dist/index.js'

const office=fileURLToPath(new URL('.',import.meta.url))

// App owns the live FileActionContext. Extend its automation hook in the
// bundle only, keeping the same serializer (including non-body changes) and
// protection checks as the ribbon. Fail loudly if the pinned hooks move.
// Opening a document puts the caret at its start and retries for a while when
// nothing is focused. In our window the AI panel outside the frame holds focus,
// so the retries would land after an AI find and wipe its selection. Stop once
// a selection exists or the outer page has focus elsewhere.
function docsFileActions(code){
  const anchor="    if (active && active !== document.body) return\n    const dom = editor.view.dom as HTMLElement"
  if(!code.includes(anchor))throw Error('문서 편집기 연결 위치를 찾지 못했습니다. focusDocumentStart')
  return code.replace(anchor,`    if (active && active !== document.body) return
    if (!editor.state.selection.empty) return
    if (window !== window.parent && window.parent.document.activeElement !== window.parent.document.body &&
      window.parent.document.activeElement !== window.frameElement) return
    const dom = editor.view.dom as HTMLElement`)
}

function docsApp(code){
  const replace=(anchor,replacement)=>{
    if(!code.includes(anchor))throw Error('문서 편집기 연결 위치를 찾지 못했습니다. '+anchor)
    code=code.replace(anchor,replacement)
  }
  // The host's 보기 mode locks manual input. The panel's 바로 편집 can
  // still write, subject to the file's actual protection and revision rules.
  replace('const writeLocked =',`const [hostLocked, setHostLocked] = useState(window !== window.parent)
  const fileWriteLocked =`)
  replace('const isProtected =\n    writeLocked ||',`const writeLocked = hostLocked || fileWriteLocked
  const fileProtected =
    fileWriteLocked ||`)
  replace('const commentsAllowed =',`const isProtected = hostLocked || fileProtected
  const commentsAllowed =`)
  replace('const trackChangesForced = !writeLocked', 'const trackChangesForced = !fileWriteLocked')
  // AI header/footer and section stores have their own write guards.
  for(let i=0;i<2;i++)replace('locked: isProtected || readMode,','locked: fileProtected || readMode,')
  // Refresh the ribbon's formatState without the synthetic Tiptap update
  // that would mark the document dirty just for switching modes.
  replace('editor.setEditable(!readMode && !isProtected)',`editor.setEditable(!readMode && !isProtected, false)
    forceRender()`)
  // No automatic disk writes. Keep the native control visible but disabled.
  replace('checked={autoSave}', 'disabled checked={false}')
  replace("data-tip={t('appAutoSaveTip')}",'data-tip="저장을 누르면 새 버전이 만들어집니다."')
  // Section breaks use an automatic save to reparse the document even with
  // AutoSave off. Keep those changes pending until an explicit save.
  replace('saveImpl(fileCtxRef.current, saveAs, auto)',`saveImpl(fileCtxRef.current, saveAs, auto).then(ok => {
      if (ok && auto) { dirtyRef.current = true; forceRender() }
      return ok
    })`)
  // The normal export requires Electron to print the renderer. A hosted
  // ribbon request uses the same in-memory PDF conversion as the header.
  replace('exportPdfImpl(fileCtxRef.current, outPath)',
    'window.parent.officeExportPDF?.() ?? exportPdfImpl(fileCtxRef.current, outPath)')
  replace('__aidocs = {',`__aidocs = {
      lock: (on: boolean) => flushHostMode(() => { setReadMode(false); setHostLocked(on) }),
      canWrite: () => !fileProtected && !readMode,
      waitForFullContent,
      createSkill: () => createDocsSkill(
        () => editor,
        () => {
          const current = fileCtxRef.current.doc
          const fallback = current?.isBlank ? BLANK_NUM_ID_FALLBACK : null
          const id = (kind: 'bullet' | 'ordered') =>
            findNumId(current?.parsed.blocks ?? [], kind) ?? fallback?.[kind] ?? null
          return { bullet: id('bullet'), ordered: id('ordered') }
        },
        () => (trackChanges || trackChangesForced) && !odtDoc ? { author: AI_REVISION_AUTHOR } : undefined,
        () => aiCommentsAccess, () => aiHfAccess, () => false, () => undefined,
        () => aiPageSetupAccess, () => aiDocExtras, () => aiNotesAccess, () => false,
      ),
      capture: () => captureRollbackSnapshot(editor),
      markSeen: () => markDocSeen(editor),
      tableMap: (table) => TableMap.get(table),
      trackIgnore: TRACK_IGNORE,
      pageInfo: () => ({ page: currentPageRef.current, pages: pageTotalRef.current, zoom: zoomLiveRef.current }),
      frames: (wrap) => pageFramesFromGaps(wrap, zoomLiveRef.current / 100),
      find: (text) => findMatches(editor, text, { matchCase: false, wholeWord: false }),
      zoomTo: (target) => flushHostMode(() => {
        if (typeof target === 'number') { lastFitRef.current = null; setZoom(clampDocsZoom(target)) }
        else zoomFit(target)
      }),
      current: () => fileCtxRef.current.doc,
      dirty: () => isDocDirty(fileCtxRef.current),
      saving: () => saveInFlightRef.current,
      bytes: () => templateDocBytes(fileCtxRef.current),`)
  replace('save, status, exportPdf, exportHtml, exportHwp, exportMarkdown])',
    'save, status, exportPdf, exportHtml, exportHwp, exportMarkdown, zoomFit, fileProtected, readMode, trackChanges, trackChangesForced, odtDoc])')
  return `import {flushSync as flushHostMode} from 'react-dom'
import {TableMap} from '@tiptap/pm/tables'
import {createDocsSkill} from './ai/docs-skill'
import {findNumId} from './ai/protocol'
import {markDocSeen} from './ai/tools'
import {captureRollbackSnapshot} from './ai/rollback-snapshot'
import {findMatches} from './components/FindPanel'
import {waitForFullContent} from './phased-content'
`+code
}

// Extend the live React state only in our browser build. The desktop reading
// view replaces the editor with a slide show, so the host locks normal view.
function slidesApp(code){
  const replace=(anchor,replacement)=>{
    if(!code.includes(anchor))throw Error('슬라이드 편집기 연결 위치를 찾지 못했습니다. '+anchor)
    code=code.replace(anchor,replacement)
  }
  replace("const [autoSave, setAutoSave] = useAutoSavePref('ai-slides-auto-save', window.slidesApi)",
    'const autoSave = false, setAutoSave = () => {}')
  replace('dirty={dirty}', 'dirty={dirty || !!editing || !!editingCell || !!notesDraftRef.current}')
  replace('onSave={() => void save()}', 'onSave={() => void window.qwenAgent.save()}')
  replace('onSaveAs={() => void saveAs()}', 'onSaveAs={() => void window.qwenAgent.save()}')
  replace('onExportPdf={() => void exportPdf()}',
    'onExportPdf={() => void (window.parent.officeExportPDF?.() ?? exportPdf())}')
  replace('const applySlideSize = (cx: number, cy: number) =>',`useLayoutEffect(() => {
    window.__qwenSlides = {
      slides, current, selectedIds, zoom, path, opened: aiPanelKey, fitWidthPx: FIT_WIDTH,
      dirty: dirty || !!notesDraftRef.current, editing: editingActiveRef.current,
      createSkill: createSlidesSkill, save, commentSummary,
      applySlide: (i, next) => flushHostMode(() => applySlide(i, next)),
      applyDeck: (next, i) => flushHostMode(() => applyDeck(next, i)),
      commentsChanged: () => { setDirty(true); refreshComments() },
      flush: async () => {
        await fileActions.flushActiveEdit(ctxRef.current)
        await flushNotes()
      },
      normal: () => {
        if (viewMode !== 'normal') onViewMode('normal')
      },
      select: (index, ids) => flushHostMode(() => {
        if (viewMode !== 'normal') onViewMode('normal')
        setShowThumbs(true)
        const section = sectionGroups?.find(g => g.start <= index && index < g.end)
        if (section?.id != null && collapsedSecs.has(section.id)) toggleSection(section.id)
        const group = slides[index].nodes.find(n => n.type === 'group' && n.children.some(c => ids.includes(c.sourceId)))
        setEnteredGroupId(group?.sourceId ?? null)
        selectThumb(index)
        setSelectedIds(ids)
      }),
      zoomTo: target => flushHostMode(() => {
        if (target === 'page') return zoomToFit()
        lastFitRef.current = null
        setZoom(clampZoom(target === 'width'
          ? (stageWrapRef.current.clientWidth - 56) / slide.widthPx : target / 100))
      }),
    }
  })

  const applySlideSize = (cx: number, cy: number) =>`)
  return `import {flushSync as flushHostMode} from 'react-dom'
import {createSlidesSkill} from './ai/slides-skill'
`+code
}

// Supply peer defaults after the upstream script interpreter / op preflight
// and before the single atomic transaction. Manual edits are unaffected.
export function slidesSkillSource(code){
  for(const [anchor,replacement] of [
    ['edits: r.edits,','edits: access.formatText?.(r.edits, idx) ?? r.edits,'],
    ['ops: pre.ops,','ops: access.formatText?.(pre.ops) ?? pre.ops,'],
  ]){
    if(!code.includes(anchor))throw Error('슬라이드 글자 모양 연결 위치를 찾지 못했습니다. '+anchor)
    code=code.replace(anchor,replacement)
  }
  return code
}

// The design-template fonts (Pretendard, Noto Serif KR, …) are served by the
// Electron main process on genoffice-docx-media://template-fonts/<file>. In the
// browser they ship next to the editor instead.
const templateFontsUrl='`${TEMPLATE_FONT_SCHEME}://${TEMPLATE_FONT_HOST}/${encodeURIComponent(file)}`'
function officeAssets(repo,out){
  const assets=new Set()
  let templateFonts=false
  return {
    name:'office-assets',
    transform(code,id){
      if(id===join(repo,'packages','ui','src','template-fonts.ts')){
        if(!code.includes(templateFontsUrl))throw Error('서식 글꼴 주소 위치를 찾지 못했습니다.')
        templateFonts=true
        return code.replace(templateFontsUrl,'`./office-assets/template-fonts/${encodeURIComponent(file)}`')
      }
      if(!/\.(?:css|[cm]?[jt]sx?)$/.test(id)||!code.includes('genoffice-app://'))return
      return code.replace(/genoffice-app:\/\/([\w.-]+\/[\w./%-]+)/g,(_,path)=>{
        assets.add(path)
        return './office-assets/'+path
      })
    },
    writeBundle(){
      if(templateFonts)cpSync(join(repo,'packages','ui','template-fonts'),join(out,'office-assets','template-fonts'),{recursive:true})
      if(assets.has('ui-fonts/PretendardVariable.woff2'))assets.add('ui-fonts/Pretendard-OFL.txt')
      for(const path of assets){
        const file=join(repo,'packages','ui',path)
        if(!/^ui-fonts\/[\w.-]+$/.test(path)||!existsSync(file)){
          this.warn('찾을 수 없는 자원 · genoffice-app://'+path)
          continue
        }
        mkdirSync(join(out,'office-assets','ui-fonts'),{recursive:true})
        copyFileSync(file,join(out,'office-assets',path))
      }
    },
  }
}

export async function buildRenderer(repo,app,outDir,cacheDir){
  const root=join(repo,'apps',app,'src','renderer')
  const entry=join(office,'entry')
  await build({
    root,base:'./',configFile:false,envFile:false,cacheDir,publicDir:false,
    resolve:{alias:{electron:join(office,'shim','renderer.js'),'office-entry':entry}},
    define:{__QWEN_APP__:JSON.stringify(app)},
    plugins:[react(),{
      name:'office-entry',
      load(id){
        if(id===join(root,'index.html'))return readFileSync(join(entry,'index.html'),'utf8')
        if(id===join(root,'App.tsx'))return (app==='docs'?docsApp:slidesApp)(readFileSync(id,'utf8'))
        if(app==='docs'&&id===join(root,'file-actions.ts'))return docsFileActions(readFileSync(id,'utf8'))
        if(app==='slides'&&id===join(root,'ai','slides-skill.ts'))return slidesSkillSource(readFileSync(id,'utf8'))
      },
    },officeAssets(repo,outDir)],
    // Keep CSS next to index.html so ./office-assets resolves the same way in CSS and JS.
    build:{outDir,assetsDir:'',emptyOutDir:false,reportCompressedSize:false,
      rollupOptions:{external:/^genoffice-app:\/\//,output:{inlineDynamicImports:true}}},
  })
}
