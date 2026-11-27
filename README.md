# adform-s2s-relay

Small relay that turns **Voluum GET postbacks** into **Adform Server-Side Tracking POST** requests.

Voluum can only fire a GET URL with tokens; Adform S2S only accepts a POST with a JSON body. The relay sits in between.

- Node.js 20, no dependencies (built-in `http` + `fetch`)
- Hosted on Railway (project `adform-s2s-relay`, service `relay`), public URL `https://s2s.adgeeks.agency`

## Routes

`GET /health` returns `200 ok`.

`GET /postback` takes these query params:

| Param | Required | Maps to |
|---|---|---|
| `key` | yes | must equal `RELAY_KEY`, otherwise `403` |
| `event` | yes | Adform tracking point name; must be in `ALLOWED_EVENTS`, otherwise `400` |
| `cid` | one of cid/clid | `identity.cookieId` (Adform cookie ID, 18–20 digits) |
| `clid` | one of cid/clid | `identity.clickId` |
| `ip` | no | `userContext.userIp` |
| `ua` | no | `userContext.userAgent` (must be URL-encoded) |
| `payout` | no | `variables.sales` (number) |
| `txid` | no | `variables.orderid` |

A value counts as missing if it is empty, is an unreplaced token (`{...}`), or contains `__ADFUID__`. Missing optional fields are left out of the payload.

The relay POSTs a one-element array to `https://{TRACKING_DOMAIN}/v2/sitetracking/{TRACKING_SETUP_ID}/trackingpoints/` with a 10s timeout. It returns `{ ok, adformStatus, adformBody }`. With `DRY_RUN=true` it does not call Adform and returns the payload it would have sent.

Each request writes one log line (timestamp, event, cid y/n, clid y/n, Adform status). The key is never logged.

## Environment variables

| Name | Value |
|---|---|
| `TRACKING_DOMAIN` | `asia.adform.net` |
| `TRACKING_SETUP_ID` | `3868616` |
| `RELAY_KEY` | secret, set in Railway only |
| `ALLOWED_EVENTS` | `Registration_S2S,FTD_S2S` |
| `DRY_RUN` | `true` / `false` |
| `PORT` | set by Railway |

## Notes

- Adform returns **415** when `cookieId` is not numeric. Real `__ADFUID__` values are numeric.
- S2S conversions do not show live in Adform; check them in Adform reports later.

## Run locally

```bash
PORT=3000 RELAY_KEY=test ALLOWED_EVENTS=Registration_S2S,FTD_S2S DRY_RUN=true npm start
```

```bash
curl "http://localhost:3000/postback?key=test&event=Registration_S2S&cid=1234567890123456789"
```

## Deploy / logs

```bash
railway up --service relay
```

```bash
railway logs --service relay
```
