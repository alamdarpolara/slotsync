import { auth, currentUser } from "@clerk/nextjs/server";
import type { User } from "@clerk/nextjs/server";

import { env } from "@/config/env";

// This system serves one business, so one email address is the whole authorization model.
export class NotOwnerError extends Error {
  constructor() {
    super("The signed-in user is not the owner of this business.");
    this.name = "NotOwnerError";
    // Extending a built-in breaks instanceof when compiling below ES2022.
    Object.setPrototypeOf(this, NotOwnerError.prototype);
  }
}

export type Owner = {
  userId: string;
  email: string;
};

// Clerk's session token carries the user ID but no email address, so the owner check reads the
// user record. currentUser() dedupes its fetch per request.
function primaryEmailOf(user: User): string | undefined {
  const primary = user.emailAddresses.find(
    (address) => address.id === user.primaryEmailAddressId,
  );

  return primary?.emailAddress;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Every owner page, server action and route handler calls this. The proxy attaches the request
// data that auth() reads, but middleware is never the authorization boundary.
export async function requireOwner(): Promise<Owner> {
  const { userId } = await auth.protect();
  const user = await currentUser();
  const email = user ? primaryEmailOf(user) : undefined;

  if (!email || normalizeEmail(email) !== normalizeEmail(env.OWNER_EMAIL)) {
    throw new NotOwnerError();
  }

  return { userId, email };
}
