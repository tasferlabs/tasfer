// The Homebrew formula for the CLI, written from a release's checksum list.
//
//   node scripts/release/homebrew-formula.mjs tasfer-checksums.txt > Formula/tasfer.rb
//
// The Release workflow runs this once a release with CLI builds is live and
// pushes the result to tasferlabs/homebrew-tap, so nobody edits the formula by
// hand. It installs the same archives `install.sh` does; nothing is compiled.
import { readFileSync } from "node:fs";
import { appVersion } from "./app-version.mjs";
import { cliTag } from "./cli-version.mjs";

const [checksumsPath] = process.argv.slice(2);
if (!checksumsPath) {
  console.error("usage: homebrew-formula.mjs <tasfer-checksums.txt>");
  process.exit(1);
}

const version = appVersion();
const checksums = new Map(
  readFileSync(checksumsPath, "utf8")
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields.length === 2)
    .map(([sha256, file]) => [file.replace(/^\*/, ""), sha256]),
);

/** The `url` and `sha256` lines for one platform. */
function source(target) {
  const file = `tasfer-${version}-${target}.tar.gz`;
  const sha256 = checksums.get(file);
  if (!/^[0-9a-f]{64}$/.test(sha256 ?? "")) {
    console.error(`${checksumsPath} has no checksum for ${file}`);
    process.exit(1);
  }
  return `url "https://github.com/tasferlabs/tasfer/releases/download/${cliTag(version)}/${file}"
      sha256 "${sha256}"`;
}

process.stdout.write(`# Written by the Release workflow in tasferlabs/tasfer, and overwritten by the
# next release. To change it, edit scripts/release/homebrew-formula.mjs there.
class Tasfer < Formula
  desc "Keep your Tasfer spaces online on your own machine"
  homepage "https://tasfer.app/docs/app/headless-host"
  # \`brew audit\` calls this redundant on a Mac, but on Linux Homebrew reads the
  # "64" of "arm64" as the version and then never sees an update.
  version "${version}"
  license "AGPL-3.0-or-later"

  on_macos do
    on_arm do
      ${source("darwin-arm64")}
    end
    on_intel do
      ${source("darwin-x64")}
    end
  end

  on_linux do
    on_arm do
      ${source("linux-arm64")}
    end
    on_intel do
      ${source("linux-x64")}
    end
  end

  def install
    # The executable loads node_modules from beside itself, so they stay together.
    libexec.install Dir["*"]
    bin.install_symlink libexec/"tasfer"
  end

  def caveats
    <<~EOS
      Link this machine to your account before starting the service:
        tasfer host invite

      To get new versions by themselves while the service runs:
        tasfer update --auto on
    EOS
  end

  service do
    run [opt_bin/"tasfer", "host"]
    keep_alive successful_exit: false
    log_path var/"log/tasfer.log"
    error_log_path var/"log/tasfer.log"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/tasfer --version")
  end
end
`);
