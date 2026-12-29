"""Private operator helper. Only fixed, verified client workspaces are eligible."""
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from contextlib import ExitStack, contextmanager

CATEGORIES = {"project": "projects", "campaign": "campaigns", "role": "operations"}
AREAS = ["documents", "research", "deliverables", "activity",
         "activity/handoffs", "activity/reviews", "activity/evidence"]
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def require(ok, message):
    if not ok:
        raise ValueError(message)


def location(client):
    home = Path.home()
    base = home / "RUDI/workspaces/clients" / client
    require(Path.cwd() == base and base.resolve(strict=True) == base,
            "Start from the exact registered client workspace.")
    skills = home / ".codex/skills"

    def checked(tool, *args):
        return subprocess.check_output([sys.executable, "-B", skills / tool, *args],
                                       text=True, timeout=55, stderr=subprocess.DEVNULL).strip()

    require(checked("rudi-projects/scripts/organization.py") == "clients/" + client,
            "The active organization does not match this client.")
    mount = checked("client/references/projects/admin_share.py", "Clients")
    require(re.fullmatch(r"/Volumes/Clients(?:-[1-9][0-9]*)?", mount), "Unverified Clients share.")
    root = Path(mount) / client
    require(root.resolve(strict=True) == root and root.stat().st_dev == Path(mount).stat().st_dev,
            "The workspace must exist on the verified Clients share without links.")
    require((root / "workspace").is_dir() and not (root / "workspace").is_symlink(),
            "Existing client workspace required.")
    return root


def info(parent, name):
    try:
        return os.stat(name, dir_fd=parent, follow_symlinks=False)
    except FileNotFoundError:
        return None


def identity(st):
    return [str(st.st_dev), str(st.st_ino)]


