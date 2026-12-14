#!/usr/bin/env bash
#
# Builds one SyncUp version the way F-Droid builds it, and compares the result
# with a signed APK the way F-Droid compares it with the release APK.
#
# It runs as root inside F-Droid's own build image and follows the
# "fdroid build" job of fdroiddata's .gitlab-ci.yml, so a pass here is the
# pass their pipeline will give. The fdroid.yml workflow runs it. To run it by
# hand (about 35 minutes on an Apple Silicon Mac, where the runs so far also
# passed -e NIX_CONFIG='filter-syscalls = false' for nix under emulation):
#
#   docker run --rm --platform linux/amd64 \
#     -e REPRO_VERSION_NAME=1.2.0 \
#     -e REPRO_VERSION_CODE=29960000 \
#     -e REPRO_COMMIT=<full commit id of the tag> \
#     -e REPRO_REFERENCE=/reference/syncup-1.2.0-arm64-v8a.apk \
#     -v "$PWD/scripts/fdroid-repro.sh:/fdroid-repro.sh:ro" \
#     -v "$PWD/reference:/reference:ro" \
#     -v "$PWD/out:/out" \
#     registry.gitlab.com/fdroid/fdroidserver:buildserver-trixie \
#     bash /fdroid-repro.sh
#
# Input, from the environment:
#   REPRO_VERSION_NAME   versionName, the tag without its "v"
#   REPRO_VERSION_CODE   versionCode of the release APK
#   REPRO_COMMIT         commit to build
#   REPRO_REFERENCE      signed APK to compare with; leave it out to only build
#   REPRO_METADATA_URL   recipe to use instead of the one on fdroiddata master
#
# Output, in /out:
#   com.siddarthkay.syncup_<versionCode>.apk   F-Droid's build (debug key)
#   metadata.yml                               the recipe that was built
#   result                                     reproducible, different, built or error
#   diff.txt                                   F-Droid's report, when different
#
# Exit status: 0 for reproducible or built, 1 for different, anything else
# means the build itself failed.

set -euo pipefail

appid=com.siddarthkay.syncup
name=${REPRO_VERSION_NAME:?}
code=${REPRO_VERSION_CODE:?}
commit=${REPRO_COMMIT:?}
reference=${REPRO_REFERENCE:-}
out=${REPRO_OUT:-/out}
metadata_url=${REPRO_METADATA_URL:-https://gitlab.com/fdroid/fdroiddata/-/raw/master/metadata/$appid.yml}

if [ "$(id -u)" != 0 ]; then
  echo "fdroid-repro.sh runs as root inside F-Droid's build image" >&2
  exit 2
fi
if [ -n "$reference" ] && [ ! -f "$reference" ]; then
  echo "reference APK not found: $reference" >&2
  exit 2
fi

mkdir -p "$out"
echo error > "$out/result"

# --- the environment of fdroiddata's "fdroid build" job ----------------------

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y dist-upgrade

set +u
# shellcheck disable=SC1091
[ -n "$fdroidserver" ] || source /etc/profile.d/bsenv.sh
set -u
: "${fdroidserver:?}" "${home_vagrant:?}"

sdkmanager "platform-tools" "build-tools;31.0.0"

# F-Droid's pipeline runs the tip of fdroidserver master.
rm -rf "$fdroidserver"
git clone --depth 1 https://gitlab.com/fdroid/fdroidserver.git "$fdroidserver"
export PATH="$fdroidserver:$PATH"
export PYTHONPATH="$fdroidserver:$fdroidserver/examples"
export PYTHONUNBUFFERED=true

cd "$home_vagrant"
mkdir -p logs tmp unsigned metadata build .android .gradle

# --- the recipe --------------------------------------------------------------

curl -fsSL --retry 3 -o "metadata/$appid.yml" "$metadata_url"

python3 - "metadata/$appid.yml" "$name" "$code" "$commit" <<'PY'
import copy
import sys

from ruamel.yaml import YAML

path, name, code, commit = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]

yaml = YAML()
yaml.preserve_quotes = True
yaml.width = 4096
with open(path) as f:
    data = yaml.load(f)

