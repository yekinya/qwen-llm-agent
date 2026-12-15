import React, {useRef, useState} from 'react'
import {Box, Text, useInput} from '../ink.js'
import type {LocalJSXCommandCall, LocalJSXCommandOnDone} from '../types/command.js'
import {manageMessenger} from './messenger.js'

export function TokenEntry({done}: {done: LocalJSXCommandOnDone}) {
  const buffer = useRef('')
  const sending = useRef(false)
  const [count, setCount] = useState(0)
  const [message, setMessage] = useState('휴대폰 @BotFather → /mybots 또는 /newbot → API Token 복사. 여기에 붙여넣고 Enter로 공용 등록합니다. Esc 취소.')
  useInput((input, key) => {
    if (sending.current) return
    if (key.escape || (key.ctrl && input === 'c')) {
      buffer.current = ''
      done('토큰 등록을 취소했습니다.', {display:'system'})
    } else if (key.return) {
      const token = buffer.current.trim()
      if (!/^\d+:[A-Za-z0-9_-]{20,200}$/.test(token)) {
        buffer.current = ''; setCount(0); setMessage('토큰 형식을 확인한 뒤 전체를 다시 붙여넣으세요.')
        return
      }
      sending.current = true
      buffer.current = ''; setCount(0); setMessage('봇 확인 및 키체인 저장 중…')
      void manageMessenger('token', 'telegram', token).then(result => done(result, {display:'system'}))
    } else {
      if (key.backspace || key.delete) buffer.current = buffer.current.slice(0,-1)
      else if (!key.ctrl && !key.meta) buffer.current = (buffer.current + input.trim()).slice(0,240)
      setCount(buffer.current.length)
    }
  })
  return <Box flexDirection="column"><Text>{message}</Text><Text>{count ? '●'.repeat(Math.min(count, 16)) : ' '}</Text></Box>
}

export const call: LocalJSXCommandCall = async done => <TokenEntry done={done}/>
