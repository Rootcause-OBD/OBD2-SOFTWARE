# Web repair pilot
Run this local Node 24 experiment in a checkout with its RootCause formatter blob already available:
```sh
node tools/jarvis-cloudflare/web-repair-pilot.mjs . "$(git rev-parse HEAD)"
```

The pilot checks the real RootCause byte formatter at the exact Git revision. A negative byte count displays as unknown. Zero must remain a real value. The first proposed change hides zero and fails an independent check; the second uses that failure to correct the proposal. A passing result is a preview, not a change to the working tree, a GitHub pull request, or a full web test.

The scripted proposer demonstrates the feedback contract; there is no provider call, arbitrary command input, credentials, network fallback, or production route. Only an allowlisted, presentation-only function and two exact guard variants can run. It stops after two attempts and does not change the test or select weaker test cases. On a different source shape it stops rather than guessing.

Next rollout gate: wire the feedback contract to a sandboxed, explicitly approved real chat session using the existing Ubuntu runner. Keep an independent GitHub check before any merge. No Workspace 002 or RootCause product changes in this draft.
