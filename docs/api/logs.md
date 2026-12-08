# Live logs

A run's log (a bootstrap, a build, a removal) grows while the run is `queued` or `running`. The dashboard follows it by polling the run once a second with `?logOffset=N`, where N is the `logLength` the previous answer returned:

- `GET /teams/:teamId/servers/:serverId/runs/:runId?logOffset=N`
- `GET /teams/:teamId/projects/:projectId/builds/:buildId?logOffset=N`

Each answer holds `log`, the text from character N on (empty when nothing is new), `logLength`, the whole log's length, and the run's `status`. Stop polling once the status is `success` or `failed`. The engine appends output about once a second. Log text is only ever polled: the team's event stream ([events.md](events.md)) says that something changed, never what a log says.
