// The only Projects operations available to the unattended service.
// Access provisioning, guest setup and policy edits require the human operator.
enum ReleaseProfile {
    static let id = "rudi-projects"
    static let name = "RUDI Projects Releases"
    static let vault = "RUDI Projects Automation"
    static let field = "Cloudflare Access Reader/credential"
    static let variable = "PROJECTS_ACCESS_TOKEN"
    static let checkout = "RUDI/products/operator-tools/rudi-workspace-dev"
    static let scripts: [String:String] = {
        var actions: [String:String] = [:]
        for mode in ["--verify","--access-inventory","--plan-base","--publish-base",
                     "--plan-release","--publish","--deploy-workspace","--deploy-activity",
                     "--plan-base-invites","--publish-base-invites",
                     "--plan-workspace-membership","--register-workspace-membership"] {
            actions[mode] = "cloudflare/operator.mjs"
        }
        for mode in ["--plan-portfolio","--publish-portfolio","--plan-portal-project","--add-portal-project"] {
            actions[mode] = "cloudflare/portal-operator.mjs"
        }
        return actions
    }()
}
