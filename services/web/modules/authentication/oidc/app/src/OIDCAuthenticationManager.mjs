import crypto from 'node:crypto'
import Settings from '@overleaf/settings'
import UserCreator from '../../../../../app/src/Features/User/UserCreator.mjs'
import UserGetter from '../../../../../app/src/Features/User/UserGetter.mjs'
import ThirdPartyIdentityManager from '../../../../../app/src/Features/User/ThirdPartyIdentityManager.mjs'
import { ParallelLoginError } from '../../../../../app/src/Features/Authentication/AuthenticationErrors.mjs'
import { User } from '../../../../../app/src/models/User.mjs'
import {
  accountBeforeLogin,
  logLoginChanges,
  logLoginEntry,
} from '../../../auditLog.mjs'

const OIDCAuthenticationManager = {
  async findOrCreateUser(profile, auditLog) {
    const {
      attUserId,
      attUsername,
      attAdmin,
      valAdmin,
      updateUserDetailsOnLogin,
      providerId,
    } = Settings.oidc
    // Lowercase like LDAP and SAML; the OIDC id and the admin match keep the
    // email as sent, so existing links and settings still match
    const email = profile.emails[0].value.toLowerCase()
    const rawUserId = (attUserId === 'email')
      ? profile.emails[0].value
      : (profile[attUserId] ?? profile._json?.[attUserId] ?? profile.username ?? email.split('@')[0])
    const oidcUserId = String(rawUserId)
    const firstName = profile.name?.givenName || ""
    const lastName  = profile.name?.familyName || ""
    const rawUsername = profile[attUsername] ?? profile._json?.[attUsername] ?? profile.username
    const username = (typeof rawUsername === 'string' && rawUsername.trim())
      ? rawUsername.trim().slice(0, 255)
      : email.split('@')[0]
    let isAdmin = false
    if (attAdmin && valAdmin) {
      if (attAdmin === 'email') {
        isAdmin = (profile.emails[0].value === valAdmin)
      } else {
        const adminClaim = profile[attAdmin] ?? profile._json?.[attAdmin]
        isAdmin = Array.isArray(adminClaim)
          ? adminClaim.includes(valAdmin)
          : adminClaim === valAdmin
      }
    }
    const oidcUserData = null // Possibly it can be used later
    let user
    try {
      user = await ThirdPartyIdentityManager.promises.login(providerId, oidcUserId, oidcUserData)
    } catch {
// A user with the specified OIDC ID and provider ID is not found. Search for a user with the given email.
// If no user exists with this email, create a new user and link the OIDC account to it (provided this is allowed by allowedOIDCEmailDomains).
// If a user exists but no account from the specified OIDC provider is linked to this user, link the OIDC account to this user.
// If an account from the specified provider is already linked to this user, unlink it, and link the OIDC account to this user.
// (Is it safe? Concider: If an account from the specified provider is already linked to this user, throw an error)
      user = await User.findOne({ 'email': email }).exec()
      if (!user) {
        const allowedDomains = Settings.oidc.allowedOIDCEmailDomains
        if (
          allowedDomains &&
          !allowedDomains.some(pattern => {
            const domain = email.split('@')[1]
            if (pattern.startsWith('*.')) {
              const base = pattern.slice(2)
              return domain.endsWith(`.${base}`)
            }
            return domain === pattern
          })
        ) {
          return null
        }
        await UserGetter.promises.ensureUniqueEmailAddress(email)
        user = await UserCreator.promises.createNewUser(
          {
            email: email,
            username: username,
            first_name: firstName,
            last_name: lastName,
            isAdmin: isAdmin,
            holdingAccount: false,
            analyticsId: crypto.randomUUID(),
          }
        )
        await logLoginEntry(user, 'create-account', auditLog, {
          isAdmin: Boolean(user.isAdmin),
        })
      }
//    const alreadyLinked = user.thirdPartyIdentifiers.some(item => item.providerId === providerId)
//    if (!alreadyLinked) {
        auditLog.initiatorId = user._id
        await ThirdPartyIdentityManager.promises.link(user._id, providerId, oidcUserId, oidcUserData, auditLog)
        await User.updateOne(
          { _id: user._id, 'emails.email': email },
          { $set : {
             'emails.$.confirmedAt': Date.now(), //email of external user is confirmed
            },
          }
        ).exec()
//    } else {
//      throw new Error(`Overleaf user ${user.email} is already linked to another ${providerId} user`)
//    }
    }

    const before = accountBeforeLogin(user)
    let userDetails = updateUserDetailsOnLogin ? { first_name : firstName, last_name: lastName } : {}
    // Backfill usernames for accounts created before the field existed, and
    // keep them unique. Existing valid usernames are not renamed on every login.
    if (!user.username || updateUserDetailsOnLogin) {
      let candidate = username
      const conflict = await User.findOne(
        { username: candidate, _id: { $ne: user._id } }, { _id: 1 }
      ).exec()
      if (conflict) candidate = `${candidate}-${String(user._id).slice(-6)}`
      userDetails.username = candidate
    }
    if (attAdmin && valAdmin) {
      user.isAdmin = isAdmin
      userDetails.isAdmin = isAdmin
    }
    const result = await User.updateOne(
      { _id: user._id, loginEpoch: user.loginEpoch }, { $inc: { loginEpoch: 1 }, $set: userDetails },
      {}
    ).exec()

    if (result.modifiedCount !== 1) {
      throw new ParallelLoginError()
    }
    await logLoginChanges(user, before, userDetails, auditLog)
    return user
  },
  async linkAccount(userId, profile, auditLog) {
    const {
      attUserId,
      providerId,
    } = Settings.oidc
    const rawUserId = (attUserId === 'email')
      ? profile.emails[0].value
      : (profile[attUserId] ?? profile._json?.[attUserId] ?? profile.username ?? profile.emails[0].value.split('@')[0])
    const oidcUserId = String(rawUserId)
    const oidcUserData = null // Possibly it can be used later
    await ThirdPartyIdentityManager.promises.link(userId, providerId, oidcUserId, oidcUserData, auditLog)
  },
}

export default {
  promises: OIDCAuthenticationManager,
}
