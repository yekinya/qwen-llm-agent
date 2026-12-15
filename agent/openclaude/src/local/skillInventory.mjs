const koreanList = /^(?:(?:현재|지금)\s*)?(?:(?:설치된|설치한|설치되어\s*있는|사용\s*가능한)\s*)?스킬\s*(?:설치\s*)?(?:목록|리스트)(?:을|를)?\s*(?:(?:보여|알려)\s*(?:줘|주세요))?[.!?]?$/u
const englishList = /^(?:list|show)\s+(?:me\s+)?(?:the\s+)?(?:currently\s+)?(?:installed\s+|available\s+)?skills[.!?]?$/i

export function isSkillListRequest(input) {
  const request = input.trim()
  return koreanList.test(request) || englishList.test(request)
}

// Qwen's launcher sets CLAUDE_CONFIG_DIR to the active project's CLI config.
const sourceNames = {
  userSettings: '프로젝트 설치',
  projectSettings: '프로젝트 설정',
  localSettings: '프로젝트 로컬 설정',
  policySettings: '관리자 설정',
  flagSettings: '실행 옵션',
  bundled: 'CLI 내장',
  plugin: '플러그인',
  mcp: 'MCP',
}

export function formatSkillList(commands) {
  const skills = commands.filter(command => command.type === 'prompt' && command.loadedFrom)
    .sort((a, b) => a.name.localeCompare(b.name))
  return ['현재 사용 가능한 스킬 ' + skills.length + '개',
    ...skills.map(skill => skill.name + ' · ' + (sourceNames[skill.source] ?? skill.source))].join('\n')
}