builds = data['Builds']
entry = next((b for b in builds if int(b['versionCode']) == code), None)
if entry is None:
    # What F-Droid's update bot does for a new release: the newest build
    # entry again, with the new version and commit.
    template = builds[-1]
    entry = copy.deepcopy(template)
    entry['versionName'] = name
    entry['versionCode'] = code
    entry['commit'] = commit
    builds.append(entry)
    print(f"recipe: copied from {template['versionName']} for {name} ({code}) at {commit}")
else:
    print(f"recipe: fdroiddata already has {entry['versionName']} ({code}) at {entry['commit']}")
    if str(entry['commit']) != commit:
        print(
            f"warning: fdroiddata builds {entry['commit']}, not {commit}; "
            "building what fdroiddata says",
            file=sys.stderr,
        )

# fdroid fetches Binaries itself, over https, from the published release. The
# APK to compare with may be a draft, so the comparison is made at the end of
# this script instead, with the function fdroid build uses.
data.pop('Binaries', None)

with open(path, 'w') as f:
    yaml.dump(data, f)
PY

cp "metadata/$appid.yml" "$out/metadata.yml"

# --- the build ---------------------------------------------------------------

chown -R vagrant "$home_vagrant"
sysctl fs.inotify.max_user_watches=524288 || true

export GRADLE_USER_HOME="$home_vagrant/.gradle"

# fdroid build --on-server runs the recipe's sudo commands and then removes
# sudo, so it has to be there first.
apt-get install -y sudo openjdk-21-jdk-headless
update-alternatives --set java /usr/lib/jvm/java-21-openjdk-amd64/bin/java

fdroid=(
  sudo --preserve-env --user vagrant
  env "PATH=$fdroidserver:$(sudo --user vagrant -i printenv PATH)"
  env "PYTHONPATH=$fdroidserver:$fdroidserver/examples"
  env PYTHONUNBUFFERED=true
  env "TERM=${TERM:-dumb}"
  env "HOME=$home_vagrant"
  fdroid
)

# F-Droid's job unsets CI for the build; some tools change what they do when
# it is set.
unset CI

"${fdroid[@]}" build --verbose --test --refresh-scanner --on-server --no-tarball "$appid:$code"

built="$home_vagrant/tmp/${appid}_${code}.apk"
if [ ! -f "$built" ]; then
  echo "fdroid build left no $built" >&2
  exit 3
fi
cp "$built" "$out/"
(cd "$out" && sha256sum "${appid}_${code}.apk" | tee sha256)

if [ -z "$reference" ]; then
  echo built > "$out/result"
  exit 0
fi

# --- the comparison ----------------------------------------------------------

# The checks fdroid build makes after it has downloaded Binaries: v2 signature
# on the reference, the reference's signature copied onto the fresh build has
# to verify, and the signing key has to be an allowed one.
if python3 - "$reference" "$built" "metadata/$appid.yml" "$out/diff.txt" <<'PY'
import logging
import sys
import tempfile

from ruamel.yaml import YAML

from fdroidserver import common

reference, built, metadata, report = sys.argv[1:5]

logging.basicConfig(format='%(levelname)s: %(message)s', level=logging.INFO)
common.read_config()

problem = None
if common.apkfile_is_v1_signed_only(reference):
    problem = 'reference APK has only a v1 signature; F-Droid requires v2 or newer'
else:
    with tempfile.TemporaryDirectory() as tmp:
        problem = common.verify_apks(reference, built, tmp)

if not problem:
    with open(metadata) as f:
        allowed = YAML(typ='safe').load(f).get('AllowedAPKSigningKeys') or []
    if isinstance(allowed, str):
        allowed = [allowed]
    signer = common.apk_signer_fingerprint(reference)
    if signer is None:
        problem = 'reference APK has no signature'
    elif allowed and signer not in allowed:
        problem = f'reference APK is signed with {signer} instead of with {allowed}'
    else:
        print(f'reference APK has allowed signer {signer}')

if problem:
    with open(report, 'w') as f:
        f.write(problem + '\n')
    print('compared built binary to supplied reference binary but failed')
    print(problem)
    sys.exit(1)

print('compared built binary to supplied reference binary successfully')
PY
then
  echo reproducible > "$out/result"
else
  echo different > "$out/result"
  exit 1
fi
