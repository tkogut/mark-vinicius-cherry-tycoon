# Archived lessons

Full stories moved out of `.planning/LESSONS.md` on 2026-11-20 to make room under its byte budget (`agentDocs.test.ts`). **The rule of each lesson stays in LESSONS.md as a short entry**; only the long "Was / Actually" story and the detail live here, verbatim.

### A jsdom component test cannot see a click bubble into a sibling handler

**Was:** shipped 03-07 Task 2's orchard radial-menu fertilizer picker on the strength of `fertilizerPicker.test.tsx` alone (11/11 passing) plus a code-diff review, and reported it done.
**Actually:** in the real browser the picker opened and then instantly closed on the same click. `ImperialOrchard.tsx`'s outer container has `onClick={handleBackgroundClick}`, which unconditionally clears `selectedParcel` whenever a click reaches it; every other radial action's own handler already calls the same clear synchronously, so the redundant bubbled call was invisible. Fertilize's button intentionally left `onClick` `undefined` so Radix's `DropdownMenuTrigger` could open the menu instead — but the native click still bubbled past Radix, up the real DOM tree, into that backdrop handler, in the same tick. The unit test could not have caught this: it renders `FertilizerTypeMenu` standalone or through `ParcelCard`, never nested inside `ImperialOrchard`'s own backdrop `onClick`, so the handler this bug depends on simply is not present in that DOM tree. Only a real click, in a real DOM, through the real component's full render tree, reproduced it.
**Rule:** a jsdom test proves the *component under test* behaves correctly in isolation; it cannot prove the component's *events* behave correctly once nested inside a parent with its own event handlers on an ancestor. Any interactive control added inside an existing container that already has a click/pointer handler on a wrapping element needs a same-session e2e or manual real-browser check of that exact nesting — the plan's own "verify on a deployed build" task step exists for exactly this, do not treat it as a formality once the unit suite is green.

### Playwright's shared library gap is fixable per-session without root

**Was:** repeated `./validate.sh full`'s e2e gate failing on this machine with `libnspr4.so: cannot open shared object file`, across three separate plans (03-01, 03-05, this one), each time recording it as a pre-existing, out-of-scope, sudo-gated environment gap and moving on.
**Actually:** `apt-get download <pkg>` (unlike `apt-get install`) does not require root — it only fetches the `.deb` into the working directory. `dpkg-deb -x <pkg>.deb <dir>` extracts a `.deb`'s contents without installing it system-wide, also without root. Doing this for the ~15 shared libraries `chrome-headless-shell`/`chromium` need (`ldd <binary> | grep 'not found'` names them all, in waves — extracting one batch reveals the next missing library) and pointing `LD_LIBRARY_PATH` at the extraction directory made the full 38-spec (now 47) Playwright suite pass, including the `test:e2e` npm script and `./validate.sh full`'s e2e gate.
**Rule:** before recording a missing-`.so` Playwright failure as an unfixable sudo-gated environment gap, try `apt-get download` + `dpkg-deb -x` + `LD_LIBRARY_PATH` first — it costs under a minute and needs no privileges. The extraction lives outside the repo (a scratch/tmp directory) and does not persist across sessions, so this must be redone each session that needs the e2e gate; it is still faster than treating the gate as permanently out of reach. Packages needed as of this session (Ubuntu 22.04/jammy): `libnspr4 libnss3 libatk1.0-0 libatk-bridge2.0-0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libxkbcommon0 libasound2 libatspi2.0-0 libxrender1 libwayland-server0 libxcb-randr0 libxi6` (`libcups2`/`libpango-1.0-0`/`libcairo2` were also fetched but turned out unneeded by `ldd`'s "not found" list — harmless to include, not required).

### A passing component test does not show a bar you can see (09-04)

**Was:** the Bar Meter and its 22 tests were green, so the dock looked finished.
**Actually:** in the browser every track was invisible at 0% fill: the track token (`charcoal-light`) was the same colour as the panel it sat on. Tests assert `aria-valuenow`, never contrast. A second look at 768 px found the "Diagnostics" title and the Reserves caption clipped.

### Do not relay a recorded finding as if freshly checked

**Was:** repeated "Track B does not compile (EOP-01)" from notes across several sessions.
**Actually:** true, but I had not run it. When I finally did (`moc --check`), it gave the specific errors — `duplicate field name activeInsurance` at line 261, contract type errors at 1591 — which are what actually make a fix plannable. And re-checking surfaced something bigger the notes never had: `deploy-mainnet.yml` deploys `backend_mainnet`, a canister that is not in `dfx.json` at all.

### Check the setup step succeeded before comparing two runs

**Was:** to test that purchase order no longer matters, bought a Golden Harvester and a Tractor in both orders and compared the harvests.
**Actually:** the Tractor purchase was refused (`BankruptcyRisk`) in both runs, and the weather differed between them. The numbers (7 937, 5 279) looked like a result and meant nothing.

### A pixel assertion measured on one machine is a claim about that machine's font

**Was:** the picker's e2e asserted "label on one line, menu under 260px", and passed on the machine it was written on.
**Actually:** `system-ui` is a narrow font on macOS/Windows and DejaVu Sans on Linux. The 34-character label needed ~219px on Linux and ~197px was available, so it wrapped. CI and a Linux dev box both failed for 3 days and the nightly run went red every night; nobody looked because the failure looked environmental.
