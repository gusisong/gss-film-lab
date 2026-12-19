#!/usr/bin/env bash
set -euo pipefail

# Idempotent Samba fix for mac-server (Fedora):
# 1. Ensures /home/gusisong/film-lab-data/vault exists with gusisong:gusisong 2775.
# 2. Adds Apple/iOS vfs_fruit compatibility options to [global].
# 3. Ensures [RawFiles] has `force user = gusisong`.
# 4. Adds writable [FilmLab_Vault] share.
# 5. Leaves [SanDisk_1TB] and [PT_Data] untouched (read-only).

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Please run as root: sudo bash $0" >&2
  exit 1
fi

VAULT_DIR="/home/gusisong/film-lab-data/vault"
SMB_CONF="/etc/samba/smb.conf"
OWNER_USER="gusisong"

mkdir -p "$VAULT_DIR"
chown "${OWNER_USER}:${OWNER_USER}" "$VAULT_DIR"
chmod 2775 "$VAULT_DIR"

if [[ ! -f "$SMB_CONF" ]]; then
  echo "Error: $SMB_CONF not found." >&2
  exit 1
fi

BACKUP_PATH="${SMB_CONF}.bak.$(date +%Y%m%d-%H%M%S)"
cp -a "$SMB_CONF" "$BACKUP_PATH"
echo "Backed up $SMB_CONF -> $BACKUP_PATH"

python3 - "$SMB_CONF" "$VAULT_DIR" "$OWNER_USER" <<'PY'
import re
import sys
from pathlib import Path

conf_path = Path(sys.argv[1])
vault_dir = sys.argv[2]
owner = sys.argv[3]

text = conf_path.read_text(encoding="utf-8")

# Split into (header_or_preamble, body) sections while preserving formatting.
section_re = re.compile(r"^\[([^\]]+)\]\s*$", re.MULTILINE)
matches = list(section_re.finditer(text))

if not matches:
    raise SystemExit("No INI sections found in smb.conf")

preamble = text[: matches[0].start()]
sections: list[tuple[str, str]] = []
for i, m in enumerate(matches):
    name = m.group(1).strip()
    start = m.end()
    end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
    sections.append((name, text[start:end]))

fruit_block = [
    ("vfs objects", "fruit streams_xattr"),
    ("fruit:metadata", "stream"),
    ("fruit:model", "MacSamba"),
    ("fruit:posix_rename", "yes"),
    ("fruit:veto_appledouble", "no"),
    ("fruit:nfs_aces", "no"),
    ("fruit:wipe_intentionally_left_blank_rfork", "yes"),
    ("fruit:delete_empty_adfiles", "yes"),
]

def has_key(body: str, key: str) -> bool:
    pat = re.compile(rf"^\s*{re.escape(key)}\s*=", re.IGNORECASE | re.MULTILINE)
    return bool(pat.search(body))

new_sections: list[tuple[str, str]] = []
found_vault = False

for name, body in sections:
    lname = name.lower()
    if lname == "global":
        additions = []
        for k, v in fruit_block:
            if not has_key(body, k):
                additions.append(f"\t{k} = {v}")
        if additions:
            sep = "" if body.endswith("\n") else "\n"
            body = body.rstrip("\n") + "\n\n\t# Apple/iOS SMB compatibility (Film Lab)\n" + "\n".join(additions) + "\n\n"
        new_sections.append((name, body))
    elif lname == "rawfiles":
        if not has_key(body, "force user"):
            body = body.rstrip("\n") + f"\n\tforce user = {owner}\n\n"
        new_sections.append((name, body))
    elif lname == "filmlab_vault":
        found_vault = True
        new_sections.append((name, body))
    else:
        # Leave [SanDisk_1TB], [PT_Data], and all other shares untouched.
        new_sections.append((name, body))

if not found_vault:
    vault_section = (
        "\n"
        "\tcomment = Film Lab Travel DNG Vault\n"
        f"\tpath = {vault_dir}\n"
        f"\tvalid users = {owner}\n"
        f"\tforce user = {owner}\n"
        "\tbrowseable = yes\n"
        "\tread only = no\n"
        "\twritable = yes\n"
        "\tcreate mask = 0664\n"
        "\tdirectory mask = 0775\n"
    )
    new_sections.append(("FilmLab_Vault", vault_section))

out = preamble
for name, body in new_sections:
    out += f"[{name}]{body}"

conf_path.write_text(out, encoding="utf-8")
PY

echo "Validating smb.conf with testparm..."
testparm -s >/dev/null

echo "Restarting smb and nmb..."
systemctl restart smb nmb
echo "Done. Shares ready: [FilmLab_Vault] (rw) and [RawFiles] (with vfs_fruit)."
