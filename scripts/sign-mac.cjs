/**
 * Signs the macOS app with this fork's own certificate (see release.sh).
 *
 * macOS ties permissions such as Accessibility to the certificate, so they survive
 * updates, and the updater only accepts a new version with the same certificate. It is
 * self-signed: electron-builder would skip it as untrusted, hence this custom step.
 */
const { signAsync } = require('@electron/osx-sign')

module.exports = async function signMac(options) {
    const { SIGN_HOME, SIGN_HASH, HOME } = process.env
    if (!SIGN_HOME || !SIGN_HASH) throw new Error('Run scripts/release.sh to sign the app')

    // codesign only looks in the keychains of the home folder's search list. A separate
    // home folder leaves the keychain settings of the user alone.
    process.env.HOME = SIGN_HOME
    try {
        await signAsync({
            ...options,
            identity: SIGN_HASH,
            identityValidation: false,
            // Asking Apple's server for a timestamp per file takes minutes and has no
            // use without an Apple certificate
            optionsForFile: (file) => ({ ...options.optionsForFile?.(file), timestamp: 'none' }),
        })
    } finally {
        process.env.HOME = HOME
    }
}
