import { describe, expect, it } from "vitest";

import { addedToTeamEmail, memberInvitationEmail, teamInvitationEmail } from "./team-emails";

const base = {
  to: "ola@example.test",
  facilityName: "Klub Tenisowy Sopot",
  roles: ["COACH", "COORDINATOR"] as const,
  url: "https://grafiksport.example/sign-up",
};

describe("teamInvitationEmail", () => {
  it("invites in the given language, with the roles, the link and how long it's valid", () => {
    const message = teamInvitationEmail({ ...base, locale: "en" });

    expect(message.to).toBe("ola@example.test");
    expect(message.subject).toBe("Klub Tenisowy Sopot invites you to its team in GrafikSport");
    expect(message.text).toContain("Coach and Coordinator");
    expect(message.text).toContain("https://grafiksport.example/sign-up");
    expect(message.text).toContain("14 days");
  });

  it("is written in Polish and Ukrainian too", () => {
    expect(teamInvitationEmail({ ...base, locale: "pl" }).text).toContain("Trener i Koordynator");
    expect(teamInvitationEmail({ ...base, locale: "uk" }).text).toContain("Тренер і Координатор");
  });
});

describe("memberInvitationEmail", () => {
  it("invites to the facility as a member, with the link and how long it's valid", () => {
    const message = memberInvitationEmail({
      to: base.to,
      facilityName: base.facilityName,
      url: base.url,
      locale: "en",
    });

    expect(message.subject).toBe("Klub Tenisowy Sopot invites you to join in GrafikSport");
    expect(message.text).toContain("as a member");
    expect(message.text).toContain("https://grafiksport.example/sign-up");
    expect(message.text).toContain("14 days");
  });

  it("is written in Polish and Ukrainian too", () => {
    const polish = memberInvitationEmail({ ...base, locale: "pl" });
    const ukrainian = memberInvitationEmail({ ...base, locale: "uk" });
    expect(polish.subject).toBe("Klub Tenisowy Sopot zaprasza Cię do udziału w GrafikSport");
    expect(ukrainian.text).toContain("як учасника");
  });
});

describe("addedToTeamEmail", () => {
  it("tells someone with an account that a facility added them, and with which roles", () => {
    const message = addedToTeamEmail({ ...base, roles: ["STAFF"], locale: "pl" });

    expect(message.subject).toBe("Klub Tenisowy Sopot dodaje Cię do zespołu w GrafikSport");
    expect(message.text).toContain("Personel");
    expect(message.text).toContain("https://grafiksport.example/sign-up");
  });
});
