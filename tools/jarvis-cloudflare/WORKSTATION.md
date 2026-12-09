# Workspace 001 laptop verification

This is an opt-in lane for JARVIS's Node-based `agent` patches, not a general shell or a replacement for RootCause's API, Android, or hardware tests.

1. Review the exact patch in its original chat, then select **Test on laptop**.
2. The laptop claims only `verify/agent` jobs over an outbound authenticated request. It checks a pinned RootCause revision in the rootless, offline sandbox. A sleeping laptop leaves the job waiting; there is no Actions fallback for verification.
3. A matching passing result unlocks **Approve & open PR**. Verification alone never publishes. Changing the patch or revision invalidates the prior result.

Workspace 001 requires an explicit `JARVIS_WORKSTATION=1` Worker option and its own `JARVIS_WORKSTATION_TOKEN`. Supply that same secret to the trusted Ubuntu host process, never to a container, an ordinary chat, the staging Worker, or Workspace 002. The client selects the fixed Workspace 001 origin only with that token; the existing staging credentials select the original staging lane instead.

The runner requires rootless Docker with systemd/cgroup v2, an immutable local Node image, and a dedicated RootCause mirror. Do not mount the Windows home directory, credentials, or Docker control socket inside the job. GitHub remains the pinned read-only source and separate approved PR destination. Do not register a persistent service or enable the live Worker option until an isolated checkout has passed an end-to-end laptop check.
