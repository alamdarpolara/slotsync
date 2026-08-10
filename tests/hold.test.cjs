"use strict";

// The hold: which dates it has to lock, and what the write path does with them.
//
// The first half needs no database, because holdLockKeys is pure: what is checked is the key set
// itself — one date for a midday hold, both dates when the widened window crosses local midnight, the
// date where the business is rather than the UTC date, the cap and the refusal past it, and the pair of
// holds that contend sharing a key even when they read different widest buffers, which is the two
// inequalities from the plan as an executable claim.
//
// The second half is holdSlot against the live database: every refusal, the row a hold writes, the
// buffer honoured on the insert path in both directions, a replayed token, and the transaction all of
// it runs in.
//
// The last part is the same calls arriving together rather than in turn. A race driven as two awaits in
// a row proves nothing about a race, so these are issued with Promise.all and measured: how many of
// them were inside the database at the same instant is counted from the driver, and every case asserts
// that the count was more than one before it asserts anything about the outcome.

