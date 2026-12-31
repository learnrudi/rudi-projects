# Per-application 1Password release access on macOS

A service account can read every item in its assigned vault. Use one custom vault per application and privilege level. Keep the existing human provisioning credential and all other secrets out of the release vault. Each Mac enrolls separately. Never copy an enrolled helper, Keychain item or token between Macs.

The shared Swift runner is compiled with one application's reviewed `ReleaseProfile`. It accepts only named operations and calls the installed, signed 1Password CLI. The service token stays in the login Keychain and is provided only to the CLI for service operations. The fixed child launch removes that token before Node starts. The operator receives one provider credential. There is no credential export command, listener, scheduled job or shell startup hook.

## Enroll Projects on the designated release Mac

1. In the approved 1Password account, create a dedicated vault named **RUDI Projects Automation**. Keep the vault limited to its operator.
2. In the RUDI Cloudflare account create an [account API token](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) for routine sign-in checks. Select only **Access: Apps and Policies** and **Access: Organizations, Identity Providers, and Groups**, each with **Read**. Store it in that vault in the concealed credential field of an **API Credential** named **Cloudflare Access Reader**. Keep it out of Git, shell arguments, logs and chat.
3. Review the profile, release checkout, CLI and managed Node installation. Use the accepted source in the primary checkout. Run the following once on a Mac with the 1Password desktop app, CLI at `/opt/homebrew/bin/op` and Swift installed. The service setup requires the operator to authorize account creation. The helper requests `read_items` on just that vault. It refuses to replace an enrolled account.

```sh
set -e
umask 077
directory="$HOME/.rudi/release-access/rudi-projects"
test ! -e "$directory/runner"
mkdir -p "$directory" output
/usr/bin/swiftc -O tools/release-access/Runner.swift cloudflare/ReleaseProfile.swift -o output/runner
/usr/bin/codesign --force --sign - --options runtime --identifier com.learnrudi.release.rudi-projects output/runner
/usr/bin/codesign --verify output/runner
/usr/bin/install -m 700 output/runner "$directory/runner"
"$directory/runner" --enroll
"$directory/runner" --status
node cloudflare/keychain.mjs --enable-release-service
node cloudflare/keychain.mjs --plan-base
```

Enabling checks the registered Access apps before creating a machine-local flag. Run `node cloudflare/keychain.mjs --access-inventory` to see counts without identity lists. A failed service operation stops without retrying under the provisioning identity. The helper checks for a clean main checkout matching the local origin/main ref. Refresh and review the ref before release. Linked builds and setup actions keep the interactive operator. Wrangler still needs its original RUDI OAuth sign-in. The Mac's login Keychain must be available. Approval to deploy remains separate from credential access.

### When the primary checkout moves

The runner starts every child in the exact directory pinned by `ReleaseProfile.checkout`. A missing directory can prevent even the CLI signature check from starting. Verify the physical primary checkout and the CLI signature independently. Keep the service ID, vault, permitted actions and Keychain identity unchanged.

After review and approval, rebuild from accepted main with the signing settings above. Verify the signature and retain the original runner with its checksum in the private installation directory before switching. Check `--status` and the scoped read-only plans. If verification fails, restore the preserved runner and hold publication. A path correction does not require enrollment.

## Reuse, rotation and recovery

For another RUDI application, reuse the runner source with a separately reviewed profile, unique ID and vault, fixed primary checkout relative to the user's home, one item and field, and an allowlist of named operations and Node scripts. Use a different installation directory and signing identifier. Match the action list in the application wrapper and refuse credentials outside the intended scope. Only approved code and trusted dependencies belong in the release checkout. This is same-user automation. Anyone operating the unlocked release account can potentially invoke the fixed actions. It does not isolate the workstation from a malicious local administrator.

To pause unattended use, disable the application's service account in 1Password. For a compromised provider credential, revoke it at the provider, replace the dedicated vault item, and repeat verification. For a lost Keychain item, a failed enrollment after remote creation or a runner replacement, verify and retire the exact old service account with owner approval before reenrolling. Never overwrite the only working helper during a release. An ad-hoc signed rebuild can require new Keychain authorization. Treat vault permission changes as a new enrollment. See [1Password service accounts](https://developer.1password.com/docs/service-accounts/get-started/).
