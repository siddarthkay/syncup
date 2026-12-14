{
  description = "SyncUp dev environment";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/f4a03c008967841f2a0b3cb7c436fc6fc31671f6";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        lib = nixpkgs.lib;

        # F-Droid builds the app in this shell and publishes it only if the
        # result is identical to the APK CI built without nix. Gradle and Go
        # both leave their version in the APK, so neither is written here:
        # they are read from the files CI uses.
        # `pin` returns the regex groups of the first line that matches.
        pin = file: regex:
          let
            hits = builtins.filter (m: m != null)
              (map (builtins.match regex) (lib.splitString "\n" (builtins.readFile file)));
          in
          if hits == [ ]
          then throw "flake.nix: no line in ${baseNameOf file} matches ${regex}"
          else builtins.head hits;

        # Gradle: the wrapper's distribution, same checksum. F-Droid deletes
        # gradlew from the source tree, so its build needs a gradle on PATH.
        gradleWrapper = ./mobile-app/android/gradle/wrapper/gradle-wrapper.properties;
        gradleVersion = builtins.head (pin gradleWrapper "distributionUrl=.*/gradle-(.+)-bin\\.zip");
        gradleSha256 = builtins.head (pin gradleWrapper "distributionSha256Sum=([0-9a-f]+)");

        # Go: the app must be compiled by the upstream release named in
        # backend/go.mod (backend/Makefile exports it as GOTOOLCHAIN), never by
        # nixpkgs' own build. nixpkgs patches the standard library, and the
        # /nix/store paths of mailcap and iana-etc then end up in libgojni.so.
        # So the go in this shell is only a launcher, and it has to be a
        # different release from the pinned one: go downloads and runs the
        # pinned toolchain only when the two differ. Take nixpkgs' default go,
        # or the minor before it when the default happens to be the pin.
        pinnedGo = builtins.head (pin ./backend/go.mod "toolchain go([0-9.]+)");
        goLauncher =
          let
            previous = "go_1_${toString (lib.toInt (lib.versions.minor pkgs.go.version) - 1)}";
          in
          if pkgs.go.version != pinnedGo then pkgs.go else pkgs.${previous};

        # Node and Java: the majors in .tool-versions, which CI's setup-node
        # and setup-java read as well.
        nodeAttr = "nodejs_${builtins.head (pin ./.tool-versions "nodejs[[:space:]]+([0-9]+).*")}";
        jdkAttr = "jdk${builtins.head (pin ./.tool-versions "java[[:space:]]+[a-z]*-?([0-9]+).*")}";

        gradleOverlay = final: prev: {
          gradle = final.stdenv.mkDerivation {
            pname = "gradle";
            version = gradleVersion;
            src = final.fetchurl {
              url = "https://services.gradle.org/distributions/gradle-${gradleVersion}-bin.zip";
              sha256 = gradleSha256;
            };
            nativeBuildInputs = [ final.unzip final.makeWrapper ];
            dontBuild = true;
            installPhase = ''
              mkdir -p $out/libexec/gradle
              cp -r . $out/libexec/gradle/
              mkdir -p $out/bin
              makeWrapper $out/libexec/gradle/bin/gradle $out/bin/gradle \
                --set JAVA_HOME ${final.${jdkAttr}.home}
            '';
          };
        };

        pkgs = import nixpkgs {
          inherit system;
          config.allowUnfree = true;
          overlays = [ gradleOverlay ];
        };

        patchNodeModules =
          let
            pythonEnv = pkgs.python3.withPackages (_:
              pkgs.fdroidserver.propagatedBuildInputs);
            sitePkgs = "${pkgs.fdroidserver}/lib/python${pkgs.python3.pythonVersion}/site-packages";
          in
          pkgs.writeShellApplication {
            name = "patch-node-modules";
            text = ''
              export PYTHONPATH="${sitePkgs}:''${PYTHONPATH:-}"
              exec ${pythonEnv}/bin/python3 ${./nix/patch-node-modules.py} "$@"
            '';
          };
      in
      {
        packages.patch-node-modules = patchNodeModules;

        devShells.default = pkgs.mkShellNoCC {
          buildInputs = with pkgs; [
            goLauncher
            gotools

            # Node
            pkgs.${nodeAttr}
            corepack

            # Java (Android builds)
            pkgs.${jdkAttr}
            gradle

            # F-Droid source-tree prep (called from the F-Droid build).
            patchNodeModules

            # Utilities
            git
            gnumake
            watchman
          ] ++ pkgs.lib.optionals pkgs.stdenv.isDarwin [
            # iOS (darwin-only)
            cocoapods
            xcbeautify
            fastlane
            jq
          ] ++ pkgs.lib.optionals pkgs.stdenv.isLinux [
            # macOS provides clang via Xcode; on Linux we need a C
            # compiler for cgo (gomobile, etc.)
            gcc
          ];

          shellHook = ''
            export JAVA_HOME=${pkgs.${jdkAttr}.home}
            export PATH="$JAVA_HOME/bin:$PATH"

            export GOPATH="$HOME/gopath"
            export PATH="$GOPATH/bin:$PATH"

            # Corepack writes shims; point it somewhere writable (nix store is read-only).
            # Limit to yarn so corepack doesn't shadow npm/npx with shims that point at
            # nodejs-slim (corepack's bundled runtime, which doesn't ship npm).
            export COREPACK_HOME="''${COREPACK_HOME:-$HOME/.cache/corepack}"
            mkdir -p "$COREPACK_HOME/bin"
            corepack enable --install-directory "$COREPACK_HOME/bin" yarn 2>/dev/null || true
            export PATH="$COREPACK_HOME/bin:$PATH"

            ${pkgs.lib.optionalString pkgs.stdenv.isDarwin ''
              # macOS only: https://github.com/facebook/react-native/issues/42112
              export PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
            ''}

            # Expose Xcode toolchain so gomobile / xcodebuild can find SDKs.
            if [ -z "$DEVELOPER_DIR" ] && [ -d /Applications/Xcode.app ]; then
              export DEVELOPER_DIR="/Applications/Xcode.app/Contents/Developer"
            fi

            # Banner goes to stderr so that anything capturing stdout
            # (e.g. `OUT=$(make appdrop-upload)` parsing CLI JSON output)
            # doesn't get polluted by these informational lines.
            >&2 echo ""
            >&2 echo "SyncUp dev shell"
            >&2 echo "  go:   $(go version | cut -d' ' -f3) (launcher; builds run go${pinnedGo} from backend/go.mod)"
            >&2 echo "  node: $(node --version)"
            >&2 echo "  java: $(java -version 2>&1 | head -1)"
            >&2 echo ""
            >&2 echo "Notes:"
            >&2 echo "  - Xcode must be installed via the App Store (not available in Nix)"
            >&2 echo "  - Android SDK/NDK: install via Android Studio or sdkmanager"
            >&2 echo "  - Run 'make setup' to install gomobile"
            echo ""
          '';
        };
      });
}
