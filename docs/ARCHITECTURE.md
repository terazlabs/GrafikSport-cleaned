# Architecture

**Last Updated:** 2026-12-17

## Purpose

GrafikSport lets sport facilities that run classes organise their courts and spaces, coaches, weekly class schedules and member sign-ups in one place. Members, parents, coaches and facility staff use it in a phone or computer browser, in Polish, English or Ukrainian.

## Main Parts and How They Interact

- **Web application (Next.js, TypeScript):** the screens for members and parents, coaches, coordinators and staff. It runs as one application on Vercel. It is a website, so nothing needs to be installed.
- **Booking rules:** plain TypeScript modules that decide what a sign-up, a request to join, an absence notice, a make-up credit or a payment status means. The screens call these rules, and the rules read and write the database.
- **Data access (Prisma):** every read or write of facility data runs inside a transaction for one facility, which the database uses to limit what the request can see.
- **Database (PostgreSQL):** one database for all facilities. Row-level security and constraints keep people out of other facilities' data and stop double bookings and over-filled classes.
- **Sign-in (Better Auth):** accounts, sessions and e-mail and password sign-in, with optional Google sign-in. Roles are kept per facility.
- **Notifications:** a change and its notification are written in the same transaction, into a queue in the database. A scheduled job sends the queued messages afterwards, so a failed send never undoes a booking.
- **Scheduled jobs (Vercel Cron):** once a day, one job creates the upcoming classes from each group's weekly timetable for the next eight weeks, and another sends the queued notifications.

## External Services

- **Vercel (hosting, Frankfurt region):** runs the web application and the scheduled jobs. Production is deployed from the main branch, and every pull request gets its own preview.
- **Neon (PostgreSQL, Frankfurt):** stores the data for production, preview and development.
- **Google (optional sign-in):** lets people sign in with their Google account. The option appears only when it is configured.
- **E-mail provider:** not chosen yet.
- **SMS provider:** not chosen yet. SMS is planned as an opt-in service that the facility pays for.

## Key Decisions

- **One database for all facilities, with separation enforced by the database:** a request can see only the facility it works for, because the database checks it, not only the application code. There is one set of backups and one place to restore from.
- **Booking rules enforced by the database:** no double bookings of a court, space or coach, and no more people in a class than it has places. The screens cannot bypass these rules.
- **Phone-first website, not an installable app:** it works in any browser on a phone or a computer. There is no offline mode.
- **Hosting in the EU:** Vercel and Neon run in Frankfurt. The application is kept portable, so it can move to another host if that is ever required.
- **One facility at a time:** background jobs process each facility explicitly, one after another.
- **Notifications after the change:** a booking is never undone because a message could not be sent.

## Data Handled

- **Accounts:** names, e-mail addresses and sign-in credentials for every person who signs up. Stored in the database. Credentials are managed by the sign-in library.
- **Facility records:** spaces, levels, groups, weekly times, coaches, roles and facility settings.
- **Members and children:** memberships, class sign-ups, requests to join, absence notices and make-up credits. Children without their own login have a profile under a parent's account.
- **Payment status:** whether each member has paid for a month, as recorded by staff. The system records this status; it does not take card payments.
- **Notifications:** queued messages with their recipient and delivery status, until they are sent.
- **Retention:** how long each kind of data is kept has not been set yet.
