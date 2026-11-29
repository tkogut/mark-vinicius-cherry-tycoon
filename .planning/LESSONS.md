# Lessons

Mistakes that already happened here, written as rules that prevent them happening again.

**How to use this file:** read it before starting work in a subsystem it names. It is short on purpose — if it grows past ~40 entries, the oldest ones have either become conventions (move them to `.planning/codebase/CONVENTIONS.md`) or stopped mattering (delete them).

**How to add to it:** when the user corrects you, or a gate catches something you believed was fine, add an entry the same session. One entry = one mistake. Say what was believed, what was true, and the rule. No entry for "I made a typo" — only for things that cost a round trip, a wrong commit, or a false report.

Format: `### <short rule>` / **Was:** what I believed / **Actually:** what was true / **Rule:** what to do instead.

---

## Verification

### "It compiles" and "the tests pass" are not evidence the behaviour is right

**Was:** treated a green `dfx build` + green Vitest as proof that a backend change worked.
**Actually:** MAINT-01's wear logic compiled and its mirror tests passed while the real question — does upkeep actually drift when a season turns, and does repair actually charge what it says — could only be answered by reading values back off a replica. The parity suite only proves the frontend agrees with a *transcription* of Motoko, never with Motoko itself.
**Rule:** for any backend behaviour change, deploy to a local replica and read the numbers back. Put the observed sequence in the commit message (`240 -> 264 -> 288 -> 312`, `cash 33_677 -> 33_641`). If a value is too expensive to reach on a replica (MAINT-01's 200% cap needed ~10 more season transitions and risked the `InsufficientFunds` guard), pin it in a test and say in the commit that that is what happened.

### Prove a guard works by removing it

**Was:** added tests for AUTH-02 and reported them passing.
**Actually:** passing tests do not show the tests would have caught the bug. Reverting the guard made 2 of the new tests fail and name the offending combination (`network=ic, alreadyAuthenticated=true`) — that is the evidence.
**Rule:** after writing a test for a specific defect, break the fix and confirm the test fails for the right reason. Same for drift guards: the Candid contract guard was verified by renaming a backend method.

### Do not relay a recorded finding as if freshly checked

**Was:** repeated "Track B does not compile (EOP-01)" from notes across several sessions.
**Actually:** true, but I had not run it. When I finally did (`moc --check`), it gave the specific errors — `duplicate field name activeInsurance` at line 261, contract type errors at 1591 — which are what actually make a fix plannable. And re-checking surfaced something bigger the notes never had: `deploy-mainnet.yml` deploys `backend_mainnet`, a canister that is not in `dfx.json` at all.
**Rule:** when a claim is load-bearing for a decision, re-verify it and say you did. State recorded-but-unverified claims as recorded.

### A passing component test does not show a bar you can see (09-04)

**Was:** the Bar Meter and its 22 tests were green, so the dock looked finished.
**Actually:** in the browser every track was invisible at 0% fill: the track token (`charcoal-light`) was the same colour as the panel it sat on. Tests assert `aria-valuenow`, never contrast. A second look at 768 px found the "Diagnostics" title and the Reserves caption clipped.
**Rule:** any new visual primitive gets one look in a real browser at 0%, at a full value, and at 768 px before the PR is called ready. A bounded meter's track needs its own outline or a surface it contrasts with.

## Tooling traps

### Python text mode silently normalises CRLF — never scan line endings with it

**Was:** scanned `execution/tests/*.sh` for CRLF in Python and reported 0 files affected.
**Actually:** 10 of 23 files had CRLF. Python's text mode translates `\r\n` to `\n` on read, so the scan could not possibly have found any. The JS scanner in `legacyShellScripts.test.ts` caught my false report.
**Rule:** read bytes (`open(path, 'rb')`) for anything about encoding, line endings, or BOMs. More generally: if a scan returns exactly zero hits, suspect the scanner before believing the result.

### `set -o pipefail` makes `if cmd | grep` read backwards

**Was:** wrote `if moc --check file | grep "type error"; then` to detect compile failures in `validate.sh`.
**Actually:** with `pipefail` the pipeline reports the *leftmost* failure, i.e. `moc`'s non-zero exit, not `grep`'s match/no-match. The branch inverted and the script reported a file with 5 type errors as "UNEXPECTEDLY CLEAN".
**Rule:** capture into a variable, then test the variable (`out="$(cmd 2>&1 || true)"; if [[ -n "$out" ]]`). Never put the command whose exit code you are ignoring on the left of a pipe inside an `if`.

### `dfx canister call` needs method and args as separate arguments

**Was:** passed `"methodName '(args)'"` as a single string from a shell helper.
**Actually:** every call came back "Player not found" — the method name was never parsed, so it looked like a state problem rather than a call-shape problem.
**Rule:** `dfx canister call backend method '(args)'` — separate words. When a replica call fails in a way that implicates *state*, first prove the call shape is right.

### Don't add `eslint-disable` pre-emptively — the rule is probably not enabled

**Was:** wrote `// eslint-disable-next-line no-bitwise` above a `mode & 0o111` check, assuming the rule was on. Did the same thing in Phase 10 with `no-console`.
**Actually:** neither rule is enabled in `.eslintrc.cjs`, and `--report-unused-disable-directives` turns a pointless suppression into a hard **error**, so lint went red on my own new file. Twice now.
**Rule:** never add a suppression speculatively. Write the code, run `./validate.sh fast`, and only suppress what actually fires — with a reason in the comment.

### ESLint 8.57 needs legacy config here, not flat

**Was:** reached for `eslint.config.js` (flat config).
**Actually:** 8.57 only honours flat config behind `ESLINT_USE_FLAT_CONFIG`, and flat config rejects the `--ext` flag the lint script needs. `.eslintrc.cjs` is the working shape.
**Rule:** don't migrate this repo's ESLint config as a side quest.

## Isometric / Canvas work

### The isometric seam runs bottom-vertex → right-vertex, not left → right

**Was:** drew same-row path seams along the left→right diagonal. Shipped wrong twice; the user caught both on live deploys ("scieżki nadal sa źle zlokalizowane").
**Actually:** in this projection (`TILE_W=96`, `TILE_H=48`) a same-row boundary runs from the tile's *bottom* vertex to its *right* vertex.
**Rule:** before drawing anything on tile boundaries, derive the vertex pair from `projectToIso` on paper. Path lanes live on boundaries (a half-integer *lattice*), never through tile centres — the original UX-06 spec said centres and was wrong.

### Sketch canvases have a ground margin; entities need a Y offset or they levitate

**Was:** dropped the sketch's worker/machine canvases straight onto lattice coordinates.
**Actually:** the sketch draws its shadow at local y≈163 of a 200px canvas, so every entity floated a fixed distance above its own shadow and walked *beside* the path rather than on it. Needed `WORKER_Y_OFFSET` / `MACHINE_Y_OFFSET` / `TREE_Y_OFFSET`.
**Rule:** when porting art from a standalone sketch, measure where its ground line sits inside the canvas and compensate. The user reported this as "wygląda jakby lewitowali" — trust that phrasing, it means a constant offset.

### Depth must come from continuous projected Y, not tile buckets

**Was:** z-ordered entities with `(row + col) * 10` buckets.
**Actually:** workers rendered inside canopies and vanished behind trunks, because entities move continuously between tiles while the bucket jumps. Fixed with `s * 100000 + round(y * 10) + typeOffset` off the continuous projected `y`.
**Rule:** anything that moves between tiles sorts on its projected `y`, not its tile index.

### Occluders that hide gameplay must go, not be layered around

**Was:** the trees' elliptical brass base ring looked good and hid workers entirely.
**Actually:** no z-order fix helps when the sprite itself covers the tile. Removing the ring was the fix.
**Rule:** decoration that occludes an interactive entity is a bug, not a layering problem.

### Look at a placement with the NEIGHBOURS present, and give an `<img>` in the world an explicit `maxWidth`

**Was:** plan 09-09 put buildings on the NE border and every check (unit geometry, one-parcel screenshot) passed.
**Actually:** with two parcels, parcel 2 occupies the NE side and the buildings sat inside its canopy. Separately, the first render drew nothing at all: the world wrapper is 0px wide and a global `img { max-width: 100% }` collapsed the sprite to 0x0, with no error.
**Rule:** screenshot a layout feature with the most neighbours the layout allows (4 parcels), not the minimal case. Anything `<img>` in the orchard world needs `maxWidth: 'none'`, and its e2e must assert a non-zero rendered size, not just that the element exists.

## Sprites and assets

### Extract sprites by connected components, not hand-tuned bounding boxes

**Was:** cut sprites from AI-generated sheets with measured pixel rectangles.
**Actually:** clipped parts of the artwork ("słabo to wyszło bo poucinałeś część grafik"). Replaced with `scipy.ndimage` connected-component labeling, taking the largest blob per quadrant, which also avoids bleed from neighbouring art.
**Rule:** label components and take the largest blob per region. Never eyeball a crop box on someone else's artwork.

## Deployed-only bugs

### Never use emoji as a UI icon — they are tofu on someone else's machine

**Was:** used emoji (🌳 📍 💧 ✂️ …) as icons in 30 places, and never saw a problem locally.
**Actually:** every developer machine has an emoji font. A bare headless Chromium does not, and neither do many Linux clients. On the 2026-08-07 Playground deploy the orchard readout said `▯ 50 trees`. It also meant the app had two parallel icon vocabularies — lucide everywhere else, emoji here.
**Rule:** icons are `lucide-react` SVGs. Pinned by `uiConventions.test.ts`. The wider point: a class of bug exists that is invisible on the machine that wrote it, so screenshot the *deployed* build, not just the dev server.

### A filesystem test can pass locally and fail on a fresh checkout

**Was:** `agentDocs.test.ts` passed on every local run, so I treated it as proven.
**Actually:** the first CI run of it failed twice. (1) `validate.sh` was committed as `100644` — I had `chmod +x`'d the working copy *after* `git add`, so my machine could run it and a fresh clone could not. (2) The test asserted every path named in `CLAUDE.md` resolves, but `.claude/settings.local.json` is untracked-by-design, so it exists here and nowhere else.
**Rule:** any test that reads the filesystem is testing *your* working copy, not the repo. For anything about file modes or presence, ask git (`git ls-files -s`), and give intentionally-untracked paths an explicit exemption with a reason. Fix modes with `git update-index --chmod=+x`, not `chmod` alone.

### Playground canister IDs change on every deploy — never reuse the URL

**Was:** deployed, screenshotted `4w6mb-…`, deployed a fix, screenshotted the same URL again, and concluded the fix had not shipped. Started digging through the built bundle for a build-cache problem that did not exist.
**Actually:** Playground canisters are ephemeral leases. Each `dfx deploy --network playground` mints a **new** canister ID for both frontend and backend, so the old URL keeps serving the old build until its lease expires. The fix was live the whole time, at `ud6i4-…`.
**Rule:** take the canister ID from *this* run's log every time — the workflow prints `canister_ids.json` at the end. Never carry a Playground URL across deploys, and never quote one to the user as if it were stable.

### A jsdom component test cannot see a click bubble into a sibling handler

**Rule:** a jsdom test proves a component in isolation, not its events once it is nested under an ancestor with its own click/pointer handler. Any control added inside such a container needs a real-browser check of that exact nesting before it is called done, even when the unit suite is green. Full story (a picker that closed itself on open): `docs/lessons-archive.md`.

### Playwright's shared library gap is fixable per-session without root

**Rule:** before recording a missing-`.so` Playwright failure as an unfixable sudo-gated gap, try `apt-get download` + `dpkg-deb -x` + `LD_LIBRARY_PATH` (no root, under a minute; the extraction lives outside the repo and must be redone each session). The `ldd | grep 'not found'` workflow and the package list: `docs/lessons-archive.md`.

### Grep is worse than a test at finding every instance

**Was:** grepped for `$` currency signs, found 6, fixed them, moved on.
**Actually:** the test I then wrote to lock the convention in found **7 more** I had missed — Marketplace costs and upkeep, RunningCosts, SellModal, PriceChart, and a Planting modal line reading `${...} PLN`, which was wrong twice over.
**Rule:** when fixing a whole class of thing, write the check first and let it enumerate. A hand-rolled grep encodes the shape you already thought of.

## Working with the user

### Read the lever before wiring it

**Was:** MAINT-01 was recorded as "the frontend never calls `inspectAndRepair`" — so the obvious task was to call it.
**Actually:** the method advertised "Degradation prevented." while no degradation existed anywhere in the backend, and its real effect was to overwrite `maintenanceCost` (a field charged every season) with an arbitrary `level * 100` — a permanent 92% upkeep discount for a Shaker. Wiring it as-found would have shipped an exploit.
**Rule:** when a requirement says "X exists but isn't called", read X first. A dead lever is often dead because it is broken.

### Balance numbers are the user's call, not mine

**Was:** picked the MAINT-02 repair coefficient (half the accrued wear) myself, with a model to justify it.
**Actually:** defensible, but it is a game-balance number, and the user had been asked about the MAINT-01 fork one step earlier. Deciding one and asking about the other is inconsistent.
**Rule:** economy constants, difficulty, and pricing get a question with options, not a recommendation applied silently. See CLAUDE.md → Ask First.

### A `head -N` sample in a script is not the full evidence

**Was:** quoted "Track B's error count is now 6" in a commit message, reusing `validate.sh`'s Track-B report, which pipes `head -5` for readability.
**Actually:** the full `moc --check` output (no `head`) had 8 lines, not 6 — the script's own truncation cut off the pre-existing `M0072 baseCapacity` error, and I repeated the truncated count as if it were the total.
**Rule:** when a number is going into a commit message, re-run the underlying command *without* whatever truncation a convenience wrapper applies (`head`, `tail`, a summary line) and count from that. Same family as "re-derive a number before repeating it" below, but the trap here is trusting a tool's own display truncation rather than a manual back-of-envelope estimate.
**Again, 2026-11-20:** reported "`moc 0.16.3` compiles `main.mo` with only warnings" after reading the first 5 lines of its output; the full output was exit 1 with 9 type errors (`M0219`). Read the exit code and count with `grep -c` over the whole output, never a `head`.

### Re-derive a number before repeating it

**Was:** reported that repair could never pay back for assets under 500/level upkeep, leaving Tractor (600) on the viable side.
**Actually:** the naive "excess vs cost" comparison ignored that wear restarts after a repair. Under the real model (savings ≈ 0.8 × spec per year) Tractor was negative too — 6 of 8 types, not 5.
**Rule:** if a figure is going into a requirement or a commit message, derive it once properly rather than reusing the back-of-envelope version that motivated the investigation. My own parity test caught this one.

### `git fetch` before starting a phase: a clean local `master` is not the remote one

**Was:** started Phase 3 from a local `master` last updated at PR #1 and worked several sessions before opening a PR.
**Actually:** `origin/master` had moved 70 commits: another workstation had built the same Phase 3 (different fertilizer taxonomy, season factor, runner-up table) and reused IDs ECON-08/09. The PR conflicted in a dozen files, so its PR workflows never started; only the push-triggered unit run was green.
**Rule:** `git fetch origin` and read `git log HEAD..origin/master` at session start and before a PR. Check requirement IDs against `origin/master:.planning/REQUIREMENTS.md`. A PR whose only checks are push-triggered is a red flag.

### Check the setup step succeeded before comparing two runs

**Was:** to test that purchase order no longer matters, bought a Golden Harvester and a Tractor in both orders and compared the harvests.
**Actually:** the Tractor purchase was refused (`BankruptcyRisk`) in both runs, and the weather differed between them. The numbers (7 937, 5 279) looked like a result and meant nothing.
**Rule:** an experiment script prints the outcome of every setup call, and pins every input that is not the variable (here: weather forced Sunny/mitigated, only purchases that are affordable). Then compare.



### A pixel assertion measured on one machine is a claim about that machine's font

**Was:** the picker's e2e asserted "label on one line, menu under 260px", and passed on the machine it was written on.
**Actually:** `system-ui` is a narrow font on macOS/Windows and DejaVu Sans on Linux. The 34-character label needed ~219px on Linux and ~197px was available, so it wrapped. CI and a Linux dev box both failed for 3 days and the nightly run went red every night; nobody looked because the failure looked environmental.
**Rule:** when a layout test fails only off the author's OS, measure the real widths before calling it flaky (a throwaway spec that prints `getBoundingClientRect` is enough). Fix the component to have headroom for the widest common fallback font; do not loosen the test to the point it stops guarding.

### Reversing a locked decision means finding every place that encodes it

**Was:** ECON-REBALANCE reversed plan 03-07's D-02 ("Synthetic-Intensive is never blocked on organic parcels, only warned"). The backend change was ten lines.
**Actually:** D-02 was written into the picker's props comment, two unit tests, two e2e specs, a caption ("standard cost") that stopped being true, and two economy docs. Only the two unit tests failed on their own; the e2e specs would have kept passing against a stale harness assumption, and the docs would have kept stating the old rule.
**Rule:** when a decision ID is overridden, grep for the ID and for its user-visible copy, change them in the same PR, and say in the PR which locked decision was reversed and on whose instruction.

### A number quoted in a second file is a number that will be wrong

**Was:** CLAUDE.md quoted the lint ceiling (183), parity-case count (120), requirement count (57), and called fixed bugs "dead code" and "inconsistent".
**Actually:** `package.json` enforced 182, the parity file had 59 table cases, `REQUIREMENTS.md` had 69 entries, and the "dead" function no longer existed. Each figure was right when written; the file is read in full every session, so stale ones were believed.
**Rule:** point at the source (`--max-warnings`, the traceability table) instead of copying a number. When a requirement closes, grep CLAUDE.md for its ID. Test counts are the one exception worth keeping; re-measure them when tests are added.

### Check an injected value in the bundle CI built, not the one you built

**Was:** the build badge read its network from `import.meta.env.VITE_DFX_NETWORK`. Locally it showed `local`, which was correct, so the feature looked finished and passed review and CI.
**Actually:** on Playground it also said `local`. `vite.config.ts` overrides that variable in `define` using only `DFX_NETWORK`, and the workflow sets only `VITE_DFX_NETWORK`. The first time anyone looked at the deployed bundle was three PRs later, and it was the same defect that makes the whole app believe it is on `local` (DEPLOY-01).
**Rule:** for anything injected at build time, build once with the exact env the deploy workflow sets (`VITE_DFX_NETWORK=playground`, `=ic`, none) and grep the output for each. A value that is right with no env and wrong with the CI env is the case to test.

### When two gates guard one rule, test them against the same table

**Was:** the radial menu enabled its buttons from a per-action `phases` list, and `App.tsx` refused the same actions through `isActionAllowed`. The e2e specs opened the menu and checked a few buttons, in a season chosen to make them enabled.
**Actually:** the two gates used different vocabularies (visual season phase vs game phase). Plant and Organic could never be enabled, and Fertilize was offered in phases the game refused. All green until someone clicked through the deployed build.
**Rule:** derive a UI gate from the one table the rest of the code uses, and write the test as a loop over that table (every phase x every action), not as a handful of hand-picked cases. A spec that picks its own fixture to make a button work cannot find a button that never works.

### Check the deployed build inside its lease, and read the deploy time from the log

**Was:** waited for the deploy run to show "completed", then opened Playground.
**Actually:** during a GitHub Actions incident the run showed "queued" for 19 minutes while the job had run at 16:08-16:10. By the time I looked the backend said "contains no Wasm module" and the frontend returned 503: Playground canisters are leases. A cached service worker also showed the previous build's SHA until a hard reload.
**Rule:** take the deploy time from the log's timestamps, not the run status. Check right after the deploy; expect it gone after about 20 minutes. Hard-reload and match the badge SHA to the commit before judging anything. To redeploy for a check: `gh workflow run deploy-playground.yml --ref <branch>`, then poll the frontend URL for HTTP 200.

### Measure a flake in the configuration CI runs, and a passing wait does not prove the element survives

**Was:** a picker spec failed once in a local full run; repeating the picker specs alone (450+ runs, up to 32 CPU-spinners) never reproduced it.
**Actually:** the full suite with `CI=1` (retries 2, 1 worker) reproduced it in 2 of 5 runs, hidden as a green run with a "flaky" entry: `Element is not visible` on a click right after `toBeVisible()` passed, because the orchard re-renders its tile canvases after mount. A first fix that only added the visibility wait changed nothing.
**Rule:** reproduce with the full suite in the CI configuration and count "flaky", not only failures. Do not click an element a render can replace; click by coordinates and retry until the effect is visible. Judge the fix by run counts (10 of 10 clean vs 2 of 5) and say it is not a proof.


### A rule that marks content "untrusted" must not name a path the harness loads as instructions

**Was:** drafted a precedence rule that called skills under `.claude/skills/ic-*` untrusted data.
**Actually:** `.claude/skills/` is where Claude Code discovers skills and loads them as instructions, so the rule contradicted the mechanism it was meant to contain; a reviewer caught it.
**Rule:** before choosing where reference material lives, check where the harness discovers files. Untrusted reference text goes under `docs/`, never in a scanned skills directory.

### Count a pattern before calling it a single precedent

**Was:** said "Backlog" in the traceability table had one precedent (DEPLOY-01).
**Actually:** `grep -c Backlog .planning/REQUIREMENTS.md` gives 9 rows; it is a convention, not an exception.
**Rule:** run the count before saying how often something occurs, and quote the number.

### Run `gh pr list` before asking where a branch should merge

**Was:** asked where to merge a worktree branch and merged it locally into another PR's branch.
**Actually:** the branch already had its own open PR (#16); the merge would have given PR #15 two unrelated reasons, and was undone with `git reset` (with consent) before anything was pushed.
**Rule:** list the open PRs, and check whether the branch already has one, before offering merge targets.
