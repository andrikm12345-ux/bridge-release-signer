# bridge-release-signer

## Early pinned release requests

A separate authorized release-request.json commit on protected main may specify the exact candidate commit and worker blob with testRun set to null. The signer locates only the exact main push Bridge tooling run, polls read-only up to 36 times (5-second intervals), and refuses ambiguity, failure, timeout or mismatched metadata. Once green, publish independently rechecks the run, job and exact bytes. No signing of arbitrary target changes, new permissions, new tokens or automatic replay. Existing explicit testRun requests remain supported. A later CI retry after failure requires separate authorization. Installation is still independently verified on the phone.
