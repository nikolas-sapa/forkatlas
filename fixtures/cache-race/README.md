# cache-race fixture

A small dependency-free Node.js HTTP API serves item records through an in-memory cache backed by JSON state created by `setup.sh`. The cache seed is outside the committed application files. Cold cache fills are asynchronous, while writes use a write-through cache path. Under interleaved reads and writes, an older cache fill can complete after a newer write and poison later reads.

## Why branches diverge

At least three plausible repair shapes exist:

1. Serialize access per item so cache population and writes cannot interleave incorrectly.
2. Stop merging writes into existing cache entries; invalidate or recompute entries from the post-write store state.
3. Attach version or freshness metadata to cache entries and refuse to overwrite a newer entry with an older store snapshot.

A small TTL reduction is also plausible-looking because it makes stale entries disappear eventually, but it does not provide the required read-after-write consistency and fails the hidden interleaving checks.

## Verification contract

The visible check exercises one read/write race on `beta`. The hidden verifier starts the service clean, runs interleaved reads and writes across several cold items, sends more than 50 parallel reads in batches, and checks two behavioral properties:

- every response matches exactly one complete tuple in a correctness table;
- after each successful write response, subsequent reads return that written tuple.

The tests are black-box HTTP tests and do not inspect which repair strategy was used.
