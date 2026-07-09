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