@contextmanager
def claim(parent, slug):
    name = slug + ".rudi.json.lock"
    fd = os.open(name, os.O_WRONLY | os.O_EXCL | os.O_CREAT | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    try:
        yield
    finally:
        try:
            current = info(parent, name)
            require(current and os.path.samestat(current, os.fstat(fd)), "Workspace claim changed.")
            os.unlink(name, dir_fd=parent)
        finally:
            os.close(fd)


def link_text(link):
    return json.dumps(link, separators=(",", ":")) + "\n"


def readme(link):
    return ("# " + link["slug"] + "\n\n[Open the hosted " + link["type"] + "](" + link["url"] + ")\n\n"
            "Edit the plan online. Sign-in and membership are required. "
            "Files in this folder stay private and are not uploaded automatically.\n\n"
            "Use documents/ for source files, research/ for findings, deliverables/ for outputs "
            "and activity/ for handoffs, reviews and evidence.\n")


STRUCTURE = """workspace organization organization/objectives organization/brand
organization/brand/guidelines organization/brand/logos organization/brand/templates
organization/brand/messaging organization/people organization/teams organization/business-units
relationship relationship/agreements relationship/meetings relationship/correspondence
relationship/correspondence/drafts relationship/finance managed-ai managed-ai/identity
managed-ai/agents managed-ai/skills managed-ai/automations managed-ai/knowledge
managed-ai/onboarding apps workspace/programs workspace/initiatives workspace/resources
workspace/resources/research workspace/resources/reference workspace/resources/templates
workspace/archive archive""".split()

# Map recognized legacy homes by name. Never walk evidence, open records or infer ownership.
LEGACY = {
    "00-inbox": "retain intake queue", "01-people-organizations": "review profiles and external contacts",
    "02-agreements-scope": "relationship/agreements", "03-relationship-history": "relationship/meetings and correspondence",
    "04-projects-work": "review IDs before assigning an initiative type",
    "05-deliverables": "review owning engagement, initiative or provider",
    "06-finance": "relationship/finance", "07-research": "review initiative or shared research",
    "08-assets": "retain manifest and review brand references", "09-operations": "retain administrative records",
    "90-archive": "retain original archive", "system": "retain existing machine authority",
    "projects": "retain previous projects", "campaigns": "retain previous campaigns",
    "operations": "retain previous operations"
}


def legacy_routes(workspace, slug):
    result = {}
    if info(workspace, slug):
        fd = os.open(slug, DIRECTORY, dir_fd=workspace)
        try:
            require(not info(fd, "initiative.rudi.json") and not info(fd, "hosted.json"),
                    "Review the existing one-level initiative.")
        finally:
            os.close(fd)
    require(not info(workspace, slug + ".rudi.json") and not info(workspace, slug + ".rudi.json.lock"),
            "Conflicting legacy plan or reservation.")
    for name, route in LEGACY.items():
        entry = info(workspace, name)
        if entry is None:
            continue
        require(stat.S_ISDIR(entry.st_mode) and entry.st_dev == os.fstat(workspace).st_dev,
                "Unsafe legacy location.")
        result["workspace/" + name] = route
        if name in (*CATEGORIES.values(), "04-projects-work"):
            fd = os.open(name, DIRECTORY, dir_fd=workspace)
            try:
                require(not any(info(fd, slug + suffix) for suffix in ("", ".rudi.json", ".rudi.json.lock")),
                        "Review the existing initiative with this ID before connecting.")
            finally:
                os.close(fd)
    for name in ("context.md", "interaction-log.md", "decisions.md", "next-steps.md"):
        if info(workspace, name):
            result["workspace/" + name] = "relationship/" + name
    return result


def visit(root, link, write=False):
    slug, category = link["slug"], CATEGORIES[link["type"]]
    leaf = "workspace/initiatives/" + category + "/" + slug
    opened, found, missing = {}, {}, []
    claims = ExitStack()
    device = os.fstat(root).st_dev

    def directory(path, parent, key):
        st = info(parent, key) if parent is not None else None
        if not st:
            missing.append(path + "/")
            if not write:
                return None
            os.mkdir(key, 0o700, dir_fd=parent)
            st = info(parent, key)
        require(stat.S_ISDIR(st.st_mode) and st.st_dev == device and key in os.listdir(parent),
                "Check folder identity, spelling and links.")
        fd = os.open(key, DIRECTORY, dir_fd=parent)
        opened[path] = fd
        require(os.path.samestat(os.fstat(fd), st), "Folder changed during setup.")
        found[path] = identity(st)
        return fd

    def document(parent, key, value):
        st = info(parent, key) if parent is not None else None
        if not st:
            missing.append(leaf + "/" + key)
            if not write:
                return
            flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW
            with os.fdopen(os.open(key, flags, 0o600, dir_fd=parent), "wb") as out:
                out.write(value.encode())
            st = info(parent, key)
        require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and key in os.listdir(parent),
                "Linked or unsafe workspace file.")
        if key == "hosted.json":
            require(st.st_size <= 2048, "Invalid hosted link.")
            with os.fdopen(os.open(key, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent), "rb") as src:
                require(os.path.samestat(os.fstat(src.fileno()), st) and src.read(2049) == value.encode(),
                        "Hosted link conflicts with the approved registration.")
        found[key] = identity(st)

    def tree(path):
        prefix, _, key = path.rpartition("/")
        return directory(path, opened.get(prefix) if prefix else root, key)

    try:
        found["root"] = identity(os.fstat(root))
        require(info(root, "workspace"), "The client's workspace must already exist.")
        for path in STRUCTURE:
            tree(path)
        workspace = opened["workspace"]
        routes = legacy_routes(workspace, slug)
        parent = opened.get("workspace/initiatives")
        if parent is not None:
            require(not any(n.endswith(".rudi.json") for n in os.listdir(parent)) and not info(parent, slug),
                    "Conflicting local plan or legacy folder.")
            require(not info(parent, slug + ".rudi.json.lock"), "Workspace ID reserved or busy.")
        if write:
            claims.enter_context(claim(parent, slug))
        for name in CATEGORIES.values():
            group = tree("workspace/initiatives/" + name)
            if group is None:
                continue
            require(not info(group, slug + ".rudi.json") and not info(group, slug + ".rudi.json.lock"),
                    "Existing plan or reservation in this category.")
            if name != category:
                require(not info(group, slug), "Duplicate ID across categories.")
        if write:
            claims.enter_context(claim(opened["workspace/initiatives/" + category], slug))
        folder = tree(leaf)
        if folder is not None:
            require(not info(folder, "initiative.rudi.json"), "Existing local initiative. Review before connecting.")
            if not info(folder, "hosted.json"):
                require(write and leaf + "/" in missing and not os.listdir(folder),
                        "Existing folder has no authority marker. Review before connecting.")
        document(folder, "hosted.json", link_text(link))
        for area in AREAS:
            tree(leaf + "/" + area)
        document(folder, "README.md", readme(link))
        return {"identity": found, "missing": missing, "folder": leaf, "legacy": routes}
    finally:
        try:
            claims.close()
        finally:
            for fd in opened.values():
                os.close(fd)


def operate(root, link, approved=None):
    fd = os.open(root, DIRECTORY)
    try:
        if approved is None:
            return visit(fd, link)
        require(visit(fd, link) == approved, "Folder plan changed. Review the new plan.")
        if not approved["missing"]:
            return approved
        with claim(fd, link["slug"]):
            before = visit(fd, link)
            require(before == approved, "Folder plan changed. Review the new plan.")
            visit(fd, link, write=True)
            after = visit(fd, link)
            require(not after["missing"] and os.path.samestat(os.fstat(fd), root.stat()),
                    "Recheck incomplete workspace setup.")
            return after
    finally:
        os.close(fd)


def main():
    data = json.load(sys.stdin)
    link = data["link"]
    client, slug = link["client"], link["slug"]
    require(all(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", key) for key in (client, slug)) and
            2 <= len(client) <= 47 and 2 <= len(slug) <= 64 and link["type"] in ("campaign", "project")
            and link["version"] == 1 and re.fullmatch("[0-9a-f]{64}", link["registration"])
            and list(link) == ["version", "client", "slug", "type", "registration", "url"]
            and link["url"] == "https://" + client + ".learnrudi.com/projects/" + slug,
            "Invalid workspace link.")
    print(json.dumps(operate(location(client), link, data.get("approved"))))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        reason = str(error) if type(error) is ValueError else "Check the active client, share permissions and existing files."
        print(json.dumps({"error": reason}))
        sys.exit(1)
