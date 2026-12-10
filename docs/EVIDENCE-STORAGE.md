# Generated evidence storage

Store new screenshot runs, survey galleries and generated reports as **GitHub
Release assets**, outside the Git object database. Keep runtime assets and reviewed
Playwright baselines in Git. Existing `track-survey-assets` PRs and pinned links
remain supported; do not rewrite or delete their history as part of this workflow.

## Preserve an existing CI artifact

Use **Actions → Archive evidence → Run workflow**. Supply the completed capture's
run ID, a short label such as `monza-survey`, and either its artifact ID or its
exact artifact name. If multiple artifacts in the run have the same name, use
the numeric ID of the one you reviewed. If you provide both, they must match. Once this
workflow has merged into the default branch, it can also be dispatched with the lines below. They are for
Bryce's own shell: an agent dispatches through the GitHub MCP `actions_run_trigger` (never `gh workflow run`: a gh write is recorded as Bryce's own act and `bash-guard.sh` refuses it).

```sh
gh workflow run archive-evidence.yml --repo brycejmurrin/f1-game \
  -f run_id=123456789 -f artifact_name=car-shots -f label=monza-survey
```

The job downloads the ZIP by exact artifact ID, checks it against GitHub's
SHA-256 digest when present, and publishes a checksum-verified release
bundle. Its summary contains the download links. The checkout used for packaging
is the workflow-run head; **the actual captured revision remains unverified**.
A capture job can use another input ref or a PR merge commit, so the run head
alone is not proof of what produced the screenshots. Preserve the producer's
manifest and consult its checkout logs when identifying the actual capture SHA.

The publisher executes from the selected workflow revision, not the packaging
checkout; there is no dependency installation or capture-script execution. The
bundle's `_evidence-promotion.json` records the artifact ID, name, creation time,
provider digest and downloaded ZIP digest, alongside the run URL, event, and
workflow head. `observedRunAttempt` records the latest workflow attempt at lookup.
`producerRunAttempt` remains null because earlier jobs can leave artifacts that
survive a later run attempt. The capture revision remains `captureSourceSha: null`.
Run it before the Actions artifact expires.

This route uses the GitHub runner's token and needs no personal token. Some
managed development environments provide API proxy credentials that cannot upload
binary release assets; an upload-host HTTP 401 there is not evidence that a bundle
was stored. This workflow can recover bytes already in an Actions artifact or
supported historical Git selection; it cannot read a local prepared bundle. For
local-only evidence, preserve the bundle and follow the blocked-publication
procedure below.

## Preserve selected historical Git evidence

The same manual workflow can archive an old committed capture without running any
code from that checkout. Leave `run_id`, `artifact_id` and `artifact_name` blank. Supply a full
`source_commit`, a JSON array of exact evidence paths in `source_paths`, and a
label. Set `direct_images` only when documentation needs standalone image assets.

```sh
gh workflow run archive-evidence.yml --repo brycejmurrin/f1-game \
  -f source_commit=1c910d787b84852e691136d8d795928adaf41521 \
  -f 'source_paths=["shots/1354"]' -f label=legacy-shots-1354
```

The publisher reads committed regular files with Git, checks their blob identities,
and preserves their relative paths beneath `files/`. Symlinks, submodules, missing
selections and paths outside evidence directories are rejected. It does not run
old capture scripts or install dependencies. `_historical-origin.json` records
selected paths, archived commit, Git blob IDs, byte counts and SHA-256 hashes.
The archived commit proves where those bytes were stored; it does **not** prove
which game revision was rendered. Preserve producer metadata where available.

For documentation images, the release also contains hash-named standalone assets.
The manifest's `directAssets` maps each original path to its asset name and digest;
the checksum file covers these assets too. At most 997 images can accompany the
three standard assets. Use their `releases/download/…` URLs for image links.
For galleries, download and extract the complete archive so relative links work.

