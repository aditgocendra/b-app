import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { getTokenEncryptionKey } from '../validations/integration.schema'

function getKey(): Buffer {
  return Buffer.from(getTokenEncryptionKey(), 'hex')
}

const IV_HEX_LENGTH = 24
const TAG_HEX_LENGTH = 32
const HEX_RE = /^[0-9a-fA-F]*$/

export function encryptToken(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', getKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`
}

export function decryptToken(payload: string): string {
  const parts = payload.split(':')
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted token format: expected iv:tag:cipher')
  }

  const ivHex = parts[0]!
  const tagHex = parts[1]!
  const dataHex = parts[2]!

  if (!HEX_RE.test(ivHex) || ivHex.length !== IV_HEX_LENGTH) {
    throw new Error(`Invalid encrypted token IV: expected ${IV_HEX_LENGTH} hex chars`)
  }
  if (!HEX_RE.test(tagHex) || tagHex.length !== TAG_HEX_LENGTH) {
    throw new Error(`Invalid encrypted token tag: expected ${TAG_HEX_LENGTH} hex chars`)
  }
  if (!HEX_RE.test(dataHex) || dataHex.length % 2 !== 0) {
    throw new Error('Invalid encrypted token ciphertext: expected even-length hex')
  }

  try {
    const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivHex, 'hex'))
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
    return Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    throw new Error('Failed to decrypt token: invalid ciphertext or authentication tag')
  }
}
