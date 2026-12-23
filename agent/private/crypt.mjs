// Invoked by the host with an anonymous pipe. No key, payload or plaintext in argv.
import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto'
const aad = Buffer.from('qwen-local/scret/v1')
try {
  let input = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
  const {key, data, mode} = JSON.parse(input)
  const bytes = Buffer.from(key, 'base64')
  if (mode === 'write') {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', bytes, iv)
    cipher.setAAD(aad)
    const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()])
    process.stdout.write(Buffer.concat([aad, iv, cipher.getAuthTag(), body]))
  } else if (mode === 'read') {
    const file = Buffer.from(data, 'base64')
    const base = aad.length
    if (!file.subarray(0, base).equals(aad) || file.length < base + 30) throw Error()
    const cipher = createDecipheriv('aes-256-gcm', bytes, file.subarray(base, base + 12))
    cipher.setAAD(aad)
    cipher.setAuthTag(file.subarray(base + 12, base + 28))
    const plain = Buffer.concat([cipher.update(file.subarray(base + 28)), cipher.final()])
    process.stdout.write(plain)
  } else throw Error()
  bytes.fill(0)
} catch { process.exitCode = 1 }
