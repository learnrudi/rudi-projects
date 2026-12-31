"""Archive or restore one reviewed, instructions-only local initiative entry.

The operator verifies hosted status, consumers and permission separately.
No host configuration, chat, repository or business record is edited here.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import stat
import uuid


def require(ok, message):
    if not ok:
        raise ValueError(message)


def check_directory(path):
    require(path.is_dir() and path.resolve(strict=True) == path and
            path.stat().st_uid == os.getuid(), "Expected a physical, owned directory")


def notice(initiative, year, successor):
    lines = ["# Archived initiative", "", f"Archived in {year}. Initiative ID `{initiative}`.",
             "This local entry preserves historical chat access. Keep it read-only.",
             "Do not start work, run automations or update records from this directory.",
             "The original instructions in AGENTS.original.md are historical only."]
    if successor:
        lines.append(f"Continue in the verified successor initiative `{successor}` from its own workspace.")
    return ("\n".join(lines) + "\n").encode()


def redirect(archive, marker):
    relative = archive.relative_to(archive.parents[2])
    return marker + f"Archived entry: `{relative}` under the parent directory.\n".encode()


def guide_bytes(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and
            info.st_nlink == 1 and info.st_size <= 65536, "Unexpected instruction file")
    return path.read_bytes()


def preview(entry, initiative, year, successor=None, restore=False):
    require(entry.is_absolute() and entry.name not in ("", "_Archived") and
            "_Archived" not in entry.parts, "Use the original absolute path")
    require(re.fullmatch(r"20[0-9]{2}", year), "Expected archive year")
    require(str(uuid.UUID(initiative)) == initiative, "Expected initiative UUID")
    if successor:
        require(str(uuid.UUID(successor)) == successor and successor != initiative, "Invalid successor")
    root = entry.parent
    check_directory(root)
    require(not any(os.path.lexists(p / ".git") for p in [root, *root.parents]),
            "Do not move a Git workspace")
    archive = root / "_Archived" / year / entry.name
    for parent in [archive.parent.parent, archive.parent]:
        if os.path.lexists(parent):
            check_directory(parent)
    source = archive if restore else entry
    check_directory(source)
    names = {file.name for file in source.iterdir()}
    guide = source / "AGENTS.md"
    marker = notice(initiative, year, successor)
    if restore:
        check_directory(entry)
        require({file.name for file in entry.iterdir()} == {"AGENTS.md"} and
                guide_bytes(entry / "AGENTS.md") == redirect(archive, marker),
                "Original path changed. Review manually")
        require(names == {"AGENTS.md", "AGENTS.original.md"} and guide_bytes(guide) == marker,
                "Archive changed. Review manually")
        guide = source / "AGENTS.original.md"
    else:
        require(names == {"AGENTS.md"}, "Only an instructions-only entry can move")
        require(not os.path.lexists(archive), "Archive path already in use")
    original = guide_bytes(guide)
    ids = re.findall(r"^- Initiative ID `([^`]+)`$", original.decode(), re.M)
    require(ids == [initiative], "Check the exact initiative ID")
    identity = source.stat()
    digest = hashlib.sha256(original).hexdigest()
    approval = hashlib.sha256(repr((str(entry), year, restore, successor, initiative, digest,
                                    identity.st_dev, identity.st_ino)).encode()).hexdigest()
    return archive, digest, approval


def apply(entry, initiative, year, successor, restore, expected):
    archive, digest, approval = preview(entry, initiative, year, successor, restore)
    require(expected == approval, "Review the current preview before applying")
    if restore:
        # Keep the saved host root physical, replacing only verified notices.
        (archive / "AGENTS.original.md").replace(entry / "AGENTS.md")
        require(hashlib.sha256(guide_bytes(entry / "AGENTS.md")).hexdigest() == digest,
                "Restored instructions changed")
        (archive / "AGENTS.md").unlink()
        archive.rmdir()
        return
    for parent in [archive.parent.parent, archive.parent]:
        parent.mkdir(mode=0o700, exist_ok=True)
        check_directory(parent)
    require(preview(entry, initiative, year, successor)[2] == expected, "Entry changed")
    archive.mkdir(mode=0o700)
    entry.rename(archive)
    try:
        (archive / "AGENTS.md").rename(archive / "AGENTS.original.md")
        with (archive / "AGENTS.md").open("xb") as out:
            out.write(notice(initiative, year, successor))
        # A Codex sandbox cannot start with a symlinked writable root.
        entry.mkdir(mode=0o700)
        with (entry / "AGENTS.md").open("xb") as out:
            out.write(redirect(archive, notice(initiative, year, successor)))
    except OSError:
        if not os.path.lexists(entry):
            if (archive / "AGENTS.original.md").exists():
                (archive / "AGENTS.original.md").replace(archive / "AGENTS.md")
            archive.rename(entry)
        raise
    require(preview(entry, initiative, year, successor, True)[1] == digest, "Verify the archive")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("entry", type=Path)
    parser.add_argument("initiative")
    parser.add_argument("year")
    parser.add_argument("--successor")
    parser.add_argument("--restore", action="store_true")
    parser.add_argument("--apply", metavar="REVIEWED_DIGEST")
    args = parser.parse_args()
    values = (args.entry, args.initiative, args.year, args.successor, args.restore)
    archive, digest, approval = preview(*values)
    print("Archive", archive)
    print("Original SHA-256", digest)
    if args.apply:
        apply(*values, args.apply)
        print("Restored" if args.restore else "Archived and verified the historical entry")
    else:
        print("Restore preview" if args.restore else "Archive preview", approval)


if __name__ == "__main__":
    main()
