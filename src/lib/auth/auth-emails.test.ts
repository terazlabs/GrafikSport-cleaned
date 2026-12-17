import { describe, expect, it } from "vitest";

import { emailLocale, passwordResetEmail, verificationEmail } from "./auth-emails";

const url = "https://grafiksport.example/api/auth/verify-email?token=abc";

describe("sign-in e-mails", () => {
  it.each([
    ["pl", "Potwierdź swój e-mail w GrafikSport", "Zmiana hasła w GrafikSport"],
    ["en", "Confirm your e-mail for GrafikSport", "Reset your GrafikSport password"],
    ["uk", "Підтвердьте електронну пошту в GrafikSport", "Зміна пароля в GrafikSport"],
  ] as const)("are written in the account's language (%s)", (locale, verify, reset) => {
    const recipient = { email: "ola@example.test", name: "Ola", locale };

    expect(verificationEmail(recipient, url)).toMatchObject({
      to: recipient.email,
      subject: verify,
    });
    expect(passwordResetEmail(recipient, url)).toMatchObject({
      to: recipient.email,
      subject: reset,
    });
  });

  it("carry the link on a line of its own", () => {
    const recipient = { email: "ola@example.test", name: "Ola", locale: "en" };

    for (const message of [verificationEmail(recipient, url), passwordResetEmail(recipient, url)]) {
      expect(message.text.split("\n")).toContain(url);
    }
  });

  it("fall back to Polish without a saved language", () => {
    expect(emailLocale({})).toBe("pl");
    expect(emailLocale({ locale: null })).toBe("pl");
    expect(emailLocale({ locale: "de" })).toBe("pl");
    expect(emailLocale({ locale: "uk" })).toBe("uk");
  });
});
