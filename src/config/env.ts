import * as z from "zod";

export class EnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvironmentError";
    // Extending a built-in breaks instanceof when compiling below ES2022.
    Object.setPrototypeOf(this, EnvironmentError.prototype);
  }
}

const POSTGRES_SCHEME = /^postgres(ql)?:\/\//i;

// Never throws: Zod keeps running checks after one has already failed.
function isPostgresConnectionString(value: string): boolean {
  if (!POSTGRES_SCHEME.test(value)) {
    return false;
  }

  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}
