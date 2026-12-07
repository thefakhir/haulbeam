# @haulbeam/ledger

The per-profile ledger (PLAN 2.2). Every Scrap or bot mint and burn goes through it with a named
source or sink, and two invariants must hold on every save:

- Scrap: `scrap + escrow == sum(minted) - sum(burned) + xferIn - xferOut + drift`
- Bots: `botsMinted - botsBurned + botsIn - botsOut == count(bots)`

`respond` turns a failed audit into the response the server takes:
- `small`: a Scrap gap of at most max(1,000, 1% of the balance), the first one this session. It is
  logged and recorded in `drift`, and nothing is frozen.
- `freeze`: a larger gap, a repeated one, or any bot-count gap. The server restores the last
  good copy, sets `frozenReason` and freezes the economy remotes.

Pure: no Roblox services, so it runs in Lune specs.
