# Scripted API stubs

The local Hono server can run all 16 routes in `api/contract.ts` in memory. It makes no calls to AWS, Nova or a database. Each guest gets a private copy of the sample seed and a 24-hour token.

```sh
cd api
NOLO_API_MODE=local-scripted npm run dev
curl -i -X POST http://127.0.0.1:8787/guest
```

The listener binds to `127.0.0.1` and allows requests from the default local Vite origins on port 5173. Scripted startup rejects production and Lambda runtime environments. Only `src/dev.ts` loads the handler.

Guest routes accept `X-Guest-Token`. To exercise signed-in routes, set `NOLO_FIXTURE_USER_TOKEN` to an invented token and send it as `Authorization: Bearer <token>`. For `/purge`, set `NOLO_FIXTURE_PURGE_SECRET` and send it as `X-Purge-Secret`. Each route group requires its corresponding fixture credential. The handler masks retained free text, discards uploads after acknowledging the one-use ticket, and accepts only structured survey answers.

The hearing accepts the browser mock's advice and distress phrases and the `test 429` and `test error` commands. The second normal answer produces two replies and the fifth accepted answer closes the round. Advice and distress take precedence over the normal replies while still closing on the fifth answer. Failed requests leave the turn count and retry key available. The browser mock's `test offline` command remains a client-side network simulation.

Run the HTTP integration tests from `api/` and the independent handler tests from `ai/`.

```sh
npm --prefix api test -- test/dev.test.ts
npm --prefix ai test -- test/scripted-stubs.test.ts
```

Existing local scripts can still use the `SHADOWBOX_*` equivalents. If both names are set, the `NOLO_*` setting takes precedence. These flags are read only by the loopback development entry point.
