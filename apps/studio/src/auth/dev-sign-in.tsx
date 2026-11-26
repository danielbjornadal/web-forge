import { useState } from "react";
import { Button } from "../ui/button";
import { FieldShell, Input, useFieldId } from "../ui/field";
import { safeReturnTo } from "./session";

/**
 * Development only: signs in through the API's `/auth/dev-login`, which exists when the API
 * runs with `AUTH_DEV_LOGIN=true` in development. The sign-in page loads this file only when
 * `import.meta.env.DEV`, so production builds leave it out.
 */
export default function DevSignIn({ returnTo }: { returnTo: string }) {
  const emailId = useFieldId();
  const nameId = useFieldId();
  const [email, setEmail] = useState("owner@example.com");
  const [name, setName] = useState("Dev Owner");
  return (
    <form
      className="mt-8 space-y-3 border-t border-dashed border-line pt-6"
      onSubmit={(event) => {
        event.preventDefault();
        const params = new URLSearchParams({
          email: email.trim(),
          name: name.trim(),
          returnTo: safeReturnTo(returnTo),
        });
        window.location.assign(`/auth/dev-login?${params}`);
      }}
    >
      <p className="text-sm font-medium">Development sign-in</p>
      <FieldShell id={emailId} label="E-mail">
        <Input
          id={emailId}
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </FieldShell>
      <FieldShell id={nameId} label="Name">
        <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)} />
      </FieldShell>
      <Button type="submit" className="w-full">
        Sign in for development
      </Button>
    </form>
  );
}
