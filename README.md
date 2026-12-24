# adform-s2s-relay

Small relay that turns **Voluum GET postbacks** into **Adform Server-Side Tracking POST** requests.

Voluum can only fire a GET URL with tokens; Adform S2S only accepts a POST with a JSON body. The relay sits in between.

- Node.js 20, `pg` is the only dependency
- Hosted on Railway (project `adform-s2s-relay`, service `relay` + Postgres), public URL `https://s2s.adgeeks.agency`
- Every push to `main` deploys to production

## Dashboard

`https://s2s.adgeeks.agency/admin` (password: `ADMIN_PASSWORD` in Railway). Add and edit clients, copy their postback URLs, and see every postback with the reason it was or wasn't sent. Changes apply immediately, no deploy needed.

Each client has its own key, Adform tracking domain (`*.adform.net` only), setup ID, events and mode: live, test (logged, not sent) or off (rejected). Logs are kept for 90 days. They hold the received `cid`, but only whether an IP and user agent arrived, and never the key.

## Test page for advertisers

Each client card in the dashboard has a test page link (`/test/<token>`) to send to the advertiser. No password: whoever has the link sees that client's postback URLs and recent postbacks. The page checks a pasted URL without sending anything to Adform, then shows real postbacks step by step as they arrive.

## Routes

`GET /health` returns `200 ok`.

`GET /postback` takes these query params:

| Param | Required | Maps to |
|---|---|---|
| `key` | yes | identifies the client, otherwise `403` |
| `event` | yes | Adform tracking point name; must be one of the client's events, otherwise `400` |
| `cid` | one of cid/clid | `identity.cookieId` (Adform cookie ID, 18–20 digits) |
| `clid` | one of cid/clid | `identity.clickId` |
| `ip` | no | `userContext.userIp` |
| `ua` | no | `userContext.userAgent` (must be URL-encoded) |
| `payout` | no | `variables.sales` (number) |
| `txid` | no | `variables.orderid` |

A value counts as missing if it is empty, is an unreplaced token (`{...}` or `<...>`), or contains `__ADFUID__`. Missing optional fields are left out of the payload.

The relay POSTs a one-element array to `https://{domain}/v2/sitetracking/{setupId}/trackingpoints/` with a 10s timeout. It returns `{ ok, adformStatus, adformBody }`. With `DRY_RUN=true`, or a client in test mode, it does not call Adform and returns the payload it would have sent.

Each request writes one log line and one database row. Link previews from chat apps (Slack, WhatsApp, Telegram and similar) are ignored: not sent to Adform and not shown in the dashboard. The key is never logged.

## Environment variables

| Name | Value |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `ADMIN_PASSWORD` | dashboard password, set in Railway only |
| `DRY_RUN` | `true` stops all sending to Adform, for every client |
| `PORT` | set by Railway |
| `RELAY_KEY`, `TRACKING_DOMAIN`, `TRACKING_SETUP_ID`, `ALLOWED_EVENTS` | the first client (Kixo9). Used to fill an empty database, and as a fallback if the service starts while the database is down. After that, edit clients in the dashboard |

## Notes

- Adform returns **415** when `cookieId` is not numeric. Real `__ADFUID__` values are numeric.
- S2S conversions do not show live in Adform; check them in Adform reports later.

## Run locally

```bash
PORT=3000 ADMIN_PASSWORD=pw DATABASE_URL=postgres://localhost/relay RELAY_KEY=test ALLOWED_EVENTS=Registration_S2S,FTD_S2S DRY_RUN=true npm start
```

```bash
curl "http://localhost:3000/postback?key=test&event=Registration_S2S&cid=1234567890123456789"
```

## Tests / logs

```bash
npm test
```

```bash
railway logs --service relay
```
