import { timingSafeEqual } from 'node:crypto'
import { getShopeeEnv } from '../../validations/integration.schema'

const HEX_64_RE = /^[0-9a-fA-F]{64}$/

export function verifyWebhookSign(
  webhookUrl: string,
  rawBody: string,
  authHeader: string,
): boolean {
  const partnerKey = getShopeeEnv().SHOPEE_PARTNER_KEY
  if (!authHeader || !partnerKey) {
    return false
  }

  const receivedHex = authHeader.trim()
  if (!HEX_64_RE.test(receivedHex)) {
    return false
  }

  const hasher = new Bun.CryptoHasher('sha256', partnerKey)
  hasher.update(`${webhookUrl}|${rawBody}`)
  const expectedHex = hasher.digest('hex')

  const expected = Buffer.from(expectedHex, 'hex')
  const received = Buffer.from(receivedHex, 'hex')
  if (expected.length !== received.length) {
    return false
  }

  return timingSafeEqual(expected, received)
}
