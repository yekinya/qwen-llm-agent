import React from 'react'
import {Box, Text} from '../ink.js'
import {Select} from '../components/CustomSelect/index.js'
import type {LocalJSXCommandCall} from '../types/command.js'
import {candidates, catalogError} from './catalog.js'

export const call: LocalJSXCommandCall = async (done, ctx, input) => {
  const [name, ...filters] = input.trim().split(/\s+/)
  try {
    const {rows, warnings} = await candidates(name || '', filters, ctx.abortController.signal)
    if (!rows.length) {
      done(['설치 후보 없음 · ' + name, ...warnings].join('\n'), {display: 'system'})
      return null
    }
    const cancel = () => done('설치를 보류했습니다.', {display: 'system'})
    const options = rows.map(r => ({value:r.id, label:r.display}))
    return <Box flexDirection="column"><Text>{name} 설치 후보 · ↑↓ 선택 · Enter 설치 · Esc 취소</Text>
      <Select options={options} onCancel={cancel} onChange={id => done(undefined, {
        nextInput:'/catalog install ' + id, submitNextInput:true, display:'skip'})}/></Box>
  } catch (e) { done(catalogError(e), {display:'system'}); return null }
}
