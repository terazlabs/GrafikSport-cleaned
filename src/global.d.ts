import type { formats } from "@/i18n/formats";
import type { AppLocale } from "@/i18n/locales";
import type { Messages } from "@/i18n/messages";

// Types for next-intl: message keys, languages and format names are checked
// at compile time.
declare module "next-intl" {
  interface AppConfig {
    Locale: AppLocale;
    Messages: Messages;
    Formats: typeof formats;
  }
}