[Historical catalog](evidence/historical-catalog.json) lists reviewed selections,
retention reasons and publication/verification receipts. It excludes unrelated
captures inherited by old branches and combines duplicate snapshots. Publication
alone is insufficient: download, check the checksum, compare the manifest and
extracted bytes to Git, then inspect the gallery before replacing links. A verified
snapshot does not authorize deleting other revisions, recovery refs or PR history.
Archived reports can retain links to original Git sources or full-resolution images
in producer metadata. Byte-for-byte migration preserves those historical links;
opening the extracted gallery does not prove that every external link is independent
of Git. Audit those consumers separately before any later history-removal proposal.

A workflow already present on the default branch can be tested from a topic branch
with `gh workflow run archive-evidence.yml --ref <branch> …`; the publisher then
comes from that selected workflow revision. Review that revision before dispatch.

## Capture, inspect, publish

Run the uploader from the checkout that produced the capture, before changing
revisions. Its provenance describes that checkout at packaging time; include the
capture tool's own report/metadata when available.

Capture into a dedicated directory under `artifacts/` or `scratch/`. Review that
directory before publishing: its regular files, including nested gallery assets,
will be bundled. Symlinks and dependency/repository directories are refused.

```sh
# Inspect the selected files without writing a bundle or contacting GitHub.
node tools/shot/publish-evidence.mjs --dir artifacts/track-survey/monza --label monza-survey --plan

# Package locally; tar must be installed. Nothing uploads by default.
node tools/shot/publish-evidence.mjs --dir artifacts/track-survey/monza --label monza-survey

# Package and upload: Bryce's own shell only (APEX_GH_OWNER_WRITE=1; the release is a gh-token write, refused
# for an agent). Push code first when its source link must be accessible.
node tools/shot/publish-evidence.mjs --dir artifacts/track-survey/monza --label monza-survey --publish
```

Publication uses authenticated `gh` access to `brycejmurrin/f1-game` with permission
to write repository contents. It creates one `evidence-<label>-<archive-hash>`
prerelease per bundle with `--latest=false`.
It does not edit an existing release, overwrite an asset, or publish a game build.
Evidence tags point to the fixed parentless scaffold commit
`bbc4c0a112921e790535ea52fc04e9c74a1271fb` (8 files, about 35 KB). They do not pin
the large game history or make a future historical purge harder. The packaging
checkout SHA lives as text in the manifest; archive bytes are release assets.
Download the uploaded assets, rather than GitHub's automatic source-code archives,
which contain only the storage scaffold.
The existing desktop tag trigger is `desktop-v*`, which excludes evidence tags.

The JSON result includes the release URL and stable `releases/download/...` links
for these three assets:

- A `.tar.gz` archive containing `manifest.json` and the capture under `files/`.
- A separate manifest with the source SHA, branch, dirty status, tracked-diff hash,
  bundle timestamp and SHA-256/size of each bundled file.
- A `.sha256` file covering the archive, manifest and any optional direct-image assets.

Copy the release or asset links into the relevant PR or document. A dirty capture
is explicitly marked; its source SHA alone does not reproduce uncommitted changes.
Publish from a clean, pushed source commit when reproducibility matters. Untracked
source contents are not included in the tracked-diff hash.

Local packages and receipts remain under ignored `artifacts/evidence-uploads/`.
If publication fails, the error prints the prepared receipt path. Retry that exact
bundle rather than generating another one:

```sh
node tools/shot/publish-evidence.mjs --receipt artifacts/evidence-uploads/<bundle>/receipt.json --publish
```

A retry checks existing release metadata and asset digests and returns matching
links. Authentication failures, changed local files, conflicting tags, draft
releases and checksum mismatches stop for inspection. No `--clobber` or deletion
is used. One bundle per release also supports repositories with immutable releases,
where published assets cannot be appended or replaced.

### When local publication is blocked

