import * as React from 'react'
import type { Command } from '../commands.js'
import { LoginPrompt } from '../components/LoginPrompt.js'
import { loginAlias, loginNames, ownerRunAvailable } from '../local/ownerRun.js'
import type { LocalJSXCommandOnDone } from '../types/command.js'

const usage = (alias: string) => 'qwen browser flow 단계 파일에서 secret:' + alias + '.user / secret:' + alias + '.password 로 참조합니다.'

/** /login 별칭: the owner types a test login for this project; it is stored in the encrypted vault. */
export const qwenLogin = {
  type: 'local-jsx',
  name: 'login',
  aliases: ['로그인'],
  description: '로컬 앱 테스트용 아이디·비밀번호를 암호화 보관소에 저장 · /login [별칭 | list]',
  argumentHint: '[별칭 | list]',
  isEnabled: () => true,
  load: () => Promise.resolve({
    async call(onDone: LocalJSXCommandOnDone, _context: unknown, args: string): Promise<React.ReactNode> {
      const alias = args.trim() || 'main'
      if (!ownerRunAvailable()) {
        onDone('이 세션에서는 입력을 받을 수 없습니다. 프로젝트 폴더의 터미널에서 qwen secret login ' + (loginAlias.test(alias) ? alias : '별칭') + ' 을 실행하세요.', { display: 'system' })
        return null
      }
      if (alias === 'list' || alias === '목록') {
        const names = await loginNames()
        onDone(!names ? '보관소를 열 수 없습니다 · qwen secret status 로 확인하세요.'
          : names.length ? '이 프로젝트에 보관된 로그인 · ' + names.join(', ') : '이 프로젝트에 보관된 로그인이 없습니다 · /login 별칭', { display: 'system' })
        return null
      }
      if (!loginAlias.test(alias)) {
        onDone('별칭은 영문자로 시작하는 영문·숫자·-·_ 40자 이하입니다 · 예 /login admin', { display: 'system' })
        return null
      }
      return <LoginPrompt alias={alias} onDone={stored => onDone(stored
        ? '로그인 보관 완료 · ' + alias + ' · ' + usage(alias) : '로그인 보관을 취소했습니다.', { display: 'system' })} />
    },
  }),
} satisfies Command
