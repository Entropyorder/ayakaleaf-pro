import fs from 'node:fs'
import { db } from './lib/mongodb.mjs'

const tags = ['server-ce', 'server-pro', 'saas']
const MAP_PATH = process.env.OVERLEAF_USERNAME_MAP || '/etc/overleaf/username-map.json'

const migrate = async () => {
  let mapping = {}
  try { mapping = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8')) } catch {}
  for (const [key, username] of Object.entries(mapping)) {
    if (!username) continue
    if (key.startsWith('email:')) {
      const email = key.slice('email:'.length)
      await db.users.updateOne(
        { email },
        { $set: { username } }
      )
      await db.users.updateOne(
        { email, 'thirdPartyIdentifiers.providerId': 'entro' },
        { $set: { 'thirdPartyIdentifiers.$[i].externalUserId': username } },
        { arrayFilters: [{ 'i.providerId': 'entro' }] }
      )
    } else {
      await db.users.updateOne(
        { 'thirdPartyIdentifiers': { $elemMatch: { providerId: 'entro', externalUserId: key } } },
        { $set: { username, 'thirdPartyIdentifiers.$[i].externalUserId': username } },
        { arrayFilters: [{ 'i.providerId': 'entro' }] }
      )
    }
  }
}

const rollback = async () => {}

export default { tags, migrate, rollback }
