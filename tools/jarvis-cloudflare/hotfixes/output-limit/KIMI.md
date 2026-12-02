# RootCause-only model switch

`apply-kimi.mjs` targets the exact production bundle after the reply recovery hotfix. It switches the existing Ollama Cloud adapter to `kimi-k2.7-code`, updates the display and diagnostics, and requests direct answers for read-only repository reviews without enabling execution. Existing signed reasoning from other model IDs is not reused, and truncated actions still fail closed.

No account plan, secret, binding, schedule, workspace, or repo main is changed by this transform. Deployed Worker version 41 verified on the public health endpoint; model adapter checks passed with synthetic provider responses. That is not a live completion test. Rollback target: version 40. Do not apply the old Git main bundle over the active Worker.
