import React, {useEffect, useRef, useState} from 'react'
import {Box, Text, useInput} from '../ink.js'
import type {LocalJSXCommandCall, LocalJSXCommandOnDone} from '../types/command.js'
import {manageMessenger, telegramBots, type BotList} from './messenger.js'
import {TokenEntry} from './messengerToken.js'

function BotPicker({done}: {done: LocalJSXCommandOnDone}) {
  const [list,setList] = useState<BotList>()
  const [cursor,setCursor] = useState(0)
  const [adding,setAdding] = useState(false)
  const [busy,setBusy] = useState(false)
  const locked = useRef(false)
  useEffect(()=>{
    let live = true
    void telegramBots().then(result=>{
      if (!live || locked.current) return
      if (typeof result === 'string') return done(result,{display:'system'})
      setCursor(Math.max(0,result.bots.findIndex(bot=>bot.id===result.selected)))
      setList(result)
    })
    return ()=>{live=false}
  },[done])
  useInput((input,key)=>{
    if (locked.current || adding) return
    if (key.escape || (key.ctrl && input==='c')) {
      locked.current=true
      return done('선택을 취소했습니다.',{display:'system'})
    }
    if (!list) return
    const count=list.bots.length+(list.environment?2:1)
    if (key.upArrow || key.downArrow) setCursor(i=>(i+(key.upArrow ? count-1 : 1))%count)
    if (key.return) {
      const bot=list.bots[cursor]
      if (!bot && !(list.environment && cursor===list.bots.length)) { setAdding(true); return }
      locked.current=true
      setBusy(true)
      void manageMessenger('select','telegram',bot?.id ?? 'environment').then(result=>done(result,{display:'system'}))
    }
  },{isActive:!adding})
  if (adding) return <TokenEntry done={done}/>
  if (!list || busy) return <Text>{busy ? '봇 연결 중…' : '공용 Telegram 봇 조회 중…'}</Text>
  const rows=[...list.bots.map(b=>'@'+b.username+(b.id===list.selected?' · 현재 프로젝트':'')), ...(list.environment?['+ 호스트 환경변수 TELEGRAM_BOT_TOKEN을 공용 등록']:[]), '+ 새 봇 등록 · BotFather']
  const start=Math.max(0,cursor-7)
  return <Box flexDirection="column">
    <Text bold>Telegram · 공용 봇 {list.bots.length}개</Text>
    {list.warning && <Text color="yellow">{list.warning}</Text>}
    {rows.slice(start,start+9).map((label,i)=><Text key={label} color={i+start===cursor?'green':undefined}>
      {i+start===cursor?'❯ ':'  '}{label}
    </Text>)}
    <Text dimColor>↑↓ 이동 · Enter 선택 · Esc 취소</Text>
  </Box>
}

export const call: LocalJSXCommandCall = async done => <BotPicker done={done}/>
