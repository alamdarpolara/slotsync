"use strict";

// Whether a set of calls was really in flight together, measured rather than claimed.
//
// Promise.all over eight tasks is not evidence of concurrency on its own, and a case that says "eight
// holds at once" without a measurement is a case that would still pass if somebody rewrote it as a loop
// of awaits. What is measured here is how many of the tasks were inside the database at the same
// instant: for each task, the span from the first statement it issued to the last one that returned,
// and then how many of those spans cover one instant. Two spans overlapping is two transactions in
// flight, which is the contention the advisory lock exists for, and a sequential loop scores one.
//
// The spans are built from the driver rather than from the tasks' own start and finish, because a task
// can await anything before it touches the database and a wrapper timer around it would report eight
// overlapping tasks that never met in PostgreSQL. Statements are attributed to the task that issued
// them with an AsyncLocalStorage tag: the hook is on the driver's prototype, so eight transactions
// interleave their statements on the way out and the hook cannot tell them apart by itself.
//
// The tag reaches a statement issued on a transaction's own client, and does not reach one sent
// straight to the pool: pg's Pool takes the caller's query, finds a client from its own queue and calls
// that client from inside its own callback, which is an async context of the pool's making rather than
// the caller's. Such a statement is recorded with no task against it and left out of every span, so a
// task that never opens a transaction has no span at all and the peak falls — loudly, in a case that
// asserts the peak, rather than quietly as a measurement of nothing. A hold is always a transaction, so
// this is a limit on what the helper can see and not on what the races can prove; unattributed
// statements are counted in the result so a case can say there were none.
//
// The lock statement's own duration is reported as well and not asserted, because it is the interesting
// number without being a guarantee: a transaction that waits on the lock runs that statement for as
// long as the one in front of it takes to commit, and a transaction that arrives after the commit runs
// it for no time at all. Both are correct outcomes of one race.

