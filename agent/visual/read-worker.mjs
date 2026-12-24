import {collect} from './reader.mjs'
import {errorCode} from './search.mjs'

let request
try {
  let payload = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) payload += chunk
  request=JSON.parse(payload)
  const result = await collect(request)
  process.stdout.write(JSON.stringify(result))
} catch (error) {
  // Playwright errors may include a form value, URL, or page snippet.
  if(['read','search'].includes(request?.kind))
    process.stdout.write(JSON.stringify({failure:errorCode(error)}))
  else process.exitCode = 1
}
