// The document engines and the AI gate parts this plugin takes from IeumOffice
// (vendor/ieumoffice, Apache-2.0). Only what is exported here is built into
// .local/engine/engine.mjs; scripts/vendor.mjs copies exactly the sources it reaches.

// The skill interface every format shares.
export { composeSkills } from '../vendor/ieumoffice/packages/agent-core/src/skill'

// Hangul (HWP, HWPX): the in-app AI's skill over a live editor bridge or a headless session.
export { createHwpSkill } from '../vendor/ieumoffice/apps/hwp/src/renderer/ai/hwp-skill'
export {
  openHwpForEdit,
  blankHwpForEdit,
  applyHwpOps,
  saveHwpSession,
  closeHwpSession,
  hwpOpTools,
  hwpCatalog,
} from '../vendor/ieumoffice/packages/cli/src/formats/hwp-edit'
export { hwpText } from '../vendor/ieumoffice/packages/cli/src/formats/hwp'

// Word (DOCX, and DOC/ODT through it)
export {
  openDocument,
  blankDocument,
  saveDocument,
  closeDocument,
  describeDocument,
  applyDocOps,
  docsCatalog,
  documentHtml,
} from '../vendor/ieumoffice/packages/cli/src/formats/docx'

// PowerPoint (PPTX)
export {
  openDeck,
  blankDeck,
  saveDeck,
  applyOps as applyDeckOps,
  describeDeck,
} from '../vendor/ieumoffice/packages/cli/src/formats/pptx'

// Korean labels of the Hangul AI tools (the change list the panel shows)
export { ko as hwpLabelsKo } from '../vendor/ieumoffice/apps/hwp/src/renderer/i18n/app/ko'

// Word: the op catalog's target vocabulary is in the guide; ODT goes through a bridge docx
export { openOdtBytes, saveOdtBytes } from '../vendor/ieumoffice/packages/cli/src/formats/odt'
export { convertLegacyDoc } from '../vendor/ieumoffice/packages/cli/src/formats/legacy-doc'

// PowerPoint op documentation (names, signatures, examples) for the slides skill
export * as slideOpDocs from '@genoffice/pptx-ops/op-docs'
export { convertLegacyPpt } from '../vendor/ieumoffice/packages/cli/src/formats/legacy-ppt'

// PDF reading (text with layout, page info) and Markdown
export { pdfInfo, pdfText } from '../vendor/ieumoffice/packages/cli/src/formats/pdf'
export { markdownToHtml, htmlToMarkdown, markdownToDocx } from '../vendor/ieumoffice/packages/cli/src/formats/markdown'
