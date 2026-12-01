import fs from 'node:fs'
import { db } from './lib/mongodb.mjs'

const tags = ['server-ce', 'server-pro', 'saas']

// The map is generated from the SSO database and mounted read-only. Keys are
// either an SSO `sub` or `email:<address>`; values are the unique username.
const MAP_PATH = process.env.OVERLEAF_USERNAME_MAP || '/etc/overleaf/username-map.json'

const migrate = async () => {
  let mapping = {}
  try {
    mapping = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'))
  } catch (err) {
    // A fresh install can start without the map; OIDC login backfills.
  }

  for (const [key, username] of Object.entries(mapping)) {
    if (!username) continue
    if (key.startsWith('email:')) {
      await db.users.updateOne(
        { email: key.slice('email:'.length) },
        { $set: { username } }
      )
    } else {
      await db.users.updateOne(
        { thirdPartyIdentifiers: { $elemMatch: { providerId: 'entro', externalUserId: key } } },
        { $set: { username } }
      )
    }
  }

  await db.users.createIndex(
    { username: 1 },
    { unique: true, sparse: true, name: 'username_1' }
  )
}

const rollback = async () => {
  await db.users.dropIndex('username_1').catch(() => {})
  await db.users.updateMany({}, { $unset: { username: 1 } })
}

export default { tags, migrate, rollback }