Transfer the complete prepared receipt directory containing `receipt.json`,
the archive, manifest, checksum file and any selected image assets. Before and
after an authorized transfer, run `sha256sum -c <archive-name>.tar.gz.sha256`
from inside that directory. The checksum file verifies the archive, manifest
and every selected direct-image asset.

The retry publisher resolves assets relative to `receipt.json` and checks each
asset against the digest recorded there, including the checksum file itself.
Use the same `--receipt ... --publish` command on the receiving host with this
checkout and working authenticated `gh` access. Keep captures unchanged when
retrying delivery.

Record the failing operation and HTTP status without credentials. A metadata
read on `api.github.com` can fail before any binary upload on
`uploads.github.com` is attempted. A connected GitHub reader can use a different
authentication route from the CLI; successful connector reads do not establish
CLI publishing access. Preserve configured proxy and credential settings.

The Archive evidence workflow accepts existing Actions artifacts and supported
historical Git selections, not local directories or prepared receipts. Transfer
local-only reviewed bundles through an authorized path to a publishing host;
keep new captures out of Git. Until publication and uploaded asset digest checks
succeed, report the evidence as local with publication blocked.

See GitHub's [REST authentication guidance](https://docs.github.com/en/rest/authentication/authenticating-to-the-rest-api),
[release asset upload endpoint](https://docs.github.com/en/rest/releases/assets#upload-a-release-asset)
and [`gh auth status`](https://cli.github.com/manual/gh_auth_status). Avoid options
that print tokens when recording authentication diagnostics.

## Download and verify

```sh
gh release download <evidence-tag> --repo brycejmurrin/f1-game --dir artifacts/downloaded-evidence
cd artifacts/downloaded-evidence
sha256sum -c <archive-name>.tar.gz.sha256
tar -xzf <archive-name>.tar.gz
# Open files/index.html locally when the capture contains a gallery.
```

GitHub hosts the download, not an executable gallery website. Relative gallery
links remain intact after extraction. Release access follows repository access;
private evidence needs an authenticated client.

## Retention

| Evidence | Storage and retention |
| --- | --- |
| Routine CI screenshots, traces, failed runs | Existing Actions artifacts, normally 7–30 days; these links expire |
| Evidence needed by a PR or lasting documentation | Publish a reviewed release bundle and retain while linked |
| Duplicate or superseded runs | Keep locally/temporarily; do not promote every run to durable storage |
| Runtime assets and reviewed regression baselines | Keep in Git with their code and tests |

No automatic release deletion is configured. Before retiring a bundle, check PR
and documentation references and preserve any evidence still needed. GitHub release
assets are durable until explicitly removed; they are not an independent backup.
Each asset must be **under 2 GiB**; split larger surveys by circuit or capture set.
Ordinary captures use three assets; historical captures may add direct images,
within GitHub's 1,000-assets-per-release limit.

This prevents future Git growth. It does not remove already committed images or
change existing PR history. Continue existing survey PRs against their existing
base; new image-only capture work needs an upload and links, not a Git image PR.
Code or tooling fixes still use a normal deploy-branch PR.

The remaining history cleanup is tracked in the [deferred cleanup plan](plans/2026-10-19-deferred-history-cleanup.md). Development continues; that plan schedules no rewrite, maintenance freeze or recovery-ref purge.

## Sources

- [Release storage quotas](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases#storage-and-bandwidth-quotas)
- [Creating releases with assets](https://cli.github.com/manual/gh_release_create)
- [Asset digests and download URLs](https://docs.github.com/en/rest/releases/assets)
- [Immutable releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository#editing-a-release)
- [Actions artifact expiry and access](https://docs.github.com/en/actions/managing-workflow-runs/downloading-workflow-artifacts)
- [Downloading a named artifact](https://cli.github.com/manual/gh_run_download)
- [Workflow run metadata](https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run)

- [Run an existing manual workflow from another branch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
