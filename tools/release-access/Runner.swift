// Compile together with exactly one application's reviewed ReleaseProfile.
// A caller selects a named operation. No caller-supplied program, reference,
// vault, token, environment or destination is accepted.
import Foundation
import Security

private func stop(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("Release access: " + message + "\n").utf8))
    exit(1)
}

private let home = String(cString: getpwuid(getuid()).pointee.pw_dir)
private let root = home + "/" + ReleaseProfile.checkout
private let directory = home + "/.rudi/release-access/" + ReleaseProfile.id
private let op = URL(fileURLWithPath: "/opt/homebrew/bin/op").resolvingSymlinksInPath().path
private let environment = [
    "HOME": home, "USER": NSUserName(), "LOGNAME": NSUserName(), "LANG": "en_US.UTF-8",
    "PATH": home + "/.rudi/bins:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    "TMPDIR": NSTemporaryDirectory(), "OP_CACHE": "false"
]

private func process(_ program: String, _ args: [String], _ env: [String:String]) -> Process {
    let child = Process()
    child.executableURL = URL(fileURLWithPath: program)
    child.currentDirectoryURL = URL(fileURLWithPath: root)
    child.environment = env
    child.arguments = args
    return child
}

// Contain bootstrap output in memory. Never include command output in errors.
private func capture(_ child: Process, _ failure: String) -> Data {
    let pipe = Pipe()
    child.standardOutput = pipe
    child.standardError = FileHandle.nullDevice
    child.standardInput = FileHandle.nullDevice
    do { try child.run() } catch { stop(failure) }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    child.waitUntilExit()
    guard child.terminationStatus == 0 else { stop(failure) }
    return data
}

private let key: [String:Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.learnrudi.release." + ReleaseProfile.id,
    kSecAttrAccount as String: "1Password service account"
]
private let pending = Data("pending".utf8)

private func lookup() -> Data? {
    var query = key
    query[kSecReturnData as String] = true
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = value as? Data else {
        stop("Unlock this Mac's login Keychain and check the installed runner.")
    }
    return data
}

private func enroll() {
    // Confirm a working app-bound Keychain item before creating a remote account.
    if lookup() == nil {
        var item = key
        item[kSecValueData as String] = pending
        item[kSecAttrLabel as String] = ReleaseProfile.name + " · 1Password service"
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
            stop("Could not initialize login Keychain. No account created.")
        }
    }
    guard lookup() == pending else { stop("Already enrolled. Refusing to replace the existing service.") }
    let vault = ReleaseProfile.vault
    let check = capture(process(op, ["vault", "get", vault, "--format=json"], environment),
                        "Check the dedicated vault and authorize the one-time setup.")
    guard let result = try? JSONSerialization.jsonObject(with: check) as? [String:Any],
          result["name"] as? String == vault, let id = result["id"] as? String, !id.isEmpty else {
        stop("Check the exact dedicated vault.")
    }
    let token = capture(process(op, ["service-account", "create", ReleaseProfile.name,
                                     "--vault", id + ":read_items", "--raw"], environment),
                        "Service account creation unconfirmed. Check 1Password before retrying.")
    let update = [kSecValueData as String: token] as CFDictionary
    guard !token.isEmpty, SecItemUpdate(key as CFDictionary, update) == errSecSuccess, lookup() == token else {
        stop("Keychain save unconfirmed. Check and revoke the new account before retrying.")
    }
    print("Service enrolled with read_items on one vault. Login Keychain readback passed.")
}

private func trustedCheckout() {
    func git(_ args: [String]) -> String {
        let data = capture(process("/usr/bin/git", args, environment), "Cannot verify release source.")
        return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    guard git(["rev-parse","--show-toplevel"]) == root,
          git(["branch","--show-current"]) == "main",
          git(["rev-parse","HEAD"]) == git(["rev-parse","origin/main"]),
          git(["status","--porcelain"]).isEmpty else {
        stop("Use the clean accepted main checkout for automated releases.")
    }
}

@main
struct ReleaseRunner {
    static func main() {
        let args = CommandLine.arguments
        guard args.count == 2 else { stop("Expected one named action.") }
        let mode = args[1]
        guard let executable = Bundle.main.executableURL?.resolvingSymlinksInPath().path,
              executable == directory + "/runner", getuid() == geteuid() else {
            stop("Use the installed per-application runner.")
        }
        let requirement = #"anchor apple generic and identifier "com.1password.op" and certificate leaf[subject.OU] = "2BUA8C4S2C""#
        _ = capture(process("/usr/bin/codesign", ["-v", "-R=" + requirement, op], environment),
                    "Cannot verify the 1Password CLI signature.")
        if mode == "--enroll" { enroll(); return }
        let script = ReleaseProfile.scripts[mode]
        guard mode == "--status" || script != nil else { stop("Action not enabled for this service.") }
        guard let data = lookup(), data != pending,
              let value = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !value.isEmpty else { stop("Service credential unavailable.") }
        var env = environment
        env["OP_SERVICE_ACCOUNT_TOKEN"] = value
        if mode == "--status" {
            let identity = capture(process(op, ["user","get","--me","--format=json"], env),
                                   "Service authentication failed.")
            guard let user = try? JSONSerialization.jsonObject(with: identity) as? [String:Any],
                  user["type"] as? String == "SERVICE_ACCOUNT", user["state"] as? String == "ACTIVE" else {
                stop("Could not verify the service identity.")
            }
            print("Active 1Password service account verified.")
            return
        }
        guard let script else { stop("Missing operation.") }
        trustedCheckout()
        env[ReleaseProfile.variable] = "op://" + ReleaseProfile.vault + "/" + ReleaseProfile.field
        env["RUDI_RELEASE_SERVICE"] = ReleaseProfile.id
        let launch = ["run","--","/usr/bin/env","-u","OP_SERVICE_ACCOUNT_TOKEN",
                      home + "/.rudi/bins/node","--dns-result-order=ipv4first",root + "/" + script,mode]
        let child = process(op, launch, env)
        do { try child.run() } catch { stop("Could not run the 1Password CLI.") }
        child.waitUntilExit()
        exit(child.terminationStatus)
    }
}
