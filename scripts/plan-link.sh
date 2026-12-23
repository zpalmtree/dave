#!/usr/bin/env bash
# Run via systemd --user. Both ends are filesystem sockets in private 0700 folders.
set -euo pipefail
umask 077
local_socket="${RUNTIME_DIRECTORY:?Missing systemd runtime directory}/worker.sock"
host="${DAVE_PLAN_SSH_HOST:-dave}"
[[ "$host" =~ ^[[:alnum:]][[:alnum:]_.@-]*$ ]] || exit 2
ssh_options=(-o BatchMode=yes -o ConnectTimeout=12 -o ClearAllForwardings=no -o ForwardAgent=no -T)
remote_socket="$(ssh "${ssh_options[@]}" "$host" python3 - <<'PY'
import os, socket, stat
from pathlib import Path
folder=Path.home()/'.config/dave-plan'
folder.mkdir(mode=0o700, parents=True, exist_ok=True)
st=folder.lstat()
if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
    raise SystemExit('Expected a private dave-plan folder.')
path=folder/'worker.sock'
# OpenSSH can leave an orphaned forward when the workstation disconnects.
if os.path.lexists(path):
    st=path.lstat()
    if not stat.S_ISSOCK(st.st_mode) or st.st_uid != os.getuid(): raise SystemExit('Unexpected socket path.')
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(3)
        try: s.connect(str(path))
        except ConnectionRefusedError: path.unlink()
        else: raise SystemExit('A plan worker is already connected.')
print(path)
PY
)"
[[ "$remote_socket" =~ ^/[[:alnum:]/._-]+/dave-plan/worker\.sock$ ]] || exit 2
node scripts/plan-worker.mjs "$local_socket" &
worker=$!
trap 'kill "$worker" "${link:-}" 2>/dev/null || true' EXIT
for _ in {1..100}; do
    if [[ -S "$local_socket" ]]; then break; fi
    kill -0 "$worker"
    sleep 0.1
done
[[ -S "$local_socket" ]] || exit 1
ssh "${ssh_options[@]}" -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -R "$remote_socket:$local_socket" "$host" &
link=$!
wait -n "$worker" "$link"
