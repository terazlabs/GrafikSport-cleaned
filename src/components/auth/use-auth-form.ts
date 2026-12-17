"use client";

import { type SubmitEvent, useState } from "react";

import { type AuthErrorMessage, authErrorMessage } from "@/lib/auth/auth-error-message";

/** What a Better Auth client call returns. */
interface AuthResult {
  readonly error: { readonly code?: string | undefined; readonly status?: number } | null;
}

/**
 * The submit handling the sign-in forms share: reads the fields, calls Better
 * Auth, keeps the button disabled meanwhile, and turns an error into the key
 * of a translated message.
 */
export function useAuthForm(
  submit: (fields: (name: string) => string) => Promise<AuthResult>,
  onSuccess: (fields: (name: string) => string) => void,
) {
  const [error, setError] = useState<AuthErrorMessage | null>(null);
  const [pending, setPending] = useState(false);

  async function handle(form: HTMLFormElement): Promise<void> {
    const data = new FormData(form);
    const field = (name: string) => {
      const value = data.get(name);
      return typeof value === "string" ? value : "";
    };

    setPending(true);
    setError(null);
    try {
      const result = await submit(field);
      if (result.error === null) {
        onSuccess(field);
      } else {
        setError(authErrorMessage(result.error));
      }
    } catch {
      setError("generic");
    } finally {
      setPending(false);
    }
  }

  return {
    error,
    pending,
    onSubmit: (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      void handle(event.currentTarget);
    },
  };
}
