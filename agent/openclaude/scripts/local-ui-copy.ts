// Translate authored interface copy before JSX is compiled. Runtime data such as
// chat messages, source previews, command output and filesystem paths stay literal.
import ts from 'typescript'
import type { BunPlugin } from 'bun'

const names = /(?<![\w./@:$-])(?:Open ?Claude(?: Code)?|Claude(?: Code)?)(?![\w/-]|\.[a-zA-Z0-9])/gi
const displayKeys = new Set(['title', 'subtitle', 'label', 'description', 'message', 'placeholder', 'detail', 'header', 'text', 'hint', 'promptText', 'defaultText'])
const local = 'process.env.QWEN4_WORKSPACE'

function localName(name: string, copy: string): string {
  // These actions belong to the upstream provider, including in the local build.
  if (/subscription|auto-updater|native build|in Chrome|desktop app|OAuth|billing/i.test(copy)) return 'upstream provider'
  return name === 'claude' ? 'qwen' : 'Qwen'
}

function isUiString(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return true
  // Follow copy through concatenation, formatting and ternaries up to a UI sink.
  // A string in a condition, a command argument or an object key is data.
  for (let at = node; at.parent; at = at.parent) {
    const p = at.parent
    if (ts.isJsxAttribute(p)) return displayKeys.has(p.name.getText())
    if (ts.isJsxExpression(p)) return !ts.isJsxAttribute(p.parent) || displayKeys.has(p.parent.name.getText())
    if (ts.isPropertyAssignment(p)) return p.initializer === at && displayKeys.has(p.name.getText())
    if (ts.isVariableDeclaration(p)) return /(?:title|subtitle|message|label|tip|hint|placeholder|notice|displayText)$/i.test(p.name.getText())
    if (ts.isConditionalExpression(p)) { if (p.condition === at) return false; continue }
    if (ts.isBinaryExpression(p)) {
      if (![ts.SyntaxKind.PlusToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)) return false
      continue
    }
    if (ts.isCallExpression(p)) {
      if (p.expression === at) return false
      const method = ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : ''
      if (['description', 'version', 'addHelpText'].includes(method)) return true
      if (method === 'option') return p.arguments.indexOf(at as ts.Expression) === 1
      if (['log', 'error', 'warn'].includes(method) && p.expression.getText().startsWith('console.')) return true
      return false
    }
    if (!ts.isTemplateSpan(p) && !ts.isTemplateExpression(p) && !ts.isParenthesizedExpression(p)) return false
  }
  return false
}

export function localizeUiSource(path: string, source: string): string {
  if (!/claude/i.test(source)) return source
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const edits: { start: number; end: number; value: string }[] = []
  function visit(node: ts.Node) {
    const jsx = ts.isJsxText(node)
    const template = ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isNoSubstitutionTemplateLiteral(node)
    if (jsx || template || ts.isStringLiteral(node)) {
      const start = jsx ? node.pos : node.getStart(file)
      const raw = source.slice(start, node.end)
      if (isUiString(node)) {
        let value: string
        if (jsx || template) {
          value = raw.replace(names, name => (jsx ? '{' : '${') + local + ' ? ' + JSON.stringify(localName(name, raw)) + ' : ' + JSON.stringify(name) + '}')
        } else {
          const updated = raw.replace(names, name => localName(name, raw))
          if (updated === raw) return
          const expr = local + ' ? ' + updated + ' : ' + raw
          value = ts.isJsxAttribute(node.parent) ? '{' + expr + '}' : '(' + expr + ')'
        }
        if (value !== raw) edits.push({ start, end: node.end, value })
      }
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  let result = source
  for (const {start, end, value} of edits.reverse()) result = result.slice(0, start) + value + result.slice(end)
  return result
}

export const localUiCopy: BunPlugin = {
  name: 'local-terminal-copy',
  setup(build) {
    build.onLoad({filter: /\/src\/(?:components\/|screens\/|hooks\/|commands\/|tools\/[^/]+\/(?:UI|.*[Mm]essage|.*[Pp]ermission)|main(?=\.tsx$)|entrypoints\/cli(?=\.tsx$)).*\.tsx?$/}, async ({path}) => {
      const source = await Bun.file(path).text()
      if (!/claude/i.test(source)) return
      return {contents: localizeUiSource(path, source), loader: path.endsWith('.tsx') ? 'tsx' : 'ts'}
    })
  },
}
