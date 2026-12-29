#!/usr/bin/env bash
# Build before changing the current release. Keep toolchains out of the web root.
set -euo pipefail
cache=${KELVORIAN_RUST_CACHE:-/opt/kelvorian/.rust}
mkdir -p "$cache"
chmod 700 "$cache"
ready() {
  command -v cargo >/dev/null && command -v rustc >/dev/null &&
    dpkg --compare-versions "$(rustc --version | cut -d' ' -f2)" ge 1.90
}
if ! ready; then
  export CARGO_HOME="$cache/cargo" RUSTUP_HOME="$cache/rustup"
  export PATH="$CARGO_HOME/bin:$PATH"
  if ! ready; then
    case "$(uname -m)" in
      x86_64|aarch64) arch=$(uname -m) ;;
      *) echo 'Установите Rust 1.90 или новее и Cargo.' >&2; exit 1 ;;
    esac
    url="https://static.rust-lang.org/rustup/dist/$arch-unknown-linux-gnu/rustup-init"
    (
      cd "$cache"
      curl --proto '=https' --fail --silent --show-error --retry 3 "$url" -o rustup-init
      curl --proto '=https' --fail --silent --show-error --retry 3 "$url.sha256" -o rustup-init.sha256
      sha256sum --check rustup-init.sha256
      chmod 700 rustup-init
      ./rustup-init -y --no-modify-path --profile minimal --default-toolchain stable
    )
  fi
fi
export CARGO_TARGET_DIR="$cache/target"
cargo build --manifest-path rust/Cargo.toml --release --locked --bins --jobs "${CARGO_BUILD_JOBS:-1}"
install -d bin
for name in kelvorian-api kelvorian-bot; do
  install -m 755 "$CARGO_TARGET_DIR/release/$name" "bin/$name"
done
